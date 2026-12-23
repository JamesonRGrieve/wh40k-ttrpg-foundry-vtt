import { describe, expect, it } from 'vitest';
import type { DynamicModifierEntry } from '../data/shared/modifiers-template.ts';
import { actionBudgetView, canSpendAction, canSpendEvasion, EMPTY_ACTIONS_SPENT, spendAction, spendEvasion } from './action-budget.ts';
import type { DynamicModifierContext, DynamicModifierItemLike } from './dynamic-modifiers.ts';
import { collectReactionGrants } from './reaction-grants.ts';

/** A Reaction grant hook; override only the fields under test. */
function grant(overrides: Partial<DynamicModifierEntry> = {}): DynamicModifierEntry {
    return {
        target: 'additionalReactions',
        targetKey: '',
        side: 'attacker',
        mode: 'add',
        value: 1,
        valueFormula: '',
        scale: { source: '', field: 'bonus', factor: 1, round: 'down', multiplier: '', min: null, max: null },
        when: 'always',
        condition: '',
        conditionValue: '',
        duration: {
            unit: 'instant',
            value: 0,
            valueFormula: '',
            sustained: false,
            upkeep: '',
            stacking: 'none',
            uses: 0,
            save: { characteristic: '', difficulty: 0 },
            aftereffect: { target: 'characteristic', targetKey: '', value: 0, valueFormula: '', durationUnit: 'instant', durationValue: 0 },
        },
        formula: '',
        label: '',
        ...overrides,
    };
}

function item(name: string, hooks: DynamicModifierEntry[]): DynamicModifierItemLike {
    return { name, system: { modifiers: { dynamicModifiers: hooks } } };
}

const CTX: DynamicModifierContext = { charBonus: { ag: 5 }, charTotal: {}, dos: 0, pr: 0, cb: 0, level: 0, penetration: 0, armourPoints: 0 };

describe('collectReactionGrants (#776)', () => {
    it('sums general and Evasion-only grants apart', () => {
        const items = [
            item('Step Aside', [grant({ targetKey: 'evasion' })]),
            item('Combat Sense', [grant()]),
            item('Clone Field', [grant({ targetKey: 'dodge' })]),
        ];
        expect(collectReactionGrants(items, CTX)).toEqual({ any: 1, evasion: 2 });
    });

    it('scales a grant by a characteristic bonus', () => {
        const temple = item('Temple Assassin', [
            grant({ targetKey: 'evasion', scale: { source: 'ag', field: 'bonus', factor: 1, round: 'down', multiplier: '', min: null, max: null } }),
        ]);
        expect(collectReactionGrants([temple], CTX)).toEqual({ any: 0, evasion: 5 });
    });

    it('grants from gear only while it is equipped', () => {
        const field = (equipped: boolean): DynamicModifierItemLike & { system: { state: { equipped: boolean } } } => ({
            name: 'Clone Field',
            system: { state: { equipped }, modifiers: { dynamicModifiers: [grant({ targetKey: 'evasion' })] } },
        });
        expect(collectReactionGrants([field(false)], CTX)).toEqual({ any: 0, evasion: 0 });
        expect(collectReactionGrants([field(true)], CTX)).toEqual({ any: 0, evasion: 1 });
    });

    it('ignores other targets, non-additive grants and grants whose trigger does not hold', () => {
        const items = [
            item('Hatred', [grant({ target: 'attack', value: 10 })]),
            item('Odd', [grant({ mode: 'set', value: 3 })]),
            item('Kroot Metabolism', [grant({ condition: 'whileState', conditionValue: 'fatigued' })]),
        ];
        expect(collectReactionGrants(items, CTX)).toEqual({ any: 0, evasion: 0 });
        expect(collectReactionGrants(items, CTX, { states: ['fatigued'] })).toEqual({ any: 1, evasion: 0 });
    });
});

describe('the Reaction budget under grants (#776)', () => {
    const stepAside = { any: 0, evasion: 1 };

    it('gives an Evasion-only Reaction to Evasion and never to anything else', () => {
        const afterOther = spendAction(EMPTY_ACTIONS_SPENT, 'reaction', 'none', stepAside);
        expect(canSpendAction(afterOther, 'reaction', 'none', stepAside)).toBe(false);
        expect(canSpendEvasion(afterOther, 'none', stepAside)).toBe(true);
        const afterDodge = spendEvasion(afterOther, 'none', stepAside);
        expect(canSpendEvasion(afterDodge, 'none', stepAside)).toBe(false);
    });

    it('spends Evasions on the Evasion-only Reactions first, leaving the general one', () => {
        const afterDodge = spendEvasion(EMPTY_ACTIONS_SPENT, 'none', stepAside);
        expect(canSpendAction(afterDodge, 'reaction', 'none', stepAside)).toBe(true);
        expect(actionBudgetView(afterDodge, 'none', stepAside)).toMatchObject({ reactionRemaining: 1, evasionRemaining: 1 });
        const afterTwo = spendEvasion(afterDodge, 'none', stepAside);
        expect(actionBudgetView(afterTwo, 'none', stepAside)).toMatchObject({ reactionRemaining: 0, evasionRemaining: 0 });
    });

    it('lets a general grant pay for anything', () => {
        const combatSense = { any: 1, evasion: 0 };
        const once = spendAction(EMPTY_ACTIONS_SPENT, 'reaction', 'none', combatSense);
        expect(canSpendAction(once, 'reaction', 'none', combatSense)).toBe(true);
        expect(canSpendEvasion(spendAction(once, 'reaction', 'none', combatSense), 'none', combatSense)).toBe(false);
    });

    it('takes every Reaction away when Stunned, grants included', () => {
        expect(canSpendEvasion(EMPTY_ACTIONS_SPENT, 'noActions', { any: 2, evasion: 3 })).toBe(false);
        expect(actionBudgetView(EMPTY_ACTIONS_SPENT, 'noActions', { any: 2, evasion: 3 })).toMatchObject({ reactionRemaining: 0, evasionRemaining: 0 });
    });
});
