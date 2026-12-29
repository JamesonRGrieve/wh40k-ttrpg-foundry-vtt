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
 * State lives in two flags. The scene holds `{ active, round, speed, timer }`; a token holds
 * `{ round, metres }`, the metres it has spent in that round. Ticking the round only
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
const METRE_TOLERANCE = 0.01;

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
