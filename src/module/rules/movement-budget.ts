/**
 * Combat movement enforcement (#235) — pure rule logic.
 *
 * During an active encounter, only the combatant whose turn it is may move, and
 * only up to their movement allowance for the turn; spending a Charge/Run action
 * raises that allowance. This evaluates a single attempted token move against
 * those constraints. It is intentionally CONSERVATIVE: anything it can't decide
 * confidently (no active combat, mover isn't in the tracker, allowance unknown)
 * resolves to `allowed: true`, so enforcement never wrongly blocks movement.
 *
 * Foundry-free so it is unit-testable; the preUpdateToken hook feeds it the
 * measured move distance, the per-turn total so far, and the actor's allowance.
 */

import type { FlagValue } from './scene-mechanisms.ts';

export interface MovementEvaluation {
    allowed: boolean;
    reason: 'ok' | 'not-your-turn' | 'over-budget';
    /** Metres still available this turn after the move (clamped at 0); for messaging. */
    remaining: number;
}

export interface MovementEvaluationInput {
    /** Whether enforcement applies at all (active combat + automation === 'full'). */
    enforced: boolean;
    /** True when it is this mover's combat turn. */
    isActorsTurn: boolean;
    /** Metres already moved this turn (before this move). */
    movedThisTurnMetres: number;
    /** Metres this move would add. */
    requestedMetres: number;
    /** Total metres allowed this turn (full move, raised by Charge/Run). 0/negative = unknown → don't enforce budget. */
    allowanceMetres: number;
}

/**
 * Decide whether an attempted move is permitted under combat movement rules.
 * Allows freely when not enforced; blocks off-turn movement; blocks moves whose
 * running total would exceed the turn's allowance (when the allowance is known).
 */
export function evaluateCombatMovement(input: MovementEvaluationInput): MovementEvaluation {
    const { enforced, isActorsTurn, movedThisTurnMetres, requestedMetres, allowanceMetres } = input;

    if (!enforced) return { allowed: true, reason: 'ok', remaining: Number.POSITIVE_INFINITY };

    if (!isActorsTurn) return { allowed: false, reason: 'not-your-turn', remaining: 0 };

    // Unknown allowance (≤ 0) → can't enforce a budget; allow the move.
    if (!(allowanceMetres > 0)) return { allowed: true, reason: 'ok', remaining: Number.POSITIVE_INFINITY };

    const used = Math.max(0, movedThisTurnMetres);
    const requested = Math.max(0, requestedMetres);
    const remaining = Math.max(0, allowanceMetres - used);

    // Small tolerance for grid/float rounding so a legal full move isn't blocked.
    const EPSILON = 0.01;
    if (used + requested > allowanceMetres + EPSILON) {
        return { allowed: false, reason: 'over-budget', remaining };
    }
    return { allowed: true, reason: 'ok', remaining: Math.max(0, remaining - requested) };
}

/** The combat move modes a player selects (the move-mode toggle / token flag).
 *
 * Disengage is NOT a move mode / speed — every line prints it as a Full Action (#416):
 * a Half Move that gives no free attacks, spent through the action economy, so it
 * lives with the combat actions, not in this movement-rate list. */
const MOVEMENT_MODES = ['half', 'full', 'charge', 'run'] as const;
export type MovementMode = (typeof MOVEMENT_MODES)[number];

/** The move mode a stored flag or a move's action names; undefined when it names none (Foundry's `walk`). */
export function parseMovementMode(raw: FlagValue): MovementMode | undefined {
    return MOVEMENT_MODES.find((mode) => mode === raw);
}

/** Movement rates derived on the actor (metres). */
export interface MovementRates {
    half?: number;
    full?: number;
    charge?: number;
    run?: number;
}

/**
 * The metres a combatant may move this turn for the **selected move mode** — the
 * in-combat move-mode toggle (persisted as the token's `movementAction` flag).
 * Half is the half-action move; Full/Charge/Run are full-action moves — Charge/Run
 * raise the allowance to their larger rate. Falls back to the full move when the
 * mode is unset or its rate is unknown; 0 when no rate is known (caller treats 0
 * as "unknown" → budget not enforced).
 */
export function turnMovementAllowance(rates: MovementRates | undefined, mode: MovementMode | undefined): number {
    if (rates === undefined) return 0;
    if (mode !== undefined && typeof rates[mode] === 'number') return rates[mode];
    return typeof rates.full === 'number' ? rates.full : 0;
}

/** Combat-tab move-mode cluster view (#235): what the move-mode toggles render. */
export interface CombatMovementView {
    /** True during an active encounter — show the per-turn budget line + states. */
    inCombat: boolean;
    /** True when the cluster should grey out / turn-gate (in combat, not this actor's turn, not GM). */
    disabled: boolean;
    /** The currently-selected move mode (highlighted toggle), if any. */
    selectedMode: MovementMode | undefined;
    /** Metres still available this turn: what the declared move leaves, or the selected mode's before one is declared. */
    remaining: number;
}

/**
 * Compute the move-mode cluster view from combat state. Pure: the sheet gathers the
 * Foundry state (combat started, whose turn, GM, the token's selected mode, metres
 * moved) and this derives the render flags. GMs are never disabled — they move freely.
 */
export function combatMovementView(input: {
    inCombat: boolean;
    isActorsTurn: boolean;
    isGM: boolean;
    selectedMode: MovementMode | undefined;
    rates: MovementRates | undefined;
    movedThisTurnMetres: number;
    /** Metres it can still move this turn by what it has declared and can pay for (`metresLeft`). */
    metresLeft: number;
    /** Whether it has declared its move: the selected mode then no longer limits what is left. */
    declared: boolean;
}): CombatMovementView {
    const disabled = input.inCombat && !input.isActorsTurn && !input.isGM;
    const remaining = input.declared
        ? input.metresLeft
        : Math.min(input.metresLeft, Math.max(0, turnMovementAllowance(input.rates, input.selectedMode) - input.movedThisTurnMetres));
    return { inCombat: input.inCombat, disabled, selectedMode: input.selectedMode, remaining };
}

/** The token flag (under the system scope) the in-combat move-mode toggle persists. */
export const MOVE_MODE_FLAG = 'movementAction';

/** The slice of a TokenDocument the turn-end move-mode reset touches. */
export interface MoveModeToken {
    getFlag: (scope: string, key: string) => string | undefined;
    /** Resolves to the updated document (Foundry's `TokenDocument#unsetFlag`); the result is not read. */
    unsetFlag: (scope: string, key: string) => Promise<object | undefined>;
}

/**
 * Clear the selected move mode on a combatant's tokens when its turn ends (#610).
 * The move action — Half, Full, Charge or Run — is chosen and spent on each turn
 * (DH2, likewise every line), so a mode picked last turn must not
 * carry into the next one. Only tokens that actually carry the flag are written.
 * @returns How many tokens were cleared.
 */
export async function clearTurnMoveMode(tokens: Iterable<MoveModeToken | null | undefined>, scope: string): Promise<number> {
    const stale = [...tokens].filter((token): token is MoveModeToken => token?.getFlag(scope, MOVE_MODE_FLAG) !== undefined);
    await Promise.all(stale.map(async (token) => token.unsetFlag(scope, MOVE_MODE_FLAG)));
    return stale.length;
}
