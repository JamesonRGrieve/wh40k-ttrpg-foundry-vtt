/**
 * Regeneration and Reanimation in play: a wounded creature tests at the start of its turn,
 * every downed one when the round ends, a pass stands it up, a bad enough failure ends it
 * and settles its body a round later, and the GM's ruling takes back what a test wrote.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GrenadeLabels } from '../applications/prompts/grenade-throw-view';
import type { RecoveryField } from '../rules/recovery';
import {
    awaitsReanimation,
    endOfRound,
    RECOVERY_OVER_FLAG,
    type RecoveringActor,
    readRecoveryCard,
    recoveryCardOf,
    reruleRecovery,
    runRecovery,
} from './recovery-actions';

const NEXT_ROLLS: number[] = [];
const posted = vi.hoisted(() => vi.fn(async () => Promise.resolve()));

vi.mock('../rolls/roll-helpers.ts', () => ({
    emitChatFromTemplate: posted,
    resolveDegreesMethod: () => 'gen1',
    printedDegrees: (_method: string, _success: boolean, target: number, roll: number) => Math.floor((roll - target) / 10),
    roll1d100: async () => Promise.resolve({ total: NEXT_ROLLS.shift() ?? 100 }),
}));
vi.mock('../rules/condition-registry.ts', () => ({
    bearerLine: () => 'dw',
    conditionEffectData: (id: string) => ({ name: id, statuses: [id] }),
}));
vi.mock('../applications/prompts/grenade-labels.ts', () => {
    const labels: GrenadeLabels = { localize: (key) => key, characteristic: (key) => key, lang: 'en' };
    return { GRENADE_LABELS: labels };
});

const field = (over: Partial<RecoveryField>): RecoveryField => ({
    kind: '',
    characteristic: 'toughness',
    modifier: 0,
    amount: 0,
    hordeDivisor: 0,
    giveUpDegrees: 0,
    ...over,
});

class FakeNecron implements RecoveringActor {
    name = 'Warrior';
    uuid = 'Actor.warrior';
    token = null;
    items = [
        { type: 'trait', name: 'Regeneration', system: { recovery: field({ kind: 'regeneration' }), level: 5 } },
        { type: 'trait', name: 'Reanimation', system: { recovery: field({ kind: 'reanimation', modifier: -20, giveUpDegrees: 3 }) } },
    ];
    statuses = new Set<string>();
    effects: Array<{ id: string; statuses: Set<string> }> = [];
    flags: Record<string, number> = {};
    system = { wounds: { value: 10, max: 20, critical: 0 }, characteristics: { toughness: { total: 45 } } };

    kill(): this {
        this.system.wounds = { value: 0, max: 20, critical: 4 };
        this.statuses.add('dead');
        this.effects = [{ id: 'dead1', statuses: new Set(['dead']) }];
        return this;
    }
    async update(data: Record<string, number>): Promise<object> {
        const { wounds } = this.system;
        this.system.wounds = { ...wounds, value: data['system.wounds.value'] ?? wounds.value, critical: data['system.wounds.critical'] ?? wounds.critical };
        return Promise.resolve(this);
    }
    async createEmbeddedDocuments(): Promise<object[]> {
        this.statuses.add('dead');
        this.effects = [{ id: 'dead2', statuses: new Set(['dead']) }];
        return Promise.resolve([]);
    }
    async deleteEmbeddedDocuments(): Promise<object[]> {
        this.statuses.clear();
        this.effects = [];
        return Promise.resolve([]);
    }
    getFlag(_scope: string, key: string): number | undefined {
        return this.flags[key];
    }
    async setFlag(_scope: string, key: string, value: number): Promise<object> {
        this.flags[key] = value;
        return Promise.resolve(this);
    }
    async unsetFlag(_scope: string, key: string): Promise<object> {
        delete this.flags[key];
        return Promise.resolve(this);
    }
}

const combatOf = (actor: RecoveringActor, started = true): object => ({ combat: { started, combatants: [{ actor }] } });

beforeEach(() => {
    NEXT_ROLLS.length = 0;
    posted.mockClear();
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Regeneration', () => {
    it('heals a wounded creature on a pass and posts the card', async () => {
        const necron = new FakeNecron();
        NEXT_ROLLS.push(40);
        await runRecovery([necron], 'regeneration', 1);
        expect(necron.system.wounds.value).toBe(15);
        expect(posted).toHaveBeenCalledOnce();
    });

    it('heals nothing on a failure, and stays silent on an unhurt or dead creature', async () => {
        const necron = new FakeNecron();
        NEXT_ROLLS.push(80);
        await runRecovery([necron], 'regeneration', 1);
        expect(necron.system.wounds.value).toBe(10);
        posted.mockClear();
        necron.system.wounds.value = 20;
        expect(await runRecovery([necron, new FakeNecron().kill()], 'regeneration', 1)).toEqual([]);
        expect(posted).not.toHaveBeenCalled();
    });
});

describe('Reanimation', () => {
    it('stands the dead up with their Regeneration rating and clears the dead status', async () => {
        const necron = new FakeNecron().kill();
        NEXT_ROLLS.push(25);
        await runRecovery([necron], 'reanimation', 1);
        expect(necron.system.wounds).toEqual({ value: 5, max: 20, critical: 0 });
        expect(necron.statuses.has('dead')).toBe(false);
    });

    it('tests every downed creature of the encounter on one card', async () => {
        const actors = [new FakeNecron().kill(), new FakeNecron(), new FakeNecron().kill()];
        NEXT_ROLLS.push(30, 10);
        const rows = await runRecovery(actors, 'reanimation', 1);
        expect(rows.map((row) => row.result.passed)).toEqual([false, true]);
        expect(posted).toHaveBeenCalledOnce();
    });

    it('settles the body a round after the failure that ended it, and tests it no more', async () => {
        const necron = new FakeNecron().kill();
        const settle = vi.fn(async () => Promise.resolve());
        const combatants = [{ id: 'c1', actor: necron }];
        NEXT_ROLLS.push(90, 1);
        await endOfRound(combatants, 1, settle);
        expect(necron.flags[RECOVERY_OVER_FLAG]).toBe(1);
        expect(settle).not.toHaveBeenCalled();
        await endOfRound(combatants, 2, settle);
        expect(settle).toHaveBeenCalledWith(necron);
        expect(necron.statuses.has('dead')).toBe(true);
    });
});

describe('awaitsReanimation', () => {
    it('keeps the body only in a running encounter, until it is down for good', () => {
        const necron = new FakeNecron().kill();
        vi.stubGlobal('game', combatOf(necron));
        expect(awaitsReanimation(necron)).toBe(true);
        necron.flags[RECOVERY_OVER_FLAG] = 1;
        expect(awaitsReanimation(necron)).toBe(false);
        delete necron.flags[RECOVERY_OVER_FLAG];
        vi.stubGlobal('game', combatOf(necron, false));
        expect(awaitsReanimation(necron)).toBe(false);
    });

    it('never keeps an ordinary body', () => {
        const man = new FakeNecron().kill();
        man.items = [];
        vi.stubGlobal('game', combatOf(man));
        expect(awaitsReanimation(man)).toBe(false);
    });
});

describe('the GM ruling', () => {
    it('stands up a creature ruled passed after it was down for good', async () => {
        const necron = new FakeNecron().kill();
        NEXT_ROLLS.push(95);
        const rows = await runRecovery([necron], 'reanimation', 1);
        const next = await reruleRecovery(rows, 0, 'pass', async () => Promise.resolve(necron));
        expect(necron.flags[RECOVERY_OVER_FLAG]).toBeUndefined();
        expect(necron.system.wounds.value).toBe(5);
        expect(recoveryCardOf(next ?? []).rows[0]).toMatchObject({ outcome: 'recovers', overridden: true, test: null });
    });

    it('puts a risen creature back down when ruled failed', async () => {
        const necron = new FakeNecron().kill();
        NEXT_ROLLS.push(5);
        const rows = await runRecovery([necron], 'reanimation', 1);
        await reruleRecovery(rows, 0, 'fail', async () => Promise.resolve(necron));
        expect(necron.system.wounds).toEqual({ value: 0, max: 20, critical: 4 });
        expect(necron.statuses.has('dead')).toBe(true);
    });

    it('does nothing for an unknown row and reads no card from a malformed flag', async () => {
        expect(await reruleRecovery([], 0, 'pass', async () => Promise.resolve(null))).toBeNull();
        expect(readRecoveryCard('nonsense')).toEqual([]);
        expect(readRecoveryCard([{ wrong: true }])).toEqual([]);
    });
});
