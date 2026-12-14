/**
 * Resolving the tests a hit demands (#769): the quality's tests are read from its pack
 * document, gated on the damage the hit dealt, rolled for the target, and their
 * consequence written on it; a test timed to the end of the turn waits on the target as
 * a flag while a combat runs; the GM re-rolls or rules on a row, taking back what it wrote.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GrenadeLabels } from '../applications/prompts/grenade-throw-view.ts';
import type { HitTestResultsCard } from '../applications/prompts/hit-test-results-view.ts';
import { type HitTestData, hitTestFromRaw } from '../rules/hit-test.ts';
import {
    type HitTestActor,
    type HitTestContext,
    type HitTestIo,
    PENDING_HIT_TESTS_FLAG,
    qualityHitTests,
    readHitTestCard,
    readPendingHitTests,
    reresolveHitTestRow,
    resolveHitTests,
    resolvePendingHitTests,
    sharedRollGroup,
} from './hit-test-actions.ts';

const QUALITY_TESTS = new Map<string, HitTestData[]>();

vi.mock('../rules/weapon-quality-payloads.ts', () => ({
    getWeaponQualityMechanics: (id: string) => (QUALITY_TESTS.has(id) ? { hitTests: QUALITY_TESTS.get(id) } : null),
}));

vi.mock('../rules/condition-registry.ts', () => ({
    bearerLine: () => 'dh2',
    conditionEffectData: (id: string, _line: string, options: object) => ({ name: id, statuses: [id], ...options }),
}));

vi.mock('../applications/prompts/grenade-labels.ts', () => {
    const labels: GrenadeLabels = { localize: (key) => key, characteristic: (key) => key, lang: 'en' };
    return { GRENADE_LABELS: labels };
});

/** A Roll stand-in whose total the test sets per formula. */
const FORMULA_TOTALS = new Map<string, number>();

class FakeRoll {
    total: number;
    constructor(readonly formula: string) {
        this.total = FORMULA_TOTALS.get(formula) ?? 0;
    }
    async evaluate(): Promise<this> {
        return Promise.resolve(this);
    }
}

interface FakeActor extends HitTestActor {
    flags: Record<string, object[]>;
    created: object[];
    deleted: string[];
    fatigue: number;
    charDamage: Array<[string, number]>;
}

function fakeActor(): FakeActor {
    const effectIds = new Set<string>();
    let next = 0;
    const actor: FakeActor = {
        name: 'Cultist',
        uuid: 'Actor.cultist',
        isOwner: true,
        characteristics: { toughness: { total: 40, bonus: 4 }, agility: { total: 30, bonus: 3 } },
        effects: { get: (id) => (effectIds.has(id) ? {} : undefined) },
        flags: {},
        created: [],
        deleted: [],
        fatigue: 0,
        charDamage: [],
        createEmbeddedDocuments: async (_type, data) => {
            actor.created.push(...data);
            return Promise.resolve(
                data.map(() => {
                    next += 1;
                    effectIds.add(`e${next}`);
                    return { id: `e${next}` };
                }),
            );
        },
        deleteEmbeddedDocuments: async (_type, ids) => {
            actor.deleted.push(...ids);
            ids.forEach((id) => effectIds.delete(id));
            return Promise.resolve([]);
        },
        applyFatigue: async (amount) => {
            actor.fatigue += amount;
            return Promise.resolve();
        },
        applyCharacteristicDamage: async (characteristic, amount) => {
            actor.charDamage.push([characteristic, amount]);
            return Promise.resolve();
        },
        getFlag: (_scope, key) => actor.flags[key],
        setFlag: async (_scope, key, value) => {
            actor.flags[key] = value;
            return Promise.resolve(actor);
        },
        unsetFlag: async (_scope, key) => {
            delete actor.flags[key];
            return Promise.resolve(actor);
        },
    };
    return actor;
}

interface Posted {
    card: HitTestResultsCard;
    rolls: number;
}

function fakeIo(d100: number[]): { io: HitTestIo; posted: Posted[]; damage: Array<{ amount: number; ignoresArmour: boolean }> } {
    const posted: Posted[] = [];
    const damage: Array<{ amount: number; ignoresArmour: boolean }> = [];
    const queue = [...d100];
    const io: HitTestIo = {
        rollD100: async () => {
            const roll = new FakeRoll('1d100');
            roll.total = queue.shift() ?? 50;
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Roll class has no lightweight shipped mock; the stub carries only the total the code reads
            return Promise.resolve(roll as unknown as Roll);
        },
        post: async (card, rolls) => {
            posted.push({ card, rolls: rolls.length });
            return Promise.resolve();
        },
        applyDamage: async (_actor, dealt) => {
            damage.push({ amount: dealt.amount, ignoresArmour: dealt.ignoresArmour });
            return Promise.resolve();
        },
    };
    return { io, posted, damage };
}

const CONTEXT: HitTestContext = { damageSuffered: 5, armour: 2, strengthBonus: 3, attackDegrees: 1, location: 'body', damageType: 'impact' };

const CONCUSSIVE = hitTestFromRaw({
    characteristic: 'toughness',
    modifierPerLevel: -10,
    condition: 'stunned',
    duration: { kind: 'degreesOfFailure', base: 0, formula: '' },
});
const KNOCKDOWN = hitTestFromRaw({ condition: 'prone', damageThreshold: 'strengthBonus' });
// One Critical Damage test, two consequences: Stunned for 1 round and knocked Prone.
const CRIT_STUN = hitTestFromRaw({ characteristic: 'toughness', condition: 'stunned', duration: { kind: 'roll', formula: '1' } });
const CRIT_PRONE = hitTestFromRaw({ characteristic: 'toughness', condition: 'prone', sharedRoll: true });
const CRIT_ROWS = [
    { source: 'Critical', sourceKey: 'critical', test: CRIT_STUN, level: 0 },
    { source: 'Critical', sourceKey: 'critical', test: CRIT_PRONE, level: 0 },
];
const TOXIC = hitTestFromRaw({
    characteristic: 'toughness',
    modifierPerLevel: -10,
    damageThreshold: 'any',
    timing: 'endOfTurn',
    failDamage: { formula: '1d10', damageType: '', ignoresArmour: false, ignoresToughness: false },
});

beforeEach(() => {
    QUALITY_TESTS.clear();
    FORMULA_TOTALS.clear();
    vi.stubGlobal('Roll', FakeRoll);
    vi.stubGlobal('game', { combat: null, user: { isGM: true }, i18n: { localize: (k: string) => k, format: (k: string) => k } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('qualityHitTests', () => {
    it("reads each quality's tests from its pack and names the source with its level", () => {
        QUALITY_TESTS.set('concussive', [CONCUSSIVE, KNOCKDOWN]);
        const entries = qualityHitTests([{ identifier: 'concussive', name: 'Concussive', level: 2 }], 'dh2');
        expect(entries.map((entry) => entry.source)).toEqual(['Concussive (2)', 'Concussive (2)']);
        expect(entries.every((entry) => entry.level === 2 && entry.sourceKey === 'concussive')).toBe(true);
    });

    it('reads a rated quality from its <id>-x doc first, and an unrated one from the bare id', () => {
        QUALITY_TESTS.set('toxic-x', [CONCUSSIVE]);
        QUALITY_TESTS.set('toxic', [KNOCKDOWN]);
        expect(qualityHitTests([{ identifier: 'toxic', name: 'Toxic', level: 1 }], 'dh2').map((entry) => entry.test)).toEqual([CONCUSSIVE]);
        expect(qualityHitTests([{ identifier: 'toxic', name: 'Toxic', level: 0 }], 'dh1').map((entry) => entry.test)).toEqual([KNOCKDOWN]);
    });

    it('drops an empty test and a quality with none', () => {
        QUALITY_TESTS.set('flame', [hitTestFromRaw({})]);
        expect(
            qualityHitTests(
                [
                    { identifier: 'flame', name: 'Flame', level: 0 },
                    { identifier: 'tearing', name: 'Tearing', level: 0 },
                ],
                'dh2',
            ),
        ).toEqual([]);
    });
});

describe('resolveHitTests', () => {
    it('rolls a failed test, applies its condition for its rounds, and posts the card', async () => {
        const actor = fakeActor();
        const { io, posted } = fakeIo([45]);
        await resolveHitTests(actor, [{ source: 'Concussive (2)', sourceKey: 'concussive', test: CONCUSSIVE, level: 2 }], CONTEXT, io);
        // 40 − 20 = 20 against 45: 3 degrees of failure → Stunned 3 rounds.
        expect(actor.created).toEqual([expect.objectContaining({ statuses: ['stunned'], duration: { rounds: 3, startRound: 0, startTurn: 0 } })]);
        expect(posted).toHaveLength(1);
        expect(posted[0]?.card.rows[0]).toMatchObject({ outcome: 'suffers', source: 'Concussive (2)' });
        expect(posted[0]?.rolls).toBe(1);
    });

    it('lands a test-less consequence only when the hit passed its damage gate', async () => {
        const below = fakeActor();
        const run = fakeIo([]);
        await resolveHitTests(
            below,
            [{ source: 'Concussive (2)', sourceKey: 'concussive', test: KNOCKDOWN, level: 2 }],
            { ...CONTEXT, damageSuffered: 3 },
            run.io,
        );
        expect(below.created).toEqual([]);
        expect(run.posted).toEqual([]);

        const above = fakeActor();
        await resolveHitTests(above, [{ source: 'Concussive (2)', sourceKey: 'concussive', test: KNOCKDOWN, level: 2 }], CONTEXT, fakeIo([]).io);
        expect(above.created).toEqual([expect.objectContaining({ statuses: ['prone'] })]);
    });

    it("routes a failure's extra damage through the damage writer", async () => {
        FORMULA_TOTALS.set('1d10', 6);
        const actor = fakeActor();
        const { io, damage } = fakeIo([90]);
        await resolveHitTests(actor, [{ source: 'Toxic (1)', sourceKey: 'toxic', test: TOXIC, level: 1 }], CONTEXT, io);
        expect(damage).toEqual([{ amount: 6, ignoresArmour: false }]);
    });

    it('in combat, queues an end-of-turn test once per source per round and posts it as pending', async () => {
        vi.stubGlobal('game', {
            combat: { started: true, round: 2, turn: 0 },
            user: { isGM: true },
            i18n: { localize: (k: string) => k, format: (k: string) => k },
        });
        const actor = fakeActor();
        const { io, posted, damage } = fakeIo([]);
        const toxic = { source: 'Toxic (1)', sourceKey: 'toxic', test: TOXIC, level: 1 };
        await resolveHitTests(actor, [toxic], CONTEXT, io);
        await resolveHitTests(actor, [toxic], CONTEXT, io);
        expect(readPendingHitTests(actor.flags[PENDING_HIT_TESTS_FLAG])).toHaveLength(1);
        expect(posted[0]?.card.rows[0]?.outcome).toBe('pending');
        expect(damage).toEqual([]);
    });

    it('resolves the waiting tests at the end of the turn and clears them', async () => {
        vi.stubGlobal('game', {
            combat: { started: true, round: 1, turn: 0 },
            user: { isGM: true },
            i18n: { localize: (k: string) => k, format: (k: string) => k },
        });
        FORMULA_TOTALS.set('1d10', 4);
        const actor = fakeActor();
        await resolveHitTests(actor, [{ source: 'Toxic (1)', sourceKey: 'toxic', test: TOXIC, level: 1 }], CONTEXT, fakeIo([]).io);
        const end = fakeIo([95]);
        await resolvePendingHitTests(actor, end.io);
        expect(actor.flags[PENDING_HIT_TESTS_FLAG]).toBeUndefined();
        expect(end.damage).toEqual([{ amount: 4, ignoresArmour: false }]);
        expect(end.posted[0]?.card.rows[0]?.outcome).toBe('suffers');
    });
});

/** The card state a post captured, round-tripped through JSON as a chat message flag is. */
function storedCard(captured: object | null): NonNullable<ReturnType<typeof readHitTestCard>> {
    const stored = readHitTestCard(JSON.parse(JSON.stringify(captured)));
    if (stored === null) throw new Error('no stored card');
    return stored;
}

describe('shared rolls (one test, several consequences)', () => {
    it('scores every row of the test on one d100', async () => {
        FORMULA_TOTALS.set('1', 1);
        const actor = fakeActor();
        const { io, posted } = fakeIo([95, 5]);
        await resolveHitTests(actor, CRIT_ROWS, CONTEXT, io);
        expect(actor.created).toEqual([expect.objectContaining({ statuses: ['stunned'] }), expect.objectContaining({ statuses: ['prone'] })]);
        expect(posted[0]?.card.rows.map((row) => row.test?.roll)).toEqual([95, 95]);
    });

    it('one roll of damage typed to two characteristics is applied to each', async () => {
        FORMULA_TOTALS.set('1d10', 7);
        const perception = hitTestFromRaw({ characteristic: 'toughness', characteristicDamage: { characteristic: 'perception', formula: '1d10' } });
        const fellowship = hitTestFromRaw({
            characteristic: 'toughness',
            characteristicDamage: { characteristic: 'fellowship', formula: '1d10' },
            sharedRoll: true,
        });
        const rows = [
            { source: 'Explosive Head 3', sourceKey: 'crit', test: perception, level: 0 },
            { source: 'Explosive Head 3', sourceKey: 'crit', test: fellowship, level: 0 },
        ];
        const actor = fakeActor();
        const { io, posted } = fakeIo([95]);
        await resolveHitTests(actor, rows, CONTEXT, io);
        expect(actor.charDamage).toEqual([
            ['perception', 7],
            ['fellowship', 7],
        ]);
        // The d100 and one 1d10: the second row rolls neither.
        expect(posted[0]?.rolls).toBe(2);
    });

    it('a row from another source rolls its own d100', () => {
        const rows = [...CRIT_ROWS, { source: 'Snare', sourceKey: 'snare', test: CRIT_PRONE, level: 0 }].map((entry) => ({ entry }));
        expect(sharedRollGroup(rows, 1)).toEqual([0, 1]);
        expect(sharedRollGroup(rows, 0)).toEqual([0, 1]);
        expect(sharedRollGroup(rows, 2)).toEqual([2]);
    });

    it('a ruling on any row rules the whole test', async () => {
        FORMULA_TOTALS.set('1', 1);
        const actor = fakeActor();
        let captured: object | null = null;
        const io: HitTestIo = {
            ...fakeIo([95]).io,
            post: async (_card, _rolls, state) => {
                captured = state;
                return Promise.resolve();
            },
        };
        await resolveHitTests(actor, CRIT_ROWS, CONTEXT, io);
        const next = await reresolveHitTestRow(actor, storedCard(captured), 1, 'reroll', fakeIo([5]).io);
        expect(actor.deleted).toEqual(['e1', 'e2']);
        expect(next?.rolls).toHaveLength(1);
        expect(next?.card.rows.map((row) => row.outcome)).toEqual(['resisted', 'resisted']);
    });
});

describe("reresolveHitTestRow (the GM's re-roll and ruling)", () => {
    async function stunned(): Promise<{ actor: FakeActor; stored: NonNullable<ReturnType<typeof readHitTestCard>> }> {
        const actor = fakeActor();
        let captured: object | null = null;
        const io: HitTestIo = {
            ...fakeIo([45]).io,
            post: async (_card, _rolls, state) => {
                captured = state;
                return Promise.resolve();
            },
        };
        await resolveHitTests(actor, [{ source: 'Concussive (2)', sourceKey: 'concussive', test: CONCUSSIVE, level: 2 }], CONTEXT, io);
        return { actor, stored: storedCard(captured) };
    }

    it('a ruling of "passed" takes back the condition the row applied', async () => {
        const { actor, stored } = await stunned();
        const next = await reresolveHitTestRow(actor, stored, 0, 'pass', fakeIo([]).io);
        expect(actor.deleted).toEqual(['e1']);
        expect(next?.card.rows[0]).toMatchObject({ outcome: 'resisted', overridden: true });
        expect(next?.stored.rows[0]?.applied).toBeNull();
    });

    it('a re-roll takes the row back and rolls it fresh', async () => {
        const { actor, stored } = await stunned();
        const next = await reresolveHitTestRow(actor, stored, 0, 'reroll', fakeIo([5]).io);
        expect(actor.deleted).toEqual(['e1']);
        expect(next?.card.rows[0]).toMatchObject({ outcome: 'resisted', overridden: false });
        expect(next?.rolls).toHaveLength(1);
    });

    it('a ruling of "failed" applies the consequence with no roll', async () => {
        const { actor, stored } = await stunned();
        const next = await reresolveHitTestRow(actor, stored, 0, 'fail', fakeIo([]).io);
        expect(next?.card.rows[0]).toMatchObject({ outcome: 'suffers', overridden: true, test: null });
        expect(actor.created).toHaveLength(2);
    });

    it('refuses a row that does not exist', async () => {
        const { actor, stored } = await stunned();
        expect(await reresolveHitTestRow(actor, stored, 4, 'pass', fakeIo([]).io)).toBeNull();
    });
});

describe('readHitTestCard / readPendingHitTests', () => {
    it('reject a malformed flag', () => {
        expect(readHitTestCard(null)).toBeNull();
        expect(readHitTestCard({ actorUuid: 1 })).toBeNull();
        expect(readPendingHitTests('x')).toEqual([]);
        expect(readPendingHitTests([null, { entry: undefined }])).toEqual([]);
    });
});
