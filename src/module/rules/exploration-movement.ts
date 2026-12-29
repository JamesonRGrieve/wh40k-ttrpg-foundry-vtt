/**
 * @file Exploration rounds: metered movement outside combat. The pure half.
 *
 * The GM switches a scene into exploration rounds. Each player-owned token may then
 * move up to the rate of the movement style picked on it (the actor's `movement.half`,
 * `.full`, `.charge` or `.run`; Full Move when none is picked), derived from Agility Bonus
 * in every line), times the scene's speed limit, per exploration round, in any order and at any time, until it is
 * spent. The GM ticks the round to refill every allowance. GM moves, teleports and
 * level changes cost nothing, and an active combat on the scene suspends the whole
 * thing: combat's own turn rules govern movement then.
 *
 * A move longer than what is left is split: the token goes as far as the round allows, and
 * the rest of its path is queued on it for the rounds that follow.
 *
 * State lives in three flags. The scene holds `{ active, round, speed, timer }`; a token holds
 * `{ round, metres }`, the metres it has spent in that round, and its queued path. Ticking the round only
 * bumps the scene's counter, so a token's spend from an older round reads as zero
 * without any write to the token.
 *
 * Foundry-free so it is unit-testable; `canvas/exploration-movement-canvas.ts` reads
 * the documents and refuses a move from the `preMoveToken` hook.
 */

import type { FlagValue } from './scene-mechanisms.ts';

/** The speed limits the GM can set: how many times its movement style's rate a character may move in a round. */
export const EXPLORATION_SPEEDS = [0.5, 1, 2, 3, 4] as const;
export type ExplorationSpeed = (typeof EXPLORATION_SPEEDS)[number];

/** The timers the GM can set: real seconds until the next round starts by itself; 0 is no timer. */
export const EXPLORATION_TIMERS = [0, 5, 10, 15, 30, 60] as const;
export type ExplorationTimer = (typeof EXPLORATION_TIMERS)[number];

/** A scene's exploration state, from `flags.wh40k-rpg.exploration`. */
export interface ExplorationState {
    readonly active: boolean;
    /** The exploration round in play; ticking it refills every allowance. */
    readonly round: number;
    /** Times its movement style's rate a character may move in a round. */
    readonly speed: ExplorationSpeed;
    /** Seconds a round lasts before the next starts by itself; 0 when the GM starts each. */
    readonly timer: ExplorationTimer;
}

/** What a token has spent, from `flags.wh40k-rpg.explorationSpent`. */
export interface ExplorationSpend {
    readonly round: number;
    readonly metres: number;
}

/** The state of a scene that has never used exploration rounds. */
export const EXPLORATION_OFF: ExplorationState = { active: false, round: 0, speed: 1, timer: 0 };

/** Slack for grid and float rounding, so a move of exactly the allowance is never refused. */
export const METRE_TOLERANCE = 0.01;

function numberIn(source: object, key: string): number | null {
    const value = key in source ? (source as { readonly [field: string]: FlagValue })[key] : undefined;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The speed limit a stored or clicked value names; one when it names none. */
export function parseExplorationSpeed(raw: FlagValue): ExplorationSpeed {
    return EXPLORATION_SPEEDS.find((speed) => speed === raw) ?? 1;
}

/** The timer a stored or clicked value names; none when it names none. */
export function parseExplorationTimer(raw: FlagValue): ExplorationTimer {
    return EXPLORATION_TIMERS.find((seconds) => seconds === raw) ?? 0;
}

/** A scene's exploration state from its flag; off when the flag is absent or malformed. */
export function parseExplorationState(raw: FlagValue): ExplorationState {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return EXPLORATION_OFF;
    const active = 'active' in raw && (raw as { readonly active?: FlagValue }).active === true;
    const round = numberIn(raw, 'round');
    return {
        active,
        round: round !== null && round >= 0 ? Math.floor(round) : 0,
        speed: parseExplorationSpeed(numberIn(raw, 'speed')),
        timer: parseExplorationTimer(numberIn(raw, 'timer')),
    };
}

/** A token's spend from its flag; null when the flag is absent or malformed. */
export function parseExplorationSpend(raw: FlagValue): ExplorationSpend | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const round = numberIn(raw, 'round');
    const metres = numberIn(raw, 'metres');
    if (round === null || metres === null) return null;
    return { round, metres: Math.max(0, metres) };
}

/** Metres a token has spent in the given round: a spend from another round is no spend. */
export function spentInRound(spend: ExplorationSpend | null, round: number): number {
    return spend !== null && spend.round === round ? spend.metres : 0;
}

/** The token's spend after a move of `metres` in `round`. */
export function spendAfterMove(spend: ExplorationSpend | null, round: number, metres: number): ExplorationSpend {
    return { round, metres: spentInRound(spend, round) + Math.max(0, metres) };
}

/** The state after the GM switches exploration rounds on or off. Switching on starts a fresh round. */
export function explorationToggled(state: ExplorationState, active: boolean): ExplorationState {
    if (active === state.active) return state;
    return { ...state, active, round: active ? state.round + 1 : state.round };
}

/** The state after the GM ticks the round. */
export function explorationTicked(state: ExplorationState): ExplorationState {
    return { ...state, round: state.round + 1 };
}

/** The metres a character may move in a round: its movement style's rate times the speed limit. */
export function explorationAllowance(state: ExplorationState, rate: number): number {
    return rate * state.speed;
}

/** Why a move is allowed without being metered. */
type ExplorationExemption = 'inactive' | 'combat' | 'gm' | 'not-player-owned' | 'teleport' | 'level-change' | 'unknown-allowance';

/** What exploration rounds make of an attempted move. */
export type ExplorationDecision =
    | { readonly kind: 'exempt'; readonly why: ExplorationExemption }
    | { readonly kind: 'allow'; readonly remaining: number }
    | { readonly kind: 'refuse'; readonly remaining: number };

/** The facts one attempted move is judged on. */
export interface ExplorationMoveInput {
    readonly state: ExplorationState;
    /** A combat has started on this scene (or a scene-less one): combat's rules apply. */
    readonly combatActive: boolean;
    readonly moverIsGM: boolean;
    readonly playerOwned: boolean;
    /** The move ends in a teleporting action (Foundry's `displace`, `blink`). */
    readonly teleport: boolean;
    /** The move changes the token's level (a changeLevel region, a stair). */
    readonly levelChange: boolean;
    /** Metres the token may move in a round, the speed limit applied; 0 or less when unknown. */
    readonly allowance: number;
    /** Metres already spent this round. */
    readonly spent: number;
    /** Metres this move covers. */
    readonly requested: number;
}

/**
 * Decide one move under exploration rounds. Conservative like combat enforcement:
 * anything it cannot judge (no allowance known) is let through rather than freezing
 * a token.
 */
export function decideExplorationMove(input: ExplorationMoveInput): ExplorationDecision {
    if (!input.state.active) return { kind: 'exempt', why: 'inactive' };
    if (input.combatActive) return { kind: 'exempt', why: 'combat' };
    if (input.moverIsGM) return { kind: 'exempt', why: 'gm' };
    if (!input.playerOwned) return { kind: 'exempt', why: 'not-player-owned' };
    if (input.teleport) return { kind: 'exempt', why: 'teleport' };
    if (input.levelChange) return { kind: 'exempt', why: 'level-change' };
    if (!(input.allowance > 0)) return { kind: 'exempt', why: 'unknown-allowance' };
    const spent = Math.max(0, input.spent);
    const requested = Math.max(0, input.requested);
    const left = Math.max(0, input.allowance - spent);
    if (spent + requested > input.allowance + METRE_TOLERANCE) return { kind: 'refuse', remaining: left };
    return { kind: 'allow', remaining: Math.max(0, left - requested) };
}

/** One step of a measured path: where it ends and what it costs in metres. */
export interface ExplorationStep {
    readonly x: number;
    readonly y: number;
    readonly elevation: number;
    readonly cost: number;
}

/** A path split at what is left of the round. */
export interface ExplorationSplit<T> {
    readonly now: readonly T[];
    readonly later: readonly T[];
}

/** The point `metres` along a step, kept short of it so that it never costs more; null when that is no distance. */
function cutStep<T extends ExplorationStep>(from: Omit<ExplorationStep, 'cost'>, step: T, metres: number): T | null {
    const part = metres / step.cost;
    const x = from.x + Math.trunc((step.x - from.x) * part);
    const y = from.y + Math.trunc((step.y - from.y) * part);
    const elevation = from.elevation + (step.elevation - from.elevation) * part;
    return x === from.x && y === from.y && elevation === from.elevation ? null : { ...step, x, y, elevation, cost: metres };
}

/**
 * Split a path at the last step that fits in `left` metres. On a grid each step is one
 * space and is walked whole or not at all; without one (`divisible`) the step that does
 * not fit is itself cut at the metres left.
 */
export function splitExplorationPath<T extends ExplorationStep>(
    origin: Omit<ExplorationStep, 'cost'>,
    steps: readonly T[],
    left: number,
    divisible: boolean,
): ExplorationSplit<T> {
    let used = 0;
    let from = origin;
    for (const [index, step] of steps.entries()) {
        if (used + step.cost > left + METRE_TOLERANCE) {
            const now = steps.slice(0, index);
            const later = steps.slice(index);
            const cut = divisible && left > used ? cutStep(from, step, left - used) : null;
            if (cut === null) return { now, later };
            return { now: [...now, cut], later: [{ ...step, cost: step.cost - cut.cost }, ...later.slice(1)] };
        }
        used += step.cost;
        from = step;
    }
    return { now: steps, later: [] };
}

/** A waypoint of a queued path, as Foundry's `TokenDocument#move` takes it. */
export interface QueuedWaypoint {
    readonly x: number;
    readonly y: number;
    readonly elevation: number;
    readonly level?: string | null | undefined;
    readonly action: string;
    readonly snapped: boolean;
    readonly explicit: boolean;
    readonly checkpoint: boolean;
}

/** The path a token walks on in the rounds that follow, from `flags.wh40k-rpg.explorationQueue`. */
export interface ExplorationQueue {
    /** The user whose client walks it on. */
    readonly user: string;
    /** Where the token must still stand for the path to go on. */
    readonly from: { readonly x: number; readonly y: number; readonly level: string | null };
    readonly metres: number;
    readonly waypoints: readonly QueuedWaypoint[];
    readonly autoRotate: boolean;
    readonly showRuler: boolean;
}

/** A token's queued path from its flag; null when there is none or it is malformed. */
export function parseExplorationQueue(raw: FlagValue): ExplorationQueue | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const { user, from, waypoints } = raw as { readonly user?: FlagValue; readonly from?: FlagValue; readonly waypoints?: FlagValue };
    if (typeof user !== 'string' || typeof from !== 'object' || from === null || !Array.isArray(waypoints) || waypoints.length === 0) return null;
    if (numberIn(raw, 'metres') === null || numberIn(from, 'x') === null || numberIn(from, 'y') === null) return null;
    const isPath = (waypoints as readonly FlagValue[]).every(
        (point) => typeof point === 'object' && point !== null && numberIn(point, 'x') !== null && numberIn(point, 'y') !== null,
    );
    return isPath ? (raw as ExplorationQueue) : null;
}

/** Metres left this round, for the HUD; null when exploration rounds do not meter this token. */
export function explorationRemaining(state: ExplorationState, allowance: number, spend: ExplorationSpend | null): number | null {
    if (!state.active || !(allowance > 0)) return null;
    return Math.max(0, allowance - spentInRound(spend, state.round));
}

/** Metres left or allowed, for display: one decimal, never rounded up to more than can be moved. */
export function displayMetresLeft(metres: number): string {
    return String(Math.floor((metres + METRE_TOLERANCE) * 10) / 10);
}

/** Round a metre figure for display: one decimal, trailing zero dropped. */
export function displayMetres(metres: number): string {
    return String(Math.round(metres * 10) / 10);
}
