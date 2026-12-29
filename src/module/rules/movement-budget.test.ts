/**
 * Tests for combat movement enforcement rule logic (#235).
 */

import { describe, expect, it } from 'vitest';
import {
    clearTurnMoveMode,
    combatMovementView,
    evaluateCombatMovement,
    MOVE_MODE_FLAG,
    type MoveModeToken,
    parseMovementMode,
    turnMovementAllowance,
} from './movement-budget.ts';

const base = { enforced: true, isActorsTurn: true, movedThisTurnMetres: 0, requestedMetres: 5, allowanceMetres: 10 };

describe('evaluateCombatMovement', () => {
    it('allows freely when enforcement is off', () => {
        const r = evaluateCombatMovement({ ...base, enforced: false, isActorsTurn: false, requestedMetres: 999 });
        expect(r.allowed).toBe(true);
        expect(r.reason).toBe('ok');
    });

    it("blocks movement when it is not the mover's turn", () => {
        const r = evaluateCombatMovement({ ...base, isActorsTurn: false });
        expect(r.allowed).toBe(false);
        expect(r.reason).toBe('not-your-turn');
    });

    it('allows when the allowance is unknown (<= 0) — never enforce a budget we cannot compute', () => {
        expect(evaluateCombatMovement({ ...base, allowanceMetres: 0, requestedMetres: 999 }).allowed).toBe(true);
        expect(evaluateCombatMovement({ ...base, allowanceMetres: -1, requestedMetres: 999 }).allowed).toBe(true);
    });

    it('allows a move within the remaining budget and reports remaining', () => {
        const r = evaluateCombatMovement({ ...base, movedThisTurnMetres: 3, requestedMetres: 4, allowanceMetres: 10 });
        expect(r.allowed).toBe(true);
        expect(r.remaining).toBe(3); // 10 - (3 + 4)
    });

    it('blocks a move whose running total exceeds the allowance', () => {
        const r = evaluateCombatMovement({ ...base, movedThisTurnMetres: 8, requestedMetres: 4, allowanceMetres: 10 });
        expect(r.allowed).toBe(false);
        expect(r.reason).toBe('over-budget');
        expect(r.remaining).toBe(2);
    });

    it('tolerates tiny float/grid rounding at the allowance boundary', () => {
        expect(evaluateCombatMovement({ ...base, movedThisTurnMetres: 0, requestedMetres: 10.005, allowanceMetres: 10 }).allowed).toBe(true);
        expect(evaluateCombatMovement({ ...base, movedThisTurnMetres: 0, requestedMetres: 10.5, allowanceMetres: 10 }).allowed).toBe(false);
    });
});

describe('parseMovementMode', () => {
    it('names the four move modes and nothing else', () => {
        expect(['half', 'full', 'charge', 'run'].map(parseMovementMode)).toEqual(['half', 'full', 'charge', 'run']);
        expect(['walk', 'disengage', null, undefined, 3].map(parseMovementMode)).toEqual([undefined, undefined, undefined, undefined, undefined]);
    });
});

describe('turnMovementAllowance', () => {
    const rates = { half: 4, full: 8, charge: 12, run: 24 };

    it('defaults to a full move when no mode is selected', () => {
        expect(turnMovementAllowance(rates, undefined)).toBe(8);
        expect(turnMovementAllowance({ full: 8 }, undefined)).toBe(8);
    });

    it('returns the rate for the selected move mode', () => {
        expect(turnMovementAllowance(rates, 'half')).toBe(4);
        expect(turnMovementAllowance(rates, 'full')).toBe(8);
        expect(turnMovementAllowance(rates, 'charge')).toBe(12);
        expect(turnMovementAllowance(rates, 'run')).toBe(24);
    });

    // Disengage is no longer a move mode / speed — it is a Half Action (#416),
    // spent through the action economy, not selected here.

    it('falls back to the full move when the selected mode has no rate', () => {
        expect(turnMovementAllowance({ full: 8 }, 'charge')).toBe(8);
    });

    it('returns 0 (unknown) when rates are missing', () => {
        expect(turnMovementAllowance(undefined, undefined)).toBe(0);
        expect(turnMovementAllowance({}, 'run')).toBe(0);
    });
});

describe('combatMovementView', () => {
    const rates = { half: 4, full: 8, charge: 12, run: 24 };

    it('is enabled and shows remaining allowance on the actor’s turn', () => {
        const view = combatMovementView({
            inCombat: true,
            isActorsTurn: true,
            isGM: false,
            selectedMode: 'charge',
            rates,
            movedThisTurnMetres: 4,
            metresLeft: 24,
            declared: false,
        });
        expect(view.disabled).toBe(false);
        expect(view.selectedMode).toBe('charge');
        expect(view.remaining).toBe(8); // 12 charge − 4 moved
    });

    it('disables (turn-gates) a player when it is not their turn', () => {
        const view = combatMovementView({
            inCombat: true,
            isActorsTurn: false,
            isGM: false,
            selectedMode: 'full',
            rates,
            movedThisTurnMetres: 0,
            metresLeft: 24,
            declared: false,
        });
        expect(view.disabled).toBe(true);
    });

    it('never disables a GM — GMs move freely', () => {
        const view = combatMovementView({
            inCombat: true,
            isActorsTurn: false,
            isGM: true,
            selectedMode: 'full',
            rates,
            movedThisTurnMetres: 0,
            metresLeft: 24,
            declared: false,
        });
        expect(view.disabled).toBe(false);
    });

    it('is never disabled out of combat', () => {
        const view = combatMovementView({
            inCombat: false,
            isActorsTurn: false,
            isGM: false,
            selectedMode: undefined,
            rates,
            movedThisTurnMetres: 0,
            metresLeft: 24,
            declared: false,
        });
        expect(view.disabled).toBe(false);
        expect(view.inCombat).toBe(false);
    });

    it('clamps remaining at 0 once the budget is spent', () => {
        const view = combatMovementView({
            inCombat: true,
            isActorsTurn: true,
            isGM: false,
            selectedMode: 'full',
            rates,
            movedThisTurnMetres: 10,
            metresLeft: 24,
            declared: false,
        });
        expect(view.remaining).toBe(0); // 8 full − 10 moved → clamped
    });

    it('shows what the declared move leaves, whatever move button is lit', () => {
        const turn = { inCombat: true, isActorsTurn: true, isGM: false, rates, movedThisTurnMetres: 3 };
        // A Half Move of 4 declared, 3 walked, no action left: 1 m, though Full (8) is lit.
        expect(combatMovementView({ ...turn, selectedMode: 'full', metresLeft: 1, declared: true }).remaining).toBe(1);
        // Two Half Moves paid for, though Half (4) is lit.
        expect(combatMovementView({ ...turn, selectedMode: 'half', metresLeft: 5, declared: true }).remaining).toBe(5);
    });

    it('never shows more than the actions left can buy', () => {
        const view = combatMovementView({
            inCombat: true,
            isActorsTurn: true,
            isGM: false,
            selectedMode: 'full',
            rates,
            movedThisTurnMetres: 0,
            metresLeft: 4,
            declared: false,
        });
        expect(view.remaining).toBe(4);
    });
});

/** #610: the move mode is chosen each turn, so the turn end clears it. */
describe('clearTurnMoveMode', () => {
    const tokenWith = (mode: string | undefined): MoveModeToken & { cleared: string[] } => {
        const cleared: string[] = [];
        return {
            cleared,
            getFlag: (_scope, key) => (key === MOVE_MODE_FLAG ? mode : undefined),
            unsetFlag: async (scope, key) => {
                cleared.push(`${scope}.${key}`);
                return Promise.resolve(undefined);
            },
        };
    };

    it('clears a token that ran last turn', async () => {
        const runner = tokenWith('run');
        await expect(clearTurnMoveMode([runner], 'wh40k-rpg')).resolves.toBe(1);
        expect(runner.cleared).toEqual(['wh40k-rpg.movementAction']);
    });

    it('leaves a token with no move mode untouched and skips missing tokens', async () => {
        const idle = tokenWith(undefined);
        const charger = tokenWith('charge');
        await expect(clearTurnMoveMode([idle, null, undefined, charger], 'wh40k-rpg')).resolves.toBe(1);
        expect(idle.cleared).toEqual([]);
        expect(charger.cleared).toEqual(['wh40k-rpg.movementAction']);
    });
});
