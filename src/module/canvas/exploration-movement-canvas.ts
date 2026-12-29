/**
 * @file Exploration rounds on the canvas: the GM's toolbar switch and round tick,
 * the `preMoveToken` refusal of a move past a token's allowance, the spend recorded
 * after each metered move, and the "metres left" readout on the token HUD.
 *
 * The decisions are `rules/exploration-movement.ts`. A move is refused BEFORE it
 * happens, through Foundry V14's pre-move hook, never snapped back afterwards. The
 * moving client records the spend on the token (its owner may write it), and keeps a
 * local tally too, so a second move made before that write lands is still metered.
 */

import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import {
    decideExplorationMove,
    displayMetres,
    EXPLORATION_OFF,
    type ExplorationSpend,
    type ExplorationState,
    explorationRemaining,
    explorationTicked,
    explorationToggled,
    parseExplorationSpend,
    parseExplorationState,
    spendAfterMove,
    spentInRound,
} from '../rules/exploration-movement.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import { hooksOn } from '../utils/hooks-on.ts';

/** The scene flag holding `{ active, round }`. */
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
    readonly actor: { readonly hasPlayerOwner: boolean; readonly system: { readonly movement?: { readonly full?: number } } } | null;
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
function explorationStateOf(scene: FlaggedDoc | null | undefined): ExplorationState {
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

/** The token's Full Move in metres; 0 when unknown. */
function allowanceOf(token: ExplorationToken): number {
    const full = token.actor?.system.movement?.full;
    return typeof full === 'number' && Number.isFinite(full) ? full : 0;
}

/** Whether a started combat governs this scene (a combat with no scene governs every scene). */
function combatOnScene(sceneId: string | null): boolean {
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
        allowance: allowanceOf(token),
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
            t('WH40K.Exploration.Refused', { name: token.name, requested: displayMetres(requested), remaining: displayMetres(decision.remaining) }),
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
    /** A started combat governs movement on the scene. */
    readonly suspended: boolean;
    /** The player characters rounds meter, in name order; none while rounds are off. */
    readonly rows: readonly ExplorationRow[];
}

/** The scene's round, and what each player character on it has left to move. */
export function explorationView(scene: ExplorationScene): ExplorationView {
    const state = explorationStateOf(scene);
    const rows = [...scene.tokens].flatMap((token): ExplorationRow[] => {
        const allowance = allowanceOf(token);
        const remaining = explorationRemaining(state, allowance, spendOf(token, state.round));
        if (token.actor?.hasPlayerOwner !== true || remaining === null) return [];
        return [{ id: token.id, name: token.name, remaining: displayMetres(remaining), allowance: displayMetres(allowance), isSpent: remaining <= 0 }];
    });
    return {
        sceneName: scene.name,
        active: state.active,
        round: state.round,
        suspended: combatOnScene(scene.id),
        rows: rows.sort((a, b) => a.name.localeCompare(b.name)),
    };
}

/** Switch the viewed scene's exploration rounds on or off. */
export async function setExplorationActive(scene: ExplorationScene, active: boolean): Promise<void> {
    const state = explorationStateOf(scene);
    const next = explorationToggled(state, active);
    if (next !== state) await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, next);
}

/** Tick the scene's exploration round, refilling every allowance. */
export async function tickExplorationRound(scene: ExplorationScene): Promise<void> {
    const state = explorationStateOf(scene);
    if (state.active) await scene.setFlag(SYSTEM_ID, EXPLORATION_FLAG, explorationTicked(state));
}

/** The toolbar tools: the switch, and the tick while the viewed scene has rounds on. */
function addExplorationTools(controls: Record<string, foundry.applications.ui.SceneControls.Control>): void {
    if (!game.user.isGM || !('wh40k' in controls)) return;
    const group = controls['wh40k'];
    const state = explorationStateOf(viewedExplorationScene());
    group.tools['explorationRounds'] = {
        name: 'explorationRounds',
        title: 'WH40K.Exploration.Toggle',
        icon: 'fa-solid fa-shoe-prints',
        visible: true,
        toggle: true,
        active: state.active,
        onChange: (_event: Event, active: boolean) => {
            const scene = viewedExplorationScene();
            if (scene !== null) void setExplorationActive(scene, active);
        },
        order: Object.keys(group.tools).length,
    };
    group.tools['explorationTick'] = {
        name: 'explorationTick',
        title: 'WH40K.Exploration.Tick',
        icon: 'fa-solid fa-forward-step',
        visible: state.active,
        button: true,
        onChange: () => {
            const scene = viewedExplorationScene();
            if (scene !== null) void tickExplorationRound(scene);
        },
        order: Object.keys(group.tools).length,
    };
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
    const allowance = allowanceOf(token);
    const remaining = explorationRemaining(state, allowance, spendOf(token, state.round));
    if (remaining === null) return;
    // The HUD sits outside any `.wh40k-rpg` root, so the wrapper carries the class the utilities are scoped to.
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg', 'tw-absolute', 'tw-left-1/2', 'tw--translate-x-1/2', 'tw--top-9', 'tw-pointer-events-none');
    wrapper.setAttribute('data-wh40k-hook', 'exploration-remaining');
    const label = t('WH40K.Exploration.Remaining', { round: String(state.round), remaining: displayMetres(remaining), allowance: displayMetres(allowance) });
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

/** Render options that re-prepare the scene controls, so the exploration tools follow the scene's state. */
const RESET_CONTROLS = { reset: true };

/** The scene controls, as the exploration tools re-render them. */
interface ResettableControls {
    render: (options: typeof RESET_CONTROLS) => Promise<object>;
}

/** Re-prepare the scene controls so the exploration tools follow the scene's state. */
function resetControls(): void {
    const controls: ResettableControls = ui.controls;
    void controls.render(RESET_CONTROLS);
}

/* -------------------------------------------- */
/*  Registration                                */
/* -------------------------------------------- */

/** Register the exploration-round hooks and toolbar tools. */
export function registerExplorationMovement(): void {
    hooksOn('preMoveToken', (token: ExplorationToken, movement: ExplorationMovement) => onPreMoveToken(token, movement));
    hooksOn('moveToken', (token: ExplorationToken, _movement: object, _operation: object, user: { isSelf: boolean }) => onMoveToken(token, user));
    hooksOn('getSceneControlButtons', addExplorationTools);
    hooksOn('renderTokenHUD', onExplorationTokenHUD);
    hooksOn('updateToken', (token: ExplorationToken, changed: { flags?: object }) => {
        if (changed.flags !== undefined && foundry.utils.hasProperty(changed.flags, `${SYSTEM_ID}.${SPENT_FLAG}`)) refreshHud(token.id);
    });
    hooksOn('updateScene', (scene: ExplorationScene, changed: { flags?: object }) => {
        if (changed.flags === undefined || !foundry.utils.hasProperty(changed.flags, `${SYSTEM_ID}.${EXPLORATION_FLAG}`)) return;
        localSpend.clear();
        unrecorded.clear();
        if (scene.id === viewedExplorationScene()?.id) {
            const state = explorationStateOf(scene);
            ui.notifications.info(state.active ? t('WH40K.Exploration.RoundStarted', { round: String(state.round) }) : t('WH40K.Exploration.Ended'));
            resetControls();
            refreshHud(null);
        }
    });
    hooksOn('canvasReady', () => {
        resetControls();
    });
}
