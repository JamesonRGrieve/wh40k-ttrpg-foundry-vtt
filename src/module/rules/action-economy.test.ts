/**
 * Tests for the action-economy combat glue (#264) with stubbed Foundry globals.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ActionsSpent, EMPTY_ACTIONS_SPENT } from './action-budget.ts';
import {
    actionBudgetForActor,
    carriedAimForActor,
    readActionsSpent,
    recordAttackForActor,
    refundActionForActor,
    refundActionsForActor,
    refundAttack,
    registerActionEconomy,
    resetActionsForActor,
    spendActionForActor,
    spendEvasionForActor,
    takeAimForActor,
    turnAttacksForActor,
    turnBudgetForActor,
} from './action-economy.ts';
import type { AttackPlan } from './attack-cost.ts';
import type { AttackSpend } from './card-undo.ts';
import { clearTurnSubscribers, registerCombatTurnHooks, type TurnCombat } from './combat-turn-hooks.ts';

interface FakeCombatant {
    id: string;
    actorId: string;
    flag: ActionsSpent | undefined;
    getFlag: (scope: string, key: string) => ActionsSpent | undefined;
    // Synchronous in the stub — the code under test fires setFlag and ignores the result.
    setFlag: (scope: string, key: string, value: ActionsSpent) => void;
}

/** The combatant flag the budget lives on; the stance and reaction flags beside it are not tracked here. */
const ACTIONS_FLAG = 'actionsSpentThisTurn';

function makeCombatant(actorId: string, initial: ActionsSpent | undefined = undefined): FakeCombatant {
    const c: FakeCombatant = {
        id: `combatant-${actorId}`,
        actorId,
        flag: initial,
        getFlag: (_s, key) => (key === ACTIONS_FLAG ? c.flag : undefined),
        setFlag: (_s, key, v) => {
            if (key === ACTIONS_FLAG) c.flag = v;
        },
    };
    return c;
}

function stubCombat(combatant: FakeCombatant): void {
    vi.stubGlobal('game', { combat: { started: true, combatant, combatants: [combatant] } });
    vi.stubGlobal('console', { ...console, error: vi.fn() });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('action-economy combat glue (#264)', () => {
    it('reads a fresh budget when the flag is unset', () => {
        const c = makeCombatant('a1');
        expect(readActionsSpent(c)).toEqual(EMPTY_ACTIONS_SPENT);
    });

    it('spends an action for the actor and persists it on the combatant flag', () => {
        const c = makeCombatant('a1');
        stubCombat(c);
        const view = spendActionForActor('a1', 'half');
        expect(view).toMatchObject({ halfRemaining: 1, usedPoints: 1 });
        expect(readActionsSpent(c)).toMatchObject({ half: 1 });
        // A second half consumes the pool.
        spendActionForActor('a1', 'half');
        expect(readActionsSpent(c)).toMatchObject({ half: 2 });
        // A third is a no-op (clamped).
        spendActionForActor('a1', 'half');
        expect(readActionsSpent(c)).toMatchObject({ half: 2 });
    });

    it('refunds an action for the actor, as an undone drop gives back its Free Action (#778)', () => {
        const c = makeCombatant('a1', { ...EMPTY_ACTIONS_SPENT, free: 1, half: 1 });
        stubCombat(c);
        expect(refundActionForActor('a1', 'free')).toMatchObject({ freeSpent: 0, halfRemaining: 1 });
        expect(readActionsSpent(c)).toMatchObject({ free: 0, half: 1 });
        // Nothing left to refund: the budget stays put.
        refundActionForActor('a1', 'free');
        expect(readActionsSpent(c)).toMatchObject({ free: 0 });
        expect(refundActionForActor('missing', 'free'), 'no combatant, nothing to refund').toBeNull();
    });

    it('calls setFlag bound to the combatant (regression: detached this crashes Foundry)', () => {
        // Foundry's real setFlag reads `this` internally; a detached `const f = c.setFlag; f(...)`
        // runs with this=undefined and throws "reading 'constructor' of undefined". The old mock's
        // arrow setFlag closed over `c`, hiding the bug — use a this-dependent method so binding is tested.
        const c = {
            actorId: 'a1',
            flag: undefined as ActionsSpent | undefined,
            bound: false,
            getFlag(_s: string, _k: string): ActionsSpent | undefined {
                return this.flag;
            },
            setFlag(_s: string, _k: string, v: ActionsSpent): void {
                this.bound = true; // unreachable (TypeError) if `this` is undefined — the bug
                this.flag = v;
            },
        };
        vi.stubGlobal('game', { combat: { started: true, combatant: c, combatants: [c] } });
        vi.stubGlobal('console', { ...console, error: vi.fn() });
        spendActionForActor('a1', 'half');
        expect(c.bound).toBe(true);
        expect(c.flag).toMatchObject({ half: 1 });
    });

    it('finds the actor in a started combat on a scene this client does not view (#414: a player elsewhere)', () => {
        const c = makeCombatant('a1');
        // The player's client views another scene: no `game.combat`, but the GM's combat is started.
        vi.stubGlobal('game', { combat: null, combats: [{ started: true, combatant: c, combatants: [c] }] });
        vi.stubGlobal('console', { ...console, error: vi.fn() });
        expect(spendActionForActor('a1', 'reaction')).toMatchObject({ reactionRemaining: 0 });
        expect(readActionsSpent(c)).toMatchObject({ reaction: 1 });
        expect(actionBudgetForActor('a1')).toMatchObject({ reactionRemaining: 0 });
    });

    it('prefers the viewed combat, and ignores a combat that has not started', () => {
        const viewed = makeCombatant('a1');
        const elsewhere = makeCombatant('a1');
        const unstarted = makeCombatant('a2');
        const viewedCombat = { started: true, combatant: viewed, combatants: [viewed] };
        vi.stubGlobal('game', {
            combat: viewedCombat,
            combats: [
                { started: true, combatant: elsewhere, combatants: [elsewhere] },
                viewedCombat,
                { started: false, combatant: unstarted, combatants: [unstarted] },
            ],
        });
        vi.stubGlobal('console', { ...console, error: vi.fn() });
        spendActionForActor('a1', 'reaction');
        expect(readActionsSpent(viewed)).toMatchObject({ reaction: 1 });
        expect(readActionsSpent(elsewhere)).toEqual(EMPTY_ACTIONS_SPENT);
        expect(spendActionForActor('a2', 'reaction'), 'an unstarted combat holds no budget').toBeNull();
    });

    it('reads the entry whose turn it is, not a used-up one in an old fight or listed first', () => {
        const spent: ActionsSpent = { ...EMPTY_ACTIONS_SPENT, half: 2 };
        const old = makeCombatant('a1', spent);
        const twin = makeCombatant('a1', spent);
        const acting = makeCombatant('a1');
        const foe = makeCombatant('foe');
        vi.stubGlobal('game', {
            combat: { started: true, combatant: foe, combatants: [foe, old] },
            combats: [{ started: true, combatant: acting, combatants: [twin, acting] }],
        });
        expect(actionBudgetForActor('a1')).toMatchObject({ fullAvailable: true, halfRemaining: 2 });
        spendActionForActor('a1', 'half');
        expect(readActionsSpent(acting)).toMatchObject({ half: 1 });
        expect(readActionsSpent(old)).toMatchObject({ half: 2 });
    });

    it('has no budget in an encounter still being set up, even the one on screen', () => {
        const c = makeCombatant('a1', { ...EMPTY_ACTIONS_SPENT, half: 2 });
        vi.stubGlobal('game', { combat: { started: false, combatant: null, combatants: [c] } });
        expect(actionBudgetForActor('a1')).toBeNull();
        expect(spendActionForActor('a1', 'half')).toBeNull();
    });

    it('returns null for an actor with no combatant', () => {
        stubCombat(makeCombatant('other'));
        expect(spendActionForActor('missing', 'full')).toBeNull();
        expect(actionBudgetForActor('missing')).toBeNull();
    });

    it('reports the action-budget view for an actor in combat', () => {
        const c = makeCombatant('a1', { full: 1, half: 0, free: 0, reaction: 0, evasion: 0 });
        stubCombat(c);
        expect(actionBudgetForActor('a1')).toMatchObject({ fullAvailable: false, halfRemaining: 0, usedPoints: 2 });
    });

    it('resets an actor budget to a fresh turn', () => {
        const c = makeCombatant('a1', { full: 0, half: 2, free: 0, reaction: 1, evasion: 0 });
        stubCombat(c);
        resetActionsForActor('a1');
        expect(readActionsSpent(c)).toEqual(EMPTY_ACTIONS_SPENT);
    });

    it('resets the starting combatant budget on a turn-start boundary (#413 wiring)', () => {
        clearTurnSubscribers();
        // Capture the updateCombat handler registerCombatTurnHooks installs.
        let updateCombatHandler: ((combat: TurnCombat, changes: { turn?: number }) => void) | undefined;
        vi.stubGlobal('Hooks', {
            on: (event: string, fn: (combat: TurnCombat, changes: { turn?: number }) => void) => {
                if (event === 'updateCombat') updateCombatHandler = fn;
            },
        });
        // The turn boundary fans out on the active GM's client only.
        vi.stubGlobal('game', { users: { activeGM: { isSelf: true } } });
        vi.stubGlobal('console', { ...console, error: vi.fn() });

        const started = makeCombatant('a1', { full: 0, half: 2, free: 3, reaction: 1, evasion: 0 });
        registerCombatTurnHooks();
        registerActionEconomy();
        expect(updateCombatHandler).toBeTypeOf('function');

        // Advance the turn so `started` becomes the active combatant.
        updateCombatHandler?.({ combatant: started, combatants: [started], previous: { combatantId: 'combatant-a0' } }, { turn: 1 });

        expect(started.flag).toEqual(EMPTY_ACTIONS_SPENT);
        clearTurnSubscribers();
    });
});

describe('copies of one creature keep their own budgets (#777)', () => {
    /** Two tokens of one actor (unlinked copies), each its own combatant. */
    function copies(): [FakeCombatant & { tokenId: string }, FakeCombatant & { tokenId: string }] {
        const first = { ...makeCombatant('crawler'), tokenId: 't1' };
        const second = { ...makeCombatant('crawler'), tokenId: 't2' };
        // Re-bind the flag accessors to each copy (the spread copied the first's closures).
        for (const c of [first, second]) {
            c.getFlag = (_s, key) => (key === ACTIONS_FLAG ? c.flag : undefined);
            c.setFlag = (_s, key, v) => {
                if (key === ACTIONS_FLAG) c.flag = v;
            };
        }
        vi.stubGlobal('game', { combat: { started: true, combatant: first, combatants: [first, second] } });
        vi.stubGlobal('console', { ...console, error: vi.fn() });
        return [first, second];
    }

    it('spends the Reaction of the token that dodged, not the first copy', () => {
        const [first, second] = copies();
        spendActionForActor('crawler', 'reaction', 't2');
        expect(readActionsSpent(second)).toMatchObject({ reaction: 1 });
        expect(readActionsSpent(first)).toEqual(EMPTY_ACTIONS_SPENT);
        expect(actionBudgetForActor('crawler', 't1')?.reactionRemaining).toBe(1);
        expect(actionBudgetForActor('crawler', 't2')?.reactionRemaining).toBe(0);
    });

    it('resets only the named token', () => {
        const [first, second] = copies();
        spendActionForActor('crawler', 'half', 't1');
        spendActionForActor('crawler', 'half', 't2');
        resetActionsForActor('crawler', 't2');
        expect(readActionsSpent(first)).toMatchObject({ half: 1 });
        expect(readActionsSpent(second)).toEqual(EMPTY_ACTIONS_SPENT);
    });

    it('a linked actor (no token id) still matches by actor', () => {
        const c = makeCombatant('pc');
        stubCombat(c);
        expect(spendActionForActor('pc', 'reaction')?.reactionRemaining).toBe(0);
    });
});

describe("extra Reactions from the bearer's items (#776)", () => {
    /** A Step Aside-style item: one extra Reaction, for Evasion only. */
    const stepAside = {
        name: 'Step Aside',
        type: 'talent',
        system: {
            modifiers: {
                dynamicModifiers: [
                    {
                        target: 'additionalReactions' as const,
                        targetKey: 'evasion',
                        side: 'attacker' as const,
                        mode: 'add' as const,
                        value: 1,
                        valueFormula: '',
                        scale: {
                            source: '' as const,
                            field: 'bonus' as const,
                            factor: 1,
                            round: 'down' as const,
                            multiplier: '' as const,
                            min: null,
                            max: null,
                        },
                        when: 'always' as const,
                        condition: '',
                        conditionValue: '',
                        duration: {
                            unit: 'instant' as const,
                            value: 0,
                            valueFormula: '',
                            sustained: false,
                            upkeep: '' as const,
                            stacking: 'none' as const,
                            uses: 0,
                            save: { characteristic: '', difficulty: 0 },
                            aftereffect: {
                                target: 'characteristic' as const,
                                targetKey: '',
                                value: 0,
                                valueFormula: '',
                                durationUnit: 'instant' as const,
                                durationValue: 0,
                            },
                        },
                        formula: '',
                        label: '',
                    },
                ],
            },
        },
    };

    it('lets a Step Aside bearer Dodge twice but take only one other Reaction', () => {
        const c = { ...makeCombatant('pc'), actor: { items: [stepAside], statuses: [], effects: [], getCharacteristicFuzzy: () => ({ bonus: 4 }) } };
        stubCombat(c);
        expect(actionBudgetForActor('pc')).toMatchObject({ reactionRemaining: 1, evasionRemaining: 2 });
        expect(spendEvasionForActor('pc')).toMatchObject({ reactionRemaining: 1, evasionRemaining: 1 });
        expect(spendEvasionForActor('pc')).toMatchObject({ reactionRemaining: 0, evasionRemaining: 0 });
        expect(readActionsSpent(c)).toMatchObject({ reaction: 2, evasion: 2 });
    });

    it('gives a bearer with no grants the one Reaction', () => {
        const c = { ...makeCombatant('pc'), actor: { items: [], statuses: [], effects: [], getCharacteristicFuzzy: () => ({ bonus: 4 }) } };
        stubCombat(c);
        expect(actionBudgetForActor('pc')).toMatchObject({ reactionRemaining: 1, evasionRemaining: 1 });
    });
});

describe('aiming and attacking spend the budget (#768)', () => {
    /** A combatant that keeps every flag it is given. */
    interface FlagCombatant {
        readonly id: string;
        readonly uuid: string;
        readonly actorId: string;
        readonly tokenId: string;
        readonly flags: Map<string, object | boolean | null>;
        readonly getFlag: (scope: string, key: string) => object | boolean | null | undefined;
        readonly setFlag: (scope: string, key: string, value: object | boolean | null) => Promise<void>;
    }
    function flagCombatant(name: string): FlagCombatant {
        const flags = new Map<string, object | boolean | null>();
        return {
            id: `combatant-${name}`,
            uuid: `Combat.fight.Combatant.${name}`,
            actorId: name,
            tokenId: `token-${name}`,
            flags,
            getFlag: (_scope, key) => flags.get(key),
            setFlag: async (_scope, key, value) => {
                flags.set(key, value);
                return Promise.resolve();
            },
        };
    }
    /** `acting` has the turn; `waiting` does not. */
    function fight(): { acting: FlagCombatant; waiting: FlagCombatant } {
        const acting = flagCombatant('acting');
        const waiting = flagCombatant('waiting');
        vi.stubGlobal('game', { combat: { started: true, round: 1, combatant: acting, combatants: [acting, waiting] } });
        vi.stubGlobal('console', { ...console, error: vi.fn() });
        return { acting, waiting };
    }
    const PLAN: AttackPlan = { spend: ['half'], freeKey: null, weaponId: 'lasgun', action: 'Standard Attack', isMelee: false };

    it('an attack spends its actions and is remembered for the turn', async () => {
        fight();
        await recordAttackForActor('acting', 'token-acting', PLAN);
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(1);
        expect(turnAttacksForActor('acting')).toEqual([{ weaponId: 'lasgun', action: 'Standard Attack', isMelee: false, freeKey: null }]);
    });

    it('an Aim taken with the attack is spent in the same write', async () => {
        fight();
        await recordAttackForActor('acting', 'token-acting', { ...PLAN, spend: ['half', 'half'] });
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(0);
    });

    it('a free attack spends nothing but counts as used', async () => {
        fight();
        await recordAttackForActor('acting', 'token-acting', { ...PLAN, spend: [], freeKey: 'Shoot on the Run' });
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(2);
        expect(turnAttacksForActor('acting').map((attack) => attack.freeKey)).toEqual(['Shoot on the Run']);
    });

    it('an attack out of turn spends nothing and has no budget to read', async () => {
        fight();
        await recordAttackForActor('waiting', 'token-waiting', PLAN);
        expect(actionBudgetForActor('waiting')?.halfRemaining).toBe(2);
        expect(turnAttacksForActor('waiting')).toEqual([]);
        expect(turnBudgetForActor('waiting')).toBeNull();
        expect(turnBudgetForActor('acting')?.halfRemaining).toBe(2);
    });

    it('aiming spends its action and waits for the attack, which uses it up', async () => {
        fight();
        await takeAimForActor('acting', 'half');
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(1);
        expect(carriedAimForActor('acting')).toEqual({ kind: 'half', fromLastTurn: false });
        await recordAttackForActor('acting', 'token-acting', PLAN);
        expect(carriedAimForActor('acting')).toBeNull();
    });

    it('anything else done first loses the Aim; a Free Action does not', async () => {
        fight();
        await takeAimForActor('acting', 'half');
        spendActionForActor('acting', 'free');
        expect(carriedAimForActor('acting')?.kind).toBe('half');
        spendActionForActor('acting', 'half');
        expect(carriedAimForActor('acting')).toBeNull();
        await takeAimForActor('waiting', 'full');
        spendEvasionForActor('waiting');
        expect(carriedAimForActor('waiting')).toBeNull();
    });

    /** Record the acting combatant's attack and answer what it spent. */
    async function recordSpend(plan: AttackPlan): Promise<AttackSpend> {
        const spent = await recordAttackForActor('acting', 'token-acting', plan);
        if (spent === null) throw new Error('the attack recorded no spend');
        return spent;
    }

    /** Record an attack in round `round` of a fresh fight and answer what it spent. */
    async function attackInRound(round: number, plan: AttackPlan = PLAN): Promise<{ spent: AttackSpend; combat: { round: number } }> {
        const { acting, waiting } = fight();
        const combat = { started: true, round, combatant: acting, combatants: [acting, waiting] };
        vi.stubGlobal('game', { combat });
        return { spent: await recordSpend(plan), combat };
    }

    it('an undone attack gives its actions back and is forgotten, once', async () => {
        const { spent } = await attackInRound(3, { ...PLAN, spend: ['half', 'half'] });
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(0);
        await refundAttack(spent);
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(2);
        expect(turnAttacksForActor('acting')).toEqual([]);
        spendActionForActor('acting', 'half');
        await refundAttack(spent);
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(1);
    });

    it('an undone attack gives back the Aim it used', async () => {
        fight();
        await takeAimForActor('acting', 'half');
        const spent = await recordSpend(PLAN);
        expect(carriedAimForActor('acting')).toBeNull();
        await refundAttack(spent);
        expect(carriedAimForActor('acting')).toEqual({ kind: 'half', fromLastTurn: false });
        // The Aim action itself stays spent; only the attack's Half Action comes back.
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(1);
    });

    it('an attack undone in a later round gives nothing back', async () => {
        const { spent, combat } = await attackInRound(3);
        combat.round = 4;
        await refundAttack(spent);
        expect(actionBudgetForActor('acting')?.halfRemaining).toBe(1);
    });

    it("a GM's attack past the budget gives back only what it took", async () => {
        const { acting } = fight();
        spendActionForActor('acting', 'half');
        const spent = await recordAttackForActor('acting', 'token-acting', { ...PLAN, spend: ['half', 'half'] });
        expect(acting.flags.size).toBeGreaterThan(0);
        expect(spent?.kinds).toEqual(['half']);
    });

    it('gives back several actions at once, as an undone move does', () => {
        fight();
        spendActionForActor('acting', 'half');
        spendActionForActor('acting', 'half');
        expect(refundActionsForActor('acting', ['half', 'half'])?.halfRemaining).toBe(2);
    });
});
