/**
 * @file Exploration rounds on the canvas: the scene's round, speed limit and timer as
 * the GM's window reads and sets them, the split of a move past a token's allowance, the spend recorded
 * after each metered move, and the "metres left" readout on the token HUD.
 *
 * The decisions are `rules/exploration-movement.ts`. A move past the allowance is stopped
 * BEFORE it happens, through Foundry V14's pre-move hook, never snapped back afterwards:
 * the part that fits is moved in its place, and the rest is queued on the token. The
 * client that queued it walks it on when the scene starts another round, for as long as the
 * token still stands where the queue left it. The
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
    type ExplorationQueue,
    type ExplorationSpeed,
    type ExplorationSpend,
    type ExplorationState,
    type ExplorationStep,
    type ExplorationTimer,
    explorationAllowance,
    explorationRemaining,
    explorationTicked,
    explorationToggled,
    METRE_TOLERANCE,
    parseExplorationQueue,
    parseExplorationSpend,
    parseExplorationState,
    type QueuedWaypoint,
    spendAfterMove,
    spentInRound,
    splitExplorationPath,
} from '../rules/exploration-movement.ts';
import { MOVE_MODE_FLAG, type MovementRates, parseMovementMode, turnMovementAllowance } from '../rules/movement-budget.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** The scene flag holding `{ active, round, speed, timer }`. */
export const EXPLORATION_FLAG = 'exploration';
/** The token flag holding `{ round, metres }`. */
export const SPENT_FLAG = 'explorationSpent';
/** The token flag holding the path queued for the next rounds, or null. */
export const QUEUE_FLAG = 'explorationQueue';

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
    readonly grid?: { readonly isGridless: boolean };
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
    setFlag: (scope: string, key: string, value: ExplorationSpend | ExplorationQueue | null) => Promise<object | undefined>;
    /** The stored position, which an animation in progress does not change. */
    readonly _source: MovePosition;
    /** Whether this client draws the token: Foundry only measures the cost of a move it draws. */
    readonly rendered: boolean;
    readonly object?: { readonly movementAnimationPromise?: Promise<void> | null } | null;
    move: (waypoints: QueuedWaypoint[], options: { id: string; autoRotate: boolean; showRuler: boolean }) => Promise<boolean>;
}

/** A waypoint of a measured movement; the spaces crossed between two clicked points are `intermediate`. */
interface MovementWaypoint extends ExplorationStep, QueuedWaypoint {
    readonly elevation: number;
    readonly intermediate: boolean;
}

/** The slice of Foundry's pending or completed movement the meter reads. */
export interface ExplorationMovement {
    readonly id: string;
    /** The movements this one carries on from, first to last. */
    readonly chain: readonly string[];
    readonly origin: MovePosition & { readonly elevation: number };
    readonly destination: MovePosition;
    readonly passed: { readonly distance: number; readonly cost: number; readonly waypoints: readonly MovementWaypoint[] };
    /** What Foundry itself still holds back, behind a checkpoint on the path. */
    readonly pending: { readonly waypoints: readonly MovementWaypoint[] };
    readonly autoRotate: boolean;
    readonly showRuler: boolean;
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

/** The path queued on a token; null when there is none. */
function queueOf(token: ExplorationToken): ExplorationQueue | null {
    return parseExplorationQueue(systemFlag(token, QUEUE_FLAG));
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

/** What stays queued once a part of a longer path has been moved, by the id of the movement that moves that part. */
const queuedAfter = new Map<string, ExplorationQueue>();
/** The movement this client is making for a token's queue, by token id: one at a time. */
const walking = new Map<string, string>();
/** Movements that walk a queue on by themselves: the player did not just ask for them, so nobody is told. */
const unprompted = new Set<string>();

/** The id of the movement a movement began as: past a checkpoint Foundry carries on under a new one. */
function movementRoot(movement: ExplorationMovement): string {
    return movement.chain[0] ?? movement.id;
}

function toWaypoint({ x, y, elevation, level, action, snapped, explicit, checkpoint }: MovementWaypoint): QueuedWaypoint {
    return { x, y, elevation, level, action, snapped, explicit, checkpoint };
}

/** Write a token's queue, or clear it. */
async function writeQueue(token: ExplorationToken, queue: ExplorationQueue | null): Promise<void> {
    if (queue !== null || queueOf(token) !== null) await token.setFlag(SYSTEM_ID, QUEUE_FLAG, queue);
}

/** Move a token along a path of its own accord, once the movement being judged now is done with. */
async function walk(
    token: ExplorationToken,
    tokenId: string,
    id: string,
    path: { readonly waypoints: readonly QueuedWaypoint[]; readonly autoRotate: boolean; readonly showRuler: boolean },
): Promise<void> {
    walking.set(tokenId, id);
    try {
        await new Promise((resolve) => {
            setTimeout(resolve);
        });
        await token.move([...path.waypoints], { id, autoRotate: path.autoRotate, showRuler: path.showRuler });
    } catch (err) {
        console.error('WH40K | exploration rounds (queued move): ignoring', err);
    } finally {
        queuedAfter.delete(id);
        unprompted.delete(id);
        if (walking.get(tokenId) === id) walking.delete(tokenId);
    }
}

/**
 * Split a move past the allowance: move the part that fits, and queue the rest for the
 * rounds that follow. A path whose next step costs more than a whole round allows can
 * never go on, so that one is refused.
 */
function splitMove(token: ExplorationToken, tokenId: string, movement: ExplorationMovement, left: number): void {
    const root = movementRoot(movement);
    const isUnprompted = unprompted.has(root);
    // A part measured anew can come out a hair longer than it did; what follows it is still queued behind it.
    const behind = queuedAfter.get(movement.id);
    const steps = movement.passed.waypoints;
    const allowance = allowanceOf(token, explorationStateOf(token.parent), steps.at(-1)?.action);
    const { now, later } = splitExplorationPath(movement.origin, steps, left, token.parent?.grid?.isGridless === true);
    const next = later[0]?.cost ?? 0;
    if (now.length === 0 && !(next <= allowance + METRE_TOLERANCE)) {
        void writeQueue(token, null);
        const requested = Number.isFinite(next) ? next : movementMetres(movement);
        ui.notifications.warn(
            t('WH40K.Exploration.Refused', { name: token.name, requested: displayMetres(requested), allowance: displayMetresLeft(allowance) }),
        );
        return;
    }
    const rest = [...later, ...movement.pending.waypoints];
    const from = now.at(-1) ?? movement.origin;
    const queue: ExplorationQueue = {
        user: game.user.id,
        from: { x: from.x, y: from.y, level: from.level ?? null },
        metres: rest.reduce((sum, step) => sum + (Number.isFinite(step.cost) ? step.cost : 0), behind?.metres ?? 0),
        waypoints: [...rest.filter((step) => !step.intermediate).map(toWaypoint), ...(behind?.waypoints ?? [])],
        autoRotate: movement.autoRotate,
        showRuler: movement.showRuler,
    };
    if (!isUnprompted && behind === undefined) {
        const moved = now.reduce((sum, step) => sum + step.cost, 0);
        ui.notifications.info(t('WH40K.Exploration.Queued', { name: token.name, moved: displayMetres(moved), queued: displayMetres(queue.metres) }));
    }
    if (now.length === 0) {
        // Walking on with nothing left this round changes nothing.
        if (!isUnprompted) void writeQueue(token, queue);
        return;
    }
    const id = foundry.utils.randomID();
    queuedAfter.set(id, queue);
    if (isUnprompted) unprompted.add(id);
    const waypoints = now.filter((step, index) => !step.intermediate || index === now.length - 1).map(toWaypoint);
    void walk(token, tokenId, id, { waypoints, autoRotate: movement.autoRotate, showRuler: movement.showRuler });
}

/** Walk a token's queued path on, as far as the round now allows, on the client that queued it. */
async function walkQueue(token: ExplorationToken): Promise<void> {
    const tokenId = token.id;
    if (tokenId === null || queueOf(token)?.user !== game.user.id || !token.rendered || walking.has(tokenId)) return;
    const id = foundry.utils.randomID();
    walking.set(tokenId, id);
    await token.object?.movementAnimationPromise;
    // The player may have moved the token, or dropped the queue, while its last step played out.
    const queue = queueOf(token);
    const { x, y, level } = token._source;
    const isHeld = game.paused || combatOnScene(token.parent?.id ?? null) || !explorationStateOf(token.parent).active;
    if (queue === null || isHeld || walking.get(tokenId) !== id) {
        if (walking.get(tokenId) === id) walking.delete(tokenId);
        return;
    }
    if (x !== queue.from.x || y !== queue.from.y || (level ?? null) !== queue.from.level) {
        walking.delete(tokenId);
        await writeQueue(token, null);
        return;
    }
    unprompted.add(id);
    await walk(token, tokenId, id, queue);
}

/** Walk on every queued path of the scene this client views that is this user's. */
export function walkQueues(): void {
    const scene = viewedExplorationScene();
    if (scene === null || !explorationStateOf(scene).active || game.paused || combatOnScene(scene.id)) return;
    for (const token of scene.tokens) {
        walkQueue(token).catch((err: Error) => {
            console.error('WH40K | exploration rounds (queued path): ignoring', err);
        });
    }
}

/**
 * preMoveToken: judge the move once, here, as the mover. A move past the allowance is
 * stopped (returns false) and split in its place. A metered move that goes through is tallied at once, so a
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
        splitMove(token, token.id, movement, decision.remaining);
        return false;
    } catch (err) {
        console.error('WH40K | exploration rounds (preMoveToken): allowing on error', err);
        return true;
    }
}

/**
 * moveToken: the mover records on the token what its metered move spent, and what is still
 * queued behind it. Any other move of the token drops its queue.
 */
export function onMoveToken(token: ExplorationToken, movement: ExplorationMovement, user: { readonly isSelf: boolean }): void {
    try {
        if (!user.isSelf || token.id === null) return;
        const root = movementRoot(movement);
        void writeQueue(token, queuedAfter.get(root) ?? null);
        queuedAfter.delete(root);
        if (walking.get(token.id) === root) walking.delete(token.id);
        if (!unrecorded.has(token.id)) return;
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
    /** Metres queued for the rounds that follow; null when none are. */
    readonly queued: string | null;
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
        const queue = queueOf(token);
        listed.set(key, {
            left: remaining,
            row: {
                id: token.id,
                name: token.name,
                remaining: displayMetresLeft(remaining),
                allowance: displayMetresLeft(allowance),
                isSpent: remaining <= 0,
                queued: queue === null ? null : displayMetres(queue.metres),
            },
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

/** Switch the viewed scene's exploration rounds on or off. Either way, what was queued before is dropped. */
export async function setExplorationActive(scene: ExplorationScene, active: boolean): Promise<void> {
    const state = explorationStateOf(scene);
    const next = explorationToggled(state, active);
    if (next === state) return;
    await Promise.all(Array.from(scene.tokens, async (token) => writeQueue(token, null)));
    await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, next);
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
    // The HUD sits outside any `.wh40k-rpg` root, and the utilities reach only what is INSIDE one: the
    // wrapper carries the class and no box of its own, the element in it is placed above the HUD's top bar.
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.style.display = 'contents';
    wrapper.setAttribute('data-wh40k-hook', 'exploration-remaining');
    const label = t('WH40K.Exploration.Remaining', {
        round: String(state.round),
        remaining: displayMetresLeft(remaining),
        allowance: displayMetresLeft(allowance),
    });
    wrapper.innerHTML = `<div class="tw-absolute tw-left-1/2 -tw-translate-x-1/2 tw-bottom-full tw-mb-14 tw-pointer-events-none"><span class="tw-inline-flex tw-items-center tw-gap-1 tw-whitespace-nowrap tw-rounded tw-border tw-border-solid tw-px-2 tw-py-1 tw-text-xs tw-font-bold ${
        remaining > 0 ? 'tw-border-white/20 tw-bg-black/70 tw-text-gray-200' : 'tw-border-red-500/70 tw-bg-red-950/80 tw-text-red-200'
    }"><i class="fa-solid fa-shoe-prints"></i></span></div>`;
    wrapper.querySelector('span')?.append(label);
    const queue = queueOf(token);
    if (queue !== null) wrapper.querySelector('span')?.append(queueReadout(token, queue));
    root.append(wrapper);
}

/** The metres queued for the rounds that follow, on a button that drops them. */
function queueReadout(token: ExplorationToken, queue: ExplorationQueue): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-exploration-queue', '');
    button.classList.add(
        ...'tw-pointer-events-auto tw-inline-flex tw-items-center tw-gap-1 tw-w-auto tw-h-auto tw-m-0 tw-px-1 tw-py-0 tw-text-xs tw-leading-tight tw-rounded tw-border tw-border-solid tw-border-white/40 tw-bg-black/60 tw-text-amber-200 tw-cursor-pointer hover:tw-bg-red-900'.split(
            ' ',
        ),
    );
    button.innerHTML = '<i class="fa-solid fa-xmark tw-m-0" aria-hidden="true"></i>';
    button.append(t('WH40K.Exploration.QueuedLeft', { queued: displayMetres(queue.metres) }));
    button.title = t('WH40K.Exploration.QueueCancel');
    button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void writeQueue(token, null);
    });
    return button;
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
    walkQueues();
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Register the exploration-round hooks. */
export function registerExplorationMovement(): void {
    hooksOn('preMoveToken', (token: ExplorationToken, movement: ExplorationMovement) => onPreMoveToken(token, movement));
    hooksOn('moveToken', (token: ExplorationToken, movement: ExplorationMovement, _operation: object, user: { isSelf: boolean }) =>
        onMoveToken(token, movement, user),
    );
    hooksOn('pauseGame', walkQueues);
    hooksOn('canvasReady', walkQueues);
    hooksOn('renderTokenHUD', onExplorationTokenHUD);
    hooksOn('updateToken', (token: ExplorationToken, changed: { flags?: object; movementAction?: string | null }) => {
        const { flags } = changed;
        const isTally = flags !== undefined && [SPENT_FLAG, QUEUE_FLAG].some((key) => foundry.utils.hasProperty(flags, `${SYSTEM_ID}.${key}`));
        if (isTally || movementStyleChanged(changed)) refreshHud(token.id);
    });
    hooksOn('updateScene', onExplorationSceneUpdate);
}
