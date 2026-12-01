/**
 * Pinning test driver (#111).
 *
 * Pinning Test = Challenging (+0) Willpower. Triggered by Suppressing
 * Fire (Hard −20 BS, kill-zone) and by certain heavy ranged hits.
 *
 * Failure → Pinned condition: Half Action only, −20 BS, must move
 * toward / stay in cover. End-of-turn escape = Challenging (+0) WP,
 * +30 if not currently being shot at OR if in cover.
 *
 * This module exposes the pure resolvers. The Suppressing-Fire action
 * trigger, condition-application hook, and end-of-turn auto-escape
 * loop are wired by the engine consumer.
 */

import { nonNegInt } from './_num.ts';

/** Penalty applied to BS while Pinned. */
export const PINNED_BS_PENALTY = -20;

/** Pinned actors are restricted to Half Actions. */
export const PINNED_ACTION_RESTRICTION = 'half-action-only' as const;

/** Bonus on the end-of-turn escape test when the actor is in cover OR not being shot at. */
export const ESCAPE_PINNING_FAVOURABLE_BONUS = 30;

export interface PinningTestInput {
    /** Actor's full Willpower characteristic total. */
    willpowerTotal: number;
    /** Additional modifier from the trigger source (e.g. Fear (X) composition). 0 by default. */
    triggerModifier?: number;
}

/** Compose the WP target for the initial Pinning resist test. */
export function resolvePinningTest(input: PinningTestInput): { target: number } {
    const wp = nonNegInt(input.willpowerTotal);
    const mod = Number.isFinite(input.triggerModifier) ? Math.trunc(input.triggerModifier ?? 0) : 0;
    return { target: Math.max(0, wp + mod) };
}

export interface EscapePinningInput {
    /** Actor's full Willpower characteristic total. */
    willpowerTotal: number;
    /** True if the actor was not shot at this round. */
    notBeingShotAt: boolean;
    /** True if the actor is in cover. */
    inCover: boolean;
}

/**
 * Compose the WP target for the end-of-turn auto-escape test. RAW
 * grants a +30 bonus if EITHER the actor is in cover OR was not shot
 * at this round (the two conditions don't stack — they share the same
 * favourable bonus).
 */
export function resolveEscapePinningTest(input: EscapePinningInput): { target: number; favourableBonus: boolean } {
    const wp = nonNegInt(input.willpowerTotal);
    const favourable = input.notBeingShotAt || input.inCover;
    const target = wp + (favourable ? ESCAPE_PINNING_FAVOURABLE_BONUS : 0);
    return { target: Math.max(0, target), favourableBonus: favourable };
}

/** The arc and Pinning modifier a Suppressing Fire action prints. */
export interface SuppressionArc {
    /** Arc width in degrees. */
    readonly angle: number;
    /** Modifier on the Pinning test of everyone in the arc. */
    readonly pinningModifier: number;
}

/**
 * Suppressing Fire's arc and Pinning test by action: semi-auto 30° and a Difficult
 * (-10) test, full-auto 45° and a Hard (-20) test. Null for any other action.
 */
export function suppressionArc(action: string): SuppressionArc | null {
    if (action === 'Suppressing Fire - Semi') return { angle: 30, pinningModifier: -10 };
    if (action === 'Suppressing Fire - Full') return { angle: 45, pinningModifier: -20 };
    return null;
}

/** The Pinning test an Overwatch shot's target takes: Challenging (+0). Null for any other action. */
export function overwatchPinningModifier(action: string): number | null {
    return action === 'Overwatch' ? 0 : null;
}

/** One creature a suppressing or overwatch attack calls on to test Pinning. */
export interface PinningCall {
    readonly uuid: string | null;
    readonly name: string;
    readonly modifier: number;
}
