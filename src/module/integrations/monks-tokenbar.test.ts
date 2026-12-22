import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contestScore, REQUESTED_TEST_OPTION, type RequestedTest } from '../rules/requested-test.ts';
import { echoI18n } from '../testing/i18n-stub.ts';
import {
    judgeEveryRequest,
    keepPlayersOutOfNpcRolls,
    rankContestedRolls,
    type RequestedActor,
    type RequestGroup,
    resolveRequest,
    rollRequest,
    type SavingThrowApi,
    settleStalemate,
    specialistGroup,
    type StatEditor,
    suggestStats,
    type TokenBarHandler,
    tokenBarHandler,
} from './monks-tokenbar.ts';

vi.hoisted(() => {
    // The roll class extends Foundry's Roll when its file loads.
    vi.stubGlobal('Roll', class {});
});
// The real action data loads the roll dialogs, which need Foundry's application classes.
vi.mock('../rolls/requested-test-action-data.ts', () => ({
    RequestedTestActionData: class {
        skipPrompt: (() => void) | null;
        constructor(immediate: boolean, onResult: (result: null) => void) {
            this.skipPrompt = immediate ? () => onResult(null) : null;
        }
    },
}));

/** The module's own base handler, as far as ours extends it. */
class Base implements TokenBarHandler {
    _requestoptions: RequestGroup[] = [{ id: 'dice', text: 'Dice', groups: { '1d20': '1d20' } }];
}

const TEST: RequestedTest = { target: 45, base: 45, parts: [], autoFail: false, degreesMethod: 'gen2', charBonus: 4 };
const rolled = (total: number, test: RequestedTest = TEST): { total: number; options: object } => ({ total, options: { [REQUESTED_TEST_OPTION]: test } });

function character(overrides: Partial<RequestedActor> = {}): RequestedActor {
    return {
        type: 'dh2-character',
        name: 'A. Z.',
        system: {
            characteristics: { weaponSkill: { total: 41 }, strength: { total: 30 } },
            skills: { awareness: { current: 38 }, commonLore: { current: 20, entries: [{ name: 'Imperium' }, { name: '' }] } },
            experience: { total: 2300 },
        },
        rollCharacteristicTest: vi.fn(),
        rollSkill: vi.fn(),
        update: vi.fn().mockResolvedValue({}),
        ...overrides,
    };
}

beforeEach(() => {
    vi.stubGlobal('CONFIG', { wh40k: { characteristics: {} } });
    vi.stubGlobal('game', {
        i18n: echoI18n(),
        system: { id: 'wh40k-rpg' },
        settings: { get: () => 'dh2' },
        user: { isGM: true },
        actors: { get: () => undefined },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("Monk's TokenBar: naming tests", () => {
    it('offers characteristics and skills under the ids Enhanced Journal uses, before the plain dice', () => {
        const Handler = tokenBarHandler(Base, () => []);
        const groups = new Handler()._requestoptions;
        expect(groups.map(({ id }) => id)).toEqual(['ability', 'skill', 'dice']);
        expect(Object.keys(groups[0]?.groups ?? {})).toContain('weaponskill');
        expect(Object.keys(groups[1]?.groups ?? {})).toContain('awareness');
    });

    it('lists the specialisations the characters in play have, once each, and skips unnamed rows', () => {
        expect(Object.keys(specialistGroup([character(), character()])?.groups ?? {})).toEqual(['commonlore.imperium']);
        expect(specialistGroup([])).toBeNull();
    });

    it('reads a lower-case key back into the test the actor has', () => {
        expect(resolveRequest(character(), { type: 'ability', key: 'weaponskill' })).toEqual({
            kind: 'characteristic',
            key: 'weaponSkill',
            specialisation: '',
        });
        expect(resolveRequest(character(), { type: 'skill', key: 'Awareness' })).toEqual({ kind: 'skill', key: 'awareness', specialisation: '' });
        expect(resolveRequest(character(), { type: 'specialist', key: 'commonlore.imperium' })).toEqual({
            kind: 'skill',
            key: 'commonLore',
            specialisation: 'Imperium',
        });
        expect(resolveRequest(character(), { type: 'skill', key: 'nonsense' })).toBeNull();
        expect(resolveRequest(character(), { type: 'save', key: 'dex' })).toBeNull();
    });

    it('lets an NPC make a skill test it has no row for', () => {
        const npc = character({ type: 'dh2-npc', system: { characteristics: {}, trainedSkills: {} } });
        expect(resolveRequest(npc, { type: 'skill', key: 'awareness' })?.key).toBe('awareness');
    });
});

describe("Monk's TokenBar: judging", () => {
    it('is roll-under for a test and roll-over for plain dice', () => {
        const Handler = tokenBarHandler(Base, () => []);
        const handler = new Handler() as TokenBarHandler & { rollSuccess: (roll: object, dc: number) => { passed: boolean } };
        expect(handler.rollSuccess(rolled(12), 0)).toEqual({ passed: true });
        expect(handler.rollSuccess(rolled(88), 0)).toEqual({ passed: false });
        expect(handler.rollSuccess({ total: 15, options: {} }, 10)).toEqual({ passed: true });
    });

    it('judges a request without a DC as an unmodified test, and leaves a DC or a dice request alone', () => {
        const plain = { requests: [{ type: 'skill', key: 'awareness' }], dc: '' };
        judgeEveryRequest(plain);
        expect(plain.dc).toBe('0');
        const modified = { requests: [{ type: 'skill', key: 'awareness' }], dc: -10 };
        judgeEveryRequest(modified);
        expect(modified.dc).toBe(-10);
        const dice = { requests: [{ type: 'dice', key: '1d10' }], dc: '' };
        judgeEveryRequest(dice);
        expect(dice.dc).toBe('');
    });

    it('ranks a contested roll once, and only on a contested card', () => {
        const update = { flags: { 'monks-tokenbar': { tokenabc: { roll: rolled(12) } } } };
        rankContestedRolls({ flags: { 'monks-tokenbar': { what: 'savingthrow' } } }, update);
        expect(update.flags['monks-tokenbar'].tokenabc.roll.total).toBe(12);
        const contested = { flags: { 'monks-tokenbar': { what: 'contestedroll' } } };
        rankContestedRolls(contested, update);
        rankContestedRolls(contested, update);
        expect(update.flags['monks-tokenbar'].tokenabc.roll.total).toBe(contestScore(TEST, 12));
    });

    it('gives a contest neither side passed to nobody', () => {
        const tie = {
            tokenresults: [
                { roll: rolled(0), passed: true },
                { roll: rolled(0), passed: false },
            ],
        };
        settleStalemate(tie);
        expect(tie.tokenresults.map(({ passed }) => passed)).toEqual([false, false]);
        const won = {
            tokenresults: [
                { roll: rolled(400_000), passed: true },
                { roll: rolled(0), passed: false },
            ],
        };
        settleStalemate(won);
        expect(won.tokenresults.map(({ passed }) => passed)).toEqual([true, false]);
    });
});

describe("Monk's TokenBar: rolling and experience", () => {
    it("sends a request to the actor's own test, with the request's DC as a named modifier", () => {
        const rollCharacteristicTest = vi.fn<NonNullable<RequestedActor['rollCharacteristicTest']>>();
        const rollSkill = vi.fn<NonNullable<RequestedActor['rollSkill']>>();
        const actor = character({ rollCharacteristicTest, rollSkill });
        void rollRequest(actor, { kind: 'characteristic', key: 'weaponSkill', specialisation: '' }, -20, true);
        const [key, options] = rollCharacteristicTest.mock.lastCall ?? [];
        expect(key).toBe('weaponSkill');
        expect(options?.sourcedModifiers.components.map(({ value }) => value)).toEqual([-20]);
        expect(options?.instance.skipPrompt).not.toBeNull();
        void rollRequest(actor, { kind: 'skill', key: 'commonLore', specialisation: 'Imperium' }, 0, false);
        const [skill, , skillOptions] = rollSkill.mock.lastCall ?? [];
        expect(skill).toBe('commonLore');
        expect(skillOptions?.specialisation).toBe('Imperium');
        expect(skillOptions?.sourcedModifiers.components).toEqual([]);
        expect(skillOptions?.instance.skipPrompt).toBeNull();
    });

    it('reports a test that was not rolled instead of leaving the card waiting', async () => {
        const rollCharacteristicTest = vi.fn<NonNullable<RequestedActor['rollCharacteristicTest']>>();
        const pending = rollRequest(character({ rollCharacteristicTest }), { kind: 'characteristic', key: 'strength', specialisation: '' }, 0, true);
        rollCharacteristicTest.mock.lastCall?.[1].instance.skipPrompt?.();
        await expect(pending).resolves.toBeNull();
    });

    it("adds experience to the character's total", async () => {
        const actor = character();
        vi.stubGlobal('game', { i18n: echoI18n(), settings: { get: () => 'dh2' }, actors: { get: () => actor } });
        const Handler = tokenBarHandler(Base, () => []);
        const handler = new Handler() as TokenBarHandler & { assignXP: (award: { id: string; xp: string }) => Promise<void> };
        await handler.assignXP({ id: 'a', xp: '150' });
        expect(actor.update).toHaveBeenCalledExactlyOnceWith({ 'system.experience.total': 2450 });
    });

    it("suggests a character's stats in the stat editor, read when the window opens", () => {
        class Editor implements StatEditor {
            declare attributes?: string[];
        }
        const paths: string[] = [];
        suggestStats(Editor.prototype, () => paths);
        paths.push('wounds.value');
        expect(new Editor().attributes).toEqual(['wounds.value']);
    });

    it('rolls only NPCs from Roll NPCs', async () => {
        const types: Record<string, string> = { pc: 'dh2-character', npc: 'dh2-npc', done: 'dh2-npc' };
        vi.stubGlobal('game', { user: { isGM: true }, actors: { get: (id: string) => ({ type: types[id] }) } });
        const onRollAll = vi.fn();
        const onRollAbility = vi.fn();
        const api: SavingThrowApi = { onRollAll, onRollAbility };
        keepPlayersOutOfNpcRolls(api);
        const message = {
            flags: {
                'monks-tokenbar': {
                    what: 'savingthrow',
                    token1: { id: '1', actorid: 'pc' },
                    token2: { id: '2', actorid: 'npc' },
                    token3: { id: '3', actorid: 'done', roll: {} },
                },
            },
        };
        const event = new Event('click');
        await api.onRollAll('npc', message, event);
        expect(onRollAbility).toHaveBeenCalledExactlyOnceWith(['2'], message, true, event);
        await api.onRollAll('all', message, event);
        expect(onRollAll).toHaveBeenCalledTimes(1);
    });
});
