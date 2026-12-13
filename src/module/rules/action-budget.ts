/**
 * Per-turn action economy (#264). Pure, Foundry-free model of the DH2 action
 * budget so it is unit-testable; the combat glue (combatant flag, turn reset,
 * HUD wiring) lives in {@link ./action-economy.ts}.
 *
 * DH2 economy (core rules, "Actions"): in a turn a combatant may take one
 * **Full** action OR two **Half** actions, plus any number of **Free** actions
 * (GM-gated, uncapped here) and one **Reaction** (Dodge/Parry, used on other
 * combatants' turns). We model the Full/Half pool as 2 action points — a Full
 * costs both, a Half costs one.
 *
 * Talents, traits and gear can grant more Reactions (#776), some of them only for
 * Evasion (Dodge or Parry). The grants are data ({@link ReactionGrants}, summed
 * from the bearer's items by `rules/reaction-grants.ts`); the budget counts the
 * Reactions spent on Evasion apart from the rest, so an Evasion-only Reaction can
 * never pay for anything else.
 */

import type { ActionLimit } from './condition-mechanics.ts';

export type ActionKind = 'full' | 'half' | 'free' | 'reaction';

/** Count of each action kind spent so far this turn. */
export interface ActionsSpent {
    full: number;
    half: number;
    free: number;
    /** Every Reaction spent, Evasion included. */
    reaction: number;
    /** The Reactions among {@link reaction} that were an Evasion (Dodge or Parry). */
    evasion: number;
}

/** A fresh, nothing-spent budget. */
export const EMPTY_ACTIONS_SPENT: ActionsSpent = { full: 0, half: 0, free: 0, reaction: 0, evasion: 0 };

/** Reactions granted beyond the one every combatant has (#776). */
export interface ReactionGrants {
    /** Extra Reactions usable for anything. */
    readonly any: number;
    /** Extra Reactions usable only for Evasion. */
    readonly evasion: number;
}

/** No extra Reactions. */
export const NO_REACTION_GRANTS: ReactionGrants = { any: 0, evasion: 0 };

/** Action points available per turn (1 Full = 2 points, 1 Half = 1 point). */
const ACTION_POINTS_PER_TURN = 2;
/** Reactions available before the combatant's next turn. */
const REACTIONS_PER_ROUND = 1;

/** Clamp a persisted-flag field to a non-negative integer count. */
function clampCount(raw: number | string | boolean | null | undefined): number {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** Coerce a persisted combatant-flag value into a valid {@link ActionsSpent}. */
// eslint-disable-next-line no-restricted-syntax -- boundary: the combatant flag is an untyped persisted Foundry blob; coerced field-by-field below
export function coerceActionsSpent(value: unknown): ActionsSpent {
    if (value === null || typeof value !== 'object') return { ...EMPTY_ACTIONS_SPENT };
    // eslint-disable-next-line no-restricted-syntax -- boundary: persisted flag object; each field is re-validated by clampCount
    const v = value as Record<string, number | string | boolean | null | undefined>;
    const reaction = clampCount(v['reaction']);
    return {
        full: clampCount(v['full']),
        half: clampCount(v['half']),
        free: clampCount(v['free']),
        reaction,
        evasion: Math.min(reaction, clampCount(v['evasion'])),
    };
}

/** Full/Half points consumed so far. */
export function usedActionPoints(spent: ActionsSpent): number {
    return spent.full * ACTION_POINTS_PER_TURN + spent.half;
}

/**
 * Full/Half action points a limit leaves the combatant per turn.
 *  - `noActions` / `loseTurn`: none (the bearer cannot act on its turn);
 *  - `halfActionOnly`: a single Half action (Pinned);
 *  - `grappleOnly` / `none`: the normal pool — `grappleOnly` restricts WHICH
 *    actions may be taken, not how many, and the budget does not model action
 *    identity, so it is surfaced on the view rather than enforced here.
 */
function actionPointsUnder(limit: ActionLimit): number {
    if (limit === 'noActions' || limit === 'loseTurn') return 0;
    if (limit === 'halfActionOnly') return 1;
    return ACTION_POINTS_PER_TURN;
}

/** General (any-use) Reactions a limit leaves the combatant. Only `noActions` (Stunned) removes them. */
function reactionsUnder(limit: ActionLimit, grants: ReactionGrants): number {
    return limit === 'noActions' ? 0 : REACTIONS_PER_ROUND + grants.any;
}

/** Evasion-only Reactions a limit leaves the combatant. */
function evasionReactionsUnder(limit: ActionLimit, grants: ReactionGrants): number {
    return limit === 'noActions' ? 0 : grants.evasion;
}

/**
 * General Reactions used so far: every non-Evasion Reaction, plus the Evasions the
 * Evasion-only grants could not cover.
 */
function generalReactionsUsed(spent: ActionsSpent, limit: ActionLimit, grants: ReactionGrants): number {
    const evasionOnly = evasionReactionsUnder(limit, grants);
    return spent.reaction - spent.evasion + Math.max(0, spent.evasion - evasionOnly);
}

/** Every Reaction an Evasion may still draw on: the general ones left plus the Evasion-only ones left. */
function evasionsRemaining(spent: ActionsSpent, limit: ActionLimit, grants: ReactionGrants): number {
    return Math.max(0, reactionsUnder(limit, grants) + evasionReactionsUnder(limit, grants) - spent.reaction);
}

/** Whether the combatant may still take an Evasion (Dodge or Parry) as a Reaction. */
export function canSpendEvasion(spent: ActionsSpent, limit: ActionLimit = 'none', grants: ReactionGrants = NO_REACTION_GRANTS): boolean {
    return evasionsRemaining(spent, limit, grants) > 0;
}

/** Spend a Reaction on an Evasion (pure; a disallowed spend is a no-op). */
export function spendEvasion(spent: ActionsSpent, limit: ActionLimit = 'none', grants: ReactionGrants = NO_REACTION_GRANTS): ActionsSpent {
    if (!canSpendEvasion(spent, limit, grants)) return spent;
    return { ...spent, reaction: spent.reaction + 1, evasion: spent.evasion + 1 };
}

/**
 * Whether the combatant may still spend an action of the given kind, under the
 * action limit its active conditions impose (`rules/condition-mechanics.ts`).
 * @param {ActionsSpent} spent  Actions spent so far this turn.
 * @param {ActionKind} kind  The action to spend.
 * @param {ActionLimit} [limit]  The governing condition action limit.
 * @param {ReactionGrants} [grants]  Extra Reactions the bearer's items grant.
 * @returns {boolean}  Whether the spend is allowed. A `reaction` here is one that is
 *   not an Evasion, so it may only use the general Reactions ({@link canSpendEvasion}).
 */
export function canSpendAction(spent: ActionsSpent, kind: ActionKind, limit: ActionLimit = 'none', grants: ReactionGrants = NO_REACTION_GRANTS): boolean {
    const points = actionPointsUnder(limit);
    if (kind === 'full') return points >= ACTION_POINTS_PER_TURN && usedActionPoints(spent) === 0;
    if (kind === 'half') return usedActionPoints(spent) <= points - 1;
    if (kind === 'reaction') return generalReactionsUsed(spent, limit, grants) < reactionsUnder(limit, grants);
    // free — GM-gated, no hard cap; but a bearer who cannot act at all takes none.
    return points > 0;
}

/** Spend one action of the given kind (pure; clamps — a disallowed spend is a no-op). */
export function spendAction(spent: ActionsSpent, kind: ActionKind, limit: ActionLimit = 'none', grants: ReactionGrants = NO_REACTION_GRANTS): ActionsSpent {
    if (!canSpendAction(spent, kind, limit, grants)) return spent;
    return { ...spent, [kind]: spent[kind] + 1 };
}

/** Refund (undo) one spent action of the given kind, never below zero. */
export function refundAction(spent: ActionsSpent, kind: ActionKind): ActionsSpent {
    if (spent[kind] <= 0) return spent;
    const next = { ...spent, [kind]: spent[kind] - 1 };
    return { ...next, evasion: Math.min(next.evasion, next.reaction) };
}

/** Readout for the combat HUD. */
export interface ActionBudgetView {
    fullAvailable: boolean;
    halfRemaining: number;
    /** General Reactions left (usable for anything). */
    reactionRemaining: number;
    /** Reactions an Evasion may still draw on: the general ones plus the Evasion-only ones. */
    evasionRemaining: number;
    freeSpent: number;
    usedPoints: number;
    /** The condition action limit the readout was computed under. */
    actionLimit: ActionLimit;
}

/** Project the spent state into a display readout, under the bearer's action limit. */
export function actionBudgetView(spent: ActionsSpent, limit: ActionLimit = 'none', grants: ReactionGrants = NO_REACTION_GRANTS): ActionBudgetView {
    const usedPoints = usedActionPoints(spent);
    return {
        fullAvailable: canSpendAction(spent, 'full', limit),
        halfRemaining: Math.max(0, actionPointsUnder(limit) - usedPoints),
        reactionRemaining: Math.max(0, reactionsUnder(limit, grants) - generalReactionsUsed(spent, limit, grants)),
        evasionRemaining: evasionsRemaining(spent, limit, grants),
        freeSpent: spent.free,
        usedPoints,
        actionLimit: limit,
    };
}
