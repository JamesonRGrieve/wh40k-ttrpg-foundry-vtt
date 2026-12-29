/**
 * @file Exploration rounds on the canvas: the scene's round, speed limit and timer as
 * the GM's window reads and sets them, the `preMoveToken` refusal of a move past a token's allowance, the spend recorded
 * after each metered move, and the "metres left" readout on the token HUD.
 *
 * The decisions are `rules/exploration-movement.ts`. A move is refused BEFORE it
 * happens, through Foundry V14's pre-move hook, never snapped back afterwards. The
 * moving client records the spend on the token (its owner may write it), and keeps a
 * local tally too, so a second move made before that write lands is still metered.
 */

import { SYSTEM_ID } from '../constants.ts';
import { isCharacterActorType } from '../documents/actor-types.ts';
import { t } from '../i18n/t.ts';
import {
    decideExplorationMove,
    displayMetres,
    displayMetresLeft,
    EXPLORATION_OFF,
    EXPLORATION_SPEEDS,
    EXPLORATION_TIMERS,
    type ExplorationSpeed,
    type ExplorationSpend,
    type ExplorationState,
    type ExplorationTimer,
    explorationAllowance,
    explorationRemaining,
    explorationTicked,
    explorationToggled,
    parseExplorationSpend,
    parseExplorationState,
    spendAfterMove,
    spentInRound,
} from '../rules/exploration-movement.ts';
import { MOVE_MODE_FLAG, type MovementRates, parseMovementMode, turnMovementAllowance } from '../rules/movement-budget.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** The scene flag holding `{ active, round, speed, timer }`. */
export const EXPLORATION_FLAG = 'exploration';
/** The token flag holding `{ round, metres }`. */
export const SPENT_FLAG = 'explorationSpent';

/* -------------------------------------------- */
/*  Surfaces                                    */
/* -------------------------------------------- */

interface FlaggedDoc {
    readonly flags: object;
}

/** A position as a movement records it. */
interface MovePosition {
    readonly x: number;
    readonly y: number;
    readonly level?: string | null | undefined;
}

/** A region the token stands in, with the behaviours that make it a stair. */
interface StandingRegion {
    readonly behaviors: Iterable<{ readonly type: string; readonly disabled: boolean }>;
}

/** The slice of a Scene exploration rounds read and write. */
export interface ExplorationScene extends FlaggedDoc {
    readonly id: string | null;
    readonly name: string;
    readonly tokens: Iterable<ExplorationToken>;
    setFlag: (scope: string, key: string, value: ExplorationState) => Promise<object | undefined>;
}

/** The slice of a TokenDocument exploration rounds read and write. */
export interface ExplorationToken extends FlaggedDoc {
    readonly id: string | null;
    readonly name: string;
    readonly parent: ExplorationScene | null;
    /** Whether every token of the actor is the same character, not a copy with a sheet of its own. */
    readonly actorLink?: boolean;
    readonly actor: {
        readonly id?: string | null;
        readonly type?: string;
        readonly hasPlayerOwner: boolean;
        readonly system: { readonly movement?: MovementRates };
    } | null;
    /** The movement action picked in Foundry's own token controls. */
    readonly movementAction?: string | null;
    readonly regions?: Iterable<StandingRegion>;
    testInsideRegion?: (region: StandingRegion, position: MovePosition) => boolean;
    setFlag: (scope: string, key: string, value: ExplorationSpend) => Promise<object | undefined>;
}

/** The slice of Foundry's pending or completed movement the meter reads. */
export interface ExplorationMovement {
    readonly id: string;
    readonly origin: MovePosition;
    readonly destination: MovePosition;
    readonly passed: { readonly distance: number; readonly cost: number; readonly waypoints: ReadonlyArray<{ readonly action: string }> };
}

/** A combat, as the suspension check reads it. */
interface ExplorationCombat {
    readonly started: boolean;
    readonly scene: { readonly id: string | null } | null;
}

/* -------------------------------------------- */
/*  Reads                                       */
/* -------------------------------------------- */

function systemFlag(doc: FlaggedDoc, key: string): FlagValue {
    // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; a flag holds JSON, which FlagValue covers
    return foundry.utils.getProperty(doc.flags, `${SYSTEM_ID}.${key}`) as FlagValue;
}

/** A scene's exploration state. */
export function explorationStateOf(scene: FlaggedDoc | null | undefined): ExplorationState {
    return scene == null ? EXPLORATION_OFF : parseExplorationState(systemFlag(scene, EXPLORATION_FLAG));
}

/** The moving client's own tally per token, ahead of the flag write. */
const localSpend = new Map<string, ExplorationSpend>();

/** A token's spend: the flag, or this client's tally when that is further on. */
function spendOf(token: ExplorationToken, round: number): ExplorationSpend | null {
    const stored = parseExplorationSpend(systemFlag(token, SPENT_FLAG));
    const local = token.id === null ? undefined : localSpend.get(token.id);
    if (local?.round !== round) return stored;
    return spentInRound(stored, round) >= local.metres ? stored : local;
}

/**
 * Metres the token may move in a round: the rate of its movement style times the scene's
 * speed limit; 0 when unknown. The style is the move's own action when that names one,
 * else the one picked in Foundry's token controls, else the one picked on the token HUD
 * or the sheet; with none picked it is the Full Move.
 */
function allowanceOf(token: ExplorationToken, state: ExplorationState, action?: string): number {
    const mode = parseMovementMode(action) ?? parseMovementMode(token.movementAction) ?? parseMovementMode(systemFlag(token, MOVE_MODE_FLAG));
    const rate = turnMovementAllowance(token.actor?.system.movement, mode);
    return Number.isFinite(rate) ? explorationAllowance(state, rate) : 0;
}

/** Whether a token update picked another movement style, or cleared it. */
export function movementStyleChanged(changed: { readonly flags?: object; readonly movementAction?: string | null }): boolean {
    if (changed.movementAction !== undefined) return true;
    if (changed.flags === undefined) return false;
    return [MOVE_MODE_FLAG, `-=${MOVE_MODE_FLAG}`].some((key) => systemFlag({ flags: changed.flags ?? {} }, key) !== undefined);
}

/** Whether a started combat governs this scene (a combat with no scene governs every scene). */
export function combatOnScene(sceneId: string | null): boolean {
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.combats is Foundry's CombatEncounters collection; the meter reads each combat's started flag and scene
    const combats = game.combats as unknown as Iterable<ExplorationCombat>;
    for (const combat of combats) if (combat.started && (combat.scene === null || combat.scene.id === sceneId)) return true;
    return false;
}

/** Whether the movement ends in an action that teleports (Foundry's `displace`, `blink`). */
function endsInTeleport(movement: ExplorationMovement): boolean {
    const action = movement.passed.waypoints.at(-1)?.action;
    if (action === undefined) return false;
    // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.Token.movement.actions is untyped in the V14 typings; each entry's teleport flag is read
    const actions = CONFIG.Token.movement.actions as unknown as Record<string, { teleport?: boolean } | undefined>;
    return actions[action]?.teleport === true;
}

/**
 * Whether the movement belongs to a level change: it crosses levels, or it is the
 * short step a changeLevel region makes inside itself before switching the level.
 */
function isLevelChange(token: ExplorationToken, movement: ExplorationMovement): boolean {
    if ((movement.origin.level ?? null) !== (movement.destination.level ?? null)) return true;
    const inside = token.testInsideRegion;
    if (inside === undefined) return false;
    for (const region of token.regions ?? []) {
        const stair = Array.from(region.behaviors).some((behaviour) => behaviour.type === 'changeLevel' && !behaviour.disabled);
        if (stair && inside.call(token, region, movement.origin) && inside.call(token, region, movement.destination)) return true;
    }
    return false;
}

/** Metres a movement covers: its cost (terrain counts), or its distance when the cost is not finite. */
function movementMetres(movement: ExplorationMovement): number {
    return Number.isFinite(movement.passed.cost) ? movement.passed.cost : movement.passed.distance;
}

/** Judge a movement of a token, as the mover. */
function judgeExplorationMove(token: ExplorationToken, movement: ExplorationMovement, moverIsGM: boolean): ReturnType<typeof decideExplorationMove> {
    const state = explorationStateOf(token.parent);
    return decideExplorationMove({
        state,
        combatActive: state.active && combatOnScene(token.parent?.id ?? null),
        moverIsGM,
        playerOwned: token.actor?.hasPlayerOwner === true,
        teleport: endsInTeleport(movement),
        levelChange: isLevelChange(token, movement),
        allowance: allowanceOf(token, state, movement.passed.waypoints.at(-1)?.action),
        spent: spentInRound(spendOf(token, state.round), state.round),
        requested: movementMetres(movement),
    });
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/** Tokens with a metered move this client let through and has not yet recorded. */
const unrecorded = new Set<string>();

/**
 * preMoveToken: judge the move once, here, as the mover. A move past the allowance is
 * refused (returns false). A metered move that goes through is tallied at once, so a
 * second move made before it lands is judged against it, and marked for recording.
 */
export function onPreMoveToken(token: ExplorationToken, movement: ExplorationMovement): boolean {
    try {
        const decision = judgeExplorationMove(token, movement, game.user.isGM);
        if (decision.kind === 'exempt' || token.id === null) return true;
        const requested = movementMetres(movement);
        if (decision.kind === 'allow') {
            const round = explorationStateOf(token.parent).round;
            localSpend.set(token.id, spendAfterMove(spendOf(token, round), round, requested));
            unrecorded.add(token.id);
            return true;
        }
        ui.notifications.warn(
            t('WH40K.Exploration.Refused', { name: token.name, requested: displayMetres(requested), remaining: displayMetresLeft(decision.remaining) }),
        );
        return false;
    } catch (err) {
        console.error('WH40K | exploration rounds (preMoveToken): allowing on error', err);
        return true;
    }
}

/** moveToken: the mover records on the token what its metered move spent. */
export function onMoveToken(token: ExplorationToken, user: { readonly isSelf: boolean }): void {
    try {
        if (!user.isSelf || token.id === null || !unrecorded.has(token.id)) return;
        unrecorded.delete(token.id);
        const spend = localSpend.get(token.id);
        if (spend !== undefined) void token.setFlag(SYSTEM_ID, SPENT_FLAG, spend);
    } catch (err) {
        console.error('WH40K | exploration rounds (moveToken): ignoring', err);
    }
}

/* -------------------------------------------- */
/*  GM controls                                 */
/* -------------------------------------------- */

/** The scene this client views, as exploration rounds read and write it. */
export function viewedExplorationScene(): ExplorationScene | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: canvas.scene is Foundry's Scene; the toolbar reads and writes its exploration flag
    return ((globalThis as { canvas?: { scene?: object | null } }).canvas?.scene ?? null) as ExplorationScene | null;
}

/** One player character on the scene, as the GM's window lists it. */
interface ExplorationRow {
    readonly id: string | null;
    readonly name: string;
    readonly remaining: string;
    readonly allowance: string;
    readonly isSpent: boolean;
}

/** What the GM's exploration window shows of a scene. */
export interface ExplorationView {
    readonly sceneName: string;
    readonly active: boolean;
    readonly round: number;
    /** The speed limits to choose from, the one in force marked. */
    readonly speeds: ReadonlyArray<{ readonly value: ExplorationSpeed; readonly isActive: boolean }>;
    /** The round timers to choose from, in seconds (0 is off), the one in force marked. */
    readonly timers: ReadonlyArray<{ readonly value: ExplorationTimer; readonly isActive: boolean }>;
    /** A started combat governs movement on the scene. */
    readonly suspended: boolean;
    /** The player characters rounds meter, in name order; none while rounds are off. */
    readonly rows: readonly ExplorationRow[];
}

/**
 * Who a token stands for: its actor when that is one person (a player character,
 * linked or not, or any linked actor), else the token itself, as one unlinked NPC
 * can stand for many creatures.
 */
function characterKey(token: ExplorationToken): string | null {
    const isOnePerson = token.actorLink === true || isCharacterActorType(token.actor?.type ?? '');
    return isOnePerson ? token.actor?.id ?? token.id : token.id;
}

/**
 * The scene's round, and what each player character on it has left to move. A
 * character with several tokens on the scene (one per level, say) is listed once,
 * by the token that has moved most this round.
 */
export function explorationView(scene: ExplorationScene): ExplorationView {
    const state = explorationStateOf(scene);
    const listed = new Map<string | null, { readonly left: number; readonly row: ExplorationRow }>();
    for (const token of scene.tokens) {
        const allowance = allowanceOf(token, state);
        const remaining = explorationRemaining(state, allowance, spendOf(token, state.round));
        if (token.actor?.hasPlayerOwner !== true || remaining === null) continue;
        const key = characterKey(token);
        const other = listed.get(key);
        if (other !== undefined && other.left <= remaining) continue;
        listed.set(key, {
            left: remaining,
            row: { id: token.id, name: token.name, remaining: displayMetresLeft(remaining), allowance: displayMetresLeft(allowance), isSpent: remaining <= 0 },
        });
    }
    return {
        sceneName: scene.name,
        active: state.active,
        round: state.round,
        speeds: EXPLORATION_SPEEDS.map((value) => ({ value, isActive: value === state.speed })),
        timers: EXPLORATION_TIMERS.map((value) => ({ value, isActive: value === state.timer })),
        suspended: combatOnScene(scene.id),
        rows: [...listed.values()].map(({ row }) => row).sort((a, b) => a.name.localeCompare(b.name)),
    };
}

/** Switch the viewed scene's exploration rounds on or off. */
export async function setExplorationActive(scene: ExplorationScene, active: boolean): Promise<void> {
    const state = explorationStateOf(scene);
    const next = explorationToggled(state, active);
    if (next !== state) await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, next);
}

/** Set the scene's speed limit or round timer. What a token has already moved this round still counts. */
export async function setExplorationOptions(scene: ExplorationScene, options: Partial<Pick<ExplorationState, 'speed' | 'timer'>>): Promise<void> {
    const state = explorationStateOf(scene);
    const next = { ...state, ...options };
    if (next.speed !== state.speed || next.timer !== state.timer) await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, next);
}

/** Tick the scene's exploration round, refilling every allowance. */
export async function tickExplorationRound(scene: ExplorationScene): Promise<void> {
    const state = explorationStateOf(scene);
    if (state.active) await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, explorationTicked(state));
}

/* -------------------------------------------- */
/*  Token HUD                                   */
/* -------------------------------------------- */

/** The TokenHUD as the hook hands it. */
export interface ExplorationTokenHUDLike {
    readonly object?: { readonly document?: ExplorationToken } | null;
}

function hudRoot(html: HTMLElement | JQuery): HTMLElement | null {
    if (html instanceof HTMLElement) return html;
    const first = html[0];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.json types html[0] as possibly undefined, tsconfig.test.json (the ESLint parser project) does not
    return first ?? null;
}

/** Show the metres the token has left this exploration round above its HUD. */
export function onExplorationTokenHUD(app: ExplorationTokenHUDLike, html: HTMLElement | JQuery): void {
    const token = app.object?.document;
    const root = hudRoot(html);
    if (token === undefined || root === null) return;
    root.querySelector('[data-wh40k-hook="exploration-remaining"]')?.remove();
    const state = explorationStateOf(token.parent);
    if (token.actor?.hasPlayerOwner !== true || combatOnScene(token.parent?.id ?? null)) return;
    const allowance = allowanceOf(token, state);
    const remaining = explorationRemaining(state, allowance, spendOf(token, state.round));
    if (remaining === null) return;
    // The HUD sits outside any `.wh40k-rpg` root, so the wrapper carries the class the utilities are scoped to.
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg', 'tw-absolute', 'tw-left-1/2', 'tw--translate-x-1/2', 'tw--top-9', 'tw-pointer-events-none');
    wrapper.setAttribute('data-wh40k-hook', 'exploration-remaining');
    const label = t('WH40K.Exploration.Remaining', {
        round: String(state.round),
        remaining: displayMetresLeft(remaining),
        allowance: displayMetresLeft(allowance),
    });
    wrapper.innerHTML = `<span class="tw-inline-flex tw-items-center tw-gap-1 tw-whitespace-nowrap tw-rounded tw-border tw-border-solid tw-px-2 tw-py-1 tw-text-xs tw-font-bold ${
        remaining > 0 ? 'tw-border-white/20 tw-bg-black/70 tw-text-gray-200' : 'tw-border-red-500/70 tw-bg-red-950/80 tw-text-red-200'
    }"><i class="fa-solid fa-shoe-prints"></i></span>`;
    wrapper.querySelector('span')?.append(label);
    wrapper.title = label;
    root.append(wrapper);
}

/** Re-render the token HUD when it is showing the given token. */
function refreshHud(tokenId: string | null): void {
    // eslint-disable-next-line no-restricted-syntax -- boundary: canvas.tokens.hud is Foundry's TokenHUD; the refresh reads which token it shows
    const hud = (globalThis as { canvas?: { tokens?: { hud?: { rendered: boolean; object?: { id?: string } | null; render: () => void } } } }).canvas?.tokens
        ?.hud;
    if (hud?.rendered !== true) return;
    if (tokenId === null || hud.object?.id === tokenId) hud.render();
}

/** updateScene: tell every client of the new round, switch or speed limit, and forget a finished round's tallies. */
export function onExplorationSceneUpdate(scene: ExplorationScene, changed: { flags?: object }): void {
    const change = changed.flags === undefined ? undefined : systemFlag({ flags: changed.flags }, EXPLORATION_FLAG);
    if (change === undefined) return;
    const changes = (key: keyof ExplorationState): boolean => typeof change === 'object' && change !== null && key in change;
    // A new speed limit or timer alone starts no round, so what a token has moved still counts.
    const isNewRound = changes('active') || changes('round');
    if (isNewRound) {
        localSpend.clear();
        unrecorded.clear();
    }
    if (scene.id !== viewedExplorationScene()?.id) return;
    const state = explorationStateOf(scene);
    const speed = String(state.speed);
    const seconds = String(state.timer);
    if (!state.active) {
        if (changes('active')) ui.notifications.info(t('WH40K.Exploration.Ended'));
    } else if (changes('active') || (changes('round') && state.timer === 0)) {
        // Rounds a timer starts are not announced one by one.
        ui.notifications.info(t('WH40K.Exploration.RoundStarted', { round: String(state.round), speed }));
    } else {
        if (changes('speed')) ui.notifications.info(t('WH40K.Exploration.SpeedChanged', { speed }));
        if (changes('timer')) ui.notifications.info(state.timer > 0 ? t('WH40K.Exploration.TimerOn', { seconds }) : t('WH40K.Exploration.TimerOff'));
    }
    refreshHud(null);
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Register the exploration-round hooks. */
export function registerExplorationMovement(): void {
    hooksOn('preMoveToken', (token: ExplorationToken, movement: ExplorationMovement) => onPreMoveToken(token, movement));
    hooksOn('moveToken', (token: ExplorationToken, _movement: object, _operation: object, user: { isSelf: boolean }) => onMoveToken(token, user));
    hooksOn('renderTokenHUD', onExplorationTokenHUD);
    hooksOn('updateToken', (token: ExplorationToken, changed: { flags?: object; movementAction?: string | null }) => {
        const isSpend = changed.flags !== undefined && foundry.utils.hasProperty(changed.flags, `${SYSTEM_ID}.${SPENT_FLAG}`);
        if (isSpend || movementStyleChanged(changed)) refreshHud(token.id);
    });
    hooksOn('updateScene', onExplorationSceneUpdate);
}
