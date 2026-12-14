import { describe, expect, it } from 'vitest';
import { actionBudgetView, EMPTY_ACTIONS_SPENT } from './action-budget.ts';
import { actionKindFor, actionUnaffordable, COMBAT_ACTION_TIMINGS, combatActionIcon, combatTimingKey, isCombatActionTiming } from './combat-action-display.ts';

describe('isCombatActionTiming', () => {
    it('accepts every enumerated timing', () => {
        for (const timing of COMBAT_ACTION_TIMINGS) {
            expect(isCombatActionTiming(timing)).toBe(true);
        }
    });

    it('rejects raw item types, empties, and nullish values', () => {
        for (const bad of ['weapon', 'talent', 'originPath', 'trait', '', 'HALF', 'reactionx']) {
            expect(isCombatActionTiming(bad)).toBe(false);
        }
        expect(isCombatActionTiming(undefined)).toBe(false);
        expect(isCombatActionTiming(null)).toBe(false);
    });
});

describe('combatTimingKey', () => {
    it('builds the langpack key for a valid timing', () => {
        expect(combatTimingKey('reaction')).toBe('WH40K.Combat.Actions.Timing.reaction');
        expect(combatTimingKey('half-full')).toBe('WH40K.Combat.Actions.Timing.half-full');
    });

    it('returns "" for a non-timing value so no badge renders (#245)', () => {
        for (const bad of ['weapon', 'talent', 'originPath', '', undefined, null]) {
            expect(combatTimingKey(bad)).toBe('');
        }
    });
});

describe('combatActionIcon', () => {
    it('prefers an explicit non-empty icon', () => {
        expect(combatActionIcon('fa-running', 'reaction')).toBe('fa-running');
        expect(combatActionIcon('fa-crosshairs', undefined)).toBe('fa-crosshairs');
    });

    it('falls back to a per-timing icon when the entry has none', () => {
        expect(combatActionIcon('', 'reaction')).toBe('fa-bolt');
        expect(combatActionIcon(undefined, 'full')).toBe('fa-hourglass');
        expect(combatActionIcon('   ', 'half')).toBe('fa-hourglass-half');
    });

    it('never returns an empty class — degraded entry gets the generic glyph', () => {
        expect(combatActionIcon('', 'weapon')).toBe('fa-circle-dot');
        expect(combatActionIcon(undefined, undefined)).toBe('fa-circle-dot');
        // The invariant that guards the "iconless button" symptom:
        expect(combatActionIcon('', '')).not.toBe('');
    });
});

describe('actionUnaffordable (#768)', () => {
    const left = (spent: Partial<typeof EMPTY_ACTIONS_SPENT>): ReturnType<typeof actionBudgetView> => actionBudgetView({ ...EMPTY_ACTIONS_SPENT, ...spent });

    it('greys what the actions left cannot pay for', () => {
        expect(['half', 'full', 'reaction'].map((type) => actionUnaffordable(type, left({})))).toEqual([false, false, false]);
        expect(['half', 'full', 'reaction'].map((type) => actionUnaffordable(type, left({ half: 1 })))).toEqual([false, true, false]);
        expect(['half', 'full', 'reaction'].map((type) => actionUnaffordable(type, left({ full: 1, reaction: 1 })))).toEqual([true, true, true]);
    });

    it('never greys a Free Action, a variable cost, or anything outside combat', () => {
        expect(['free', 'varies', 'half-full', undefined].map((type) => actionUnaffordable(type, left({ full: 1 })))).toEqual([false, false, false, false]);
        expect(actionUnaffordable('full', null)).toBe(false);
    });

    it('maps only a single-action cost to the economy', () => {
        expect(['half', 'full', 'reaction', 'free', 'varies', 'half-full', undefined].map(actionKindFor)).toEqual([
            'half',
            'full',
            'reaction',
            'free',
            null,
            null,
            null,
        ]);
    });
});
