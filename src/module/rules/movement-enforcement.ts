/**
 * Combat movement enforcement hooks (#235).
 *
 * Turn-gates and rate-limits token movement during an active encounter when the
 * Movement Automation setting is `full`: only the active combatant may move, and
 * only up to the metres they have left this turn (a full move, raised by a spent
 * Charge/Run action). The decision is the pure {@link decideTokenMove}; the hooks
 * read Foundry state, measure the move, and block over-budget / off-turn moves.
 *
 * Deliberately conservative: GM moves are never blocked, and any error or missing
 * data resolves to "allow", so a measurement quirk can never freeze the canvas.
 */

import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { actionBudgetForActor, refundActionsForActor, spendActionForActor } from './action-economy.ts';
import { onTurnStart, type TurnCombatant } from './combat-turn-hooks.ts';
import { actionCostOf, DECLARED_MOVE_FLAG, type DeclaredMove, type MoveChoice, movePrompt, type MoveRates } from './move-declaration.ts';
import { evaluateCombatMovement, MOVE_MODE_FLAG, type MovementEvaluation } from './movement-budget.ts';
import type { FlagValue } from './scene-mechanisms.ts';
import { movedMetres, parseDeclaredMove, parseTurnMoves, tookMoveAction, type TurnMove, undoMoves } from './turn-moves.ts';

const MOVED_FLAG = 'movedThisTurnMetres';
/** Set when the combatant Runs; cleared at the start of its next turn (#805). */
const RAN_FLAG = 'ranSinceLastTurn';
/** The update option that marks a move whose action has been declared, so the hook lets it through. */
const DECLARED_MOVE_OPTION = 'wh40kMoveDeclared';
/** The update option carrying what was declared before this move, so undoing it can give the action back (#768). */
const DECLARED_BEFORE_OPTION = 'wh40kDeclaredBefore';
/** The update option of a GM's free move: it spends nothing and counts toward no declaration. */
const FREE_MOVE_OPTION = 'wh40kFreeMove';
/** This turn's moves (turn-moves.ts). */
const TURN_MOVES_FLAG = 'movesThisTurn';

export interface TokenMoveDecisionInput {
    automation: 'full' | 'display' | 'none';
    hasActiveCombat: boolean;
    isActorsTurn: boolean;
    movedThisTurnMetres: number;
    requestedMetres: number;
    allowanceMetres: number;
}

/** Pure decision: enforce only under `full` automation in an active combat. */
export function decideTokenMove(input: TokenMoveDecisionInput): MovementEvaluation {
    return evaluateCombatMovement({
        enforced: input.automation === 'full' && input.hasActiveCombat,
        isActorsTurn: input.isActorsTurn,
        movedThisTurnMetres: input.movedThisTurnMetres,
        requestedMetres: input.requestedMetres,
        allowanceMetres: input.allowanceMetres,
    });
}

/** A stretch of a token's move as V14 measures it: by the scene's own grid rule, as its ruler shows it. */
interface MeasuredPath {
    readonly distance: number;
    readonly cost: number;
    readonly waypoints?: ReadonlyArray<{ readonly intermediate?: boolean }>;
}
/** The move about to be made, as V14 keeps it on the update's options. */
interface PlannedMove {
    readonly method?: string;
    readonly passed: MeasuredPath;
    readonly pending?: MeasuredPath;
    readonly terrainOptions?: object;
    readonly constrainOptions?: object;
    readonly measureOptions?: object;
}
type LooseToken = {
    id?: string | null;
    x?: number;
    y?: number;
    /** The move just made, as V14 records it: where it started, what it measured, and whether it was an undo. */
    movement?: { origin?: { x: number; y: number }; method?: string; passed?: MeasuredPath };
    actor?: { id?: string | null; system?: { movement?: { half?: number; full?: number; charge?: number; run?: number } } } | null;
};
/** A token document as the declared move repeats it. */
interface MovableToken {
    readonly update: (data: object, options?: object) => Promise<object | undefined>;
    readonly setFlag: (scope: string, key: string, value: string) => Promise<object | undefined>;
}
/** The options of a token update, Foundry's and this module's, read by name. */
type MoveOptions = { readonly [option: string]: FlagValue };
// Kept minimal so Foundry's Combat/Combatant are structurally assignable to it
// (its getFlag/setFlag carry a narrow scope type that a `string` param rejects).
type LooseCombatant = { tokenId?: string | null };
type LooseCombat = { started?: boolean; combatant?: LooseCombatant | null | undefined };
// Flag accessor read off the combatant via cast — getFlag/setFlag are typed too
// narrowly on Combatant to put in the contravariant handler param above.
type FlagAccessor = {
    getFlag?: (scope: string, key: string) => FlagValue;
    setFlag?: (scope: string, key: string, value: number | string | boolean | readonly TurnMove[]) => Promise<void>;
};

/** The hook's token document, as the writes a declared move makes. */
function movable(token: object): MovableToken {
    return token as MovableToken;
}

/** The per-turn moved-metres flag on a combatant (0 when unset / unreadable). */
function readMovedMetres(combatant: LooseCombatant | null | undefined): number {
    const value = Number((combatant as FlagAccessor | null | undefined)?.getFlag?.(SYSTEM_ID, MOVED_FLAG) ?? 0);
    return Number.isFinite(value) ? value : 0;
}

/** Persist the per-turn moved-metres flag (no-op when setFlag is unavailable). */
function writeMovedMetres(combatant: LooseCombatant | TurnCombatant | null | undefined, metres: number): void {
    // Call ON the combatant so `this` binds — a detached `setFlag(...)` runs with
    // this=undefined and throws inside Foundry ("reading 'constructor' of undefined").
    const target = combatant as FlagAccessor | null | undefined;
    if (typeof target?.setFlag === 'function') void target.setFlag(SYSTEM_ID, MOVED_FLAG, metres);
}

/** The move the combatant declared this turn; 'none' when unset. */
function readDeclared(combatant: LooseCombatant | null | undefined): DeclaredMove {
    return parseDeclaredMove((combatant as FlagAccessor | null | undefined)?.getFlag?.(SYSTEM_ID, DECLARED_MOVE_FLAG));
}

/** The moves the combatant made this turn. */
function readTurnMoves(combatant: LooseCombatant | null | undefined): TurnMove[] {
    return parseTurnMoves((combatant as FlagAccessor | null | undefined)?.getFlag?.(SYSTEM_ID, TURN_MOVES_FLAG));
}

/** Persist the moves the combatant made this turn. */
async function writeTurnMoves(combatant: LooseCombatant | TurnCombatant | null | undefined, moves: readonly TurnMove[]): Promise<void> {
    await (combatant as FlagAccessor | null | undefined)?.setFlag?.(SYSTEM_ID, TURN_MOVES_FLAG, moves);
}

/** Record the combatant's declared move for this turn. */
export async function writeDeclared(combatant: LooseCombatant | TurnCombatant | null | undefined, declared: DeclaredMove): Promise<void> {
    const target = combatant as FlagAccessor | null | undefined;
    if (typeof target?.setFlag === 'function') await target.setFlag(SYSTEM_ID, DECLARED_MOVE_FLAG, declared);
}

/** The token's actor's movement rates, in metres. */
function moveRates(token: LooseToken): MoveRates {
    const movement = token.actor?.system?.movement;
    return { half: movement?.half ?? 0, full: movement?.full ?? 0, run: movement?.run ?? 0 };
}

/** What the move prompt asks: which action it is, the second Half Move, or (a GM only) whether to go past a refusal. */
type MoveQuestion =
    | { readonly kind: 'declare'; readonly choices: readonly MoveChoice[] }
    | { readonly kind: 'secondHalf' }
    | { readonly kind: 'override'; readonly reason: string };

/** Ask, spend the action, record the declaration, then repeat the held move. */
async function declareAndMove(
    tokenDoc: LooseToken,
    combatant: LooseCombatant | null | undefined,
    prompt: MoveQuestion,
    rates: MoveRates,
    requested: number,
    changes: { x?: number | null | undefined; y?: number | null | undefined },
    planned: PlannedMove | null,
): Promise<void> {
    const choice = await askMoveAction(prompt, rates, requested);
    if (choice === null) return;
    const before = readDeclared(combatant);
    if (choice !== 'free') {
        const actorId = tokenDoc.actor?.id ?? null;
        if (actorId !== null) spendActionForActor(actorId, actionCostOf(choice), tokenDoc.id ?? null);
        await writeDeclared(combatant, choice === 'secondHalf' ? 'twoHalves' : choice);
        if (choice !== 'secondHalf') await movable(tokenDoc).setFlag(SYSTEM_ID, MOVE_MODE_FLAG, choice);
        // Run: until its next turn, ranged attacks against it take −20 and melee +20.
        if (choice === 'run') await (combatant as FlagAccessor | null | undefined)?.setFlag?.(SYSTEM_ID, RAN_FLAG, true);
    }
    await movable(tokenDoc).update(
        { x: changes.x ?? tokenDoc.x, y: changes.y ?? tokenDoc.y },
        { [DECLARED_MOVE_OPTION]: true, [DECLARED_BEFORE_OPTION]: before, [FREE_MOVE_OPTION]: choice === 'free', ...repeatPath(tokenDoc, planned) },
    );
}

/** The move V14 is about to make with this update, or null when it carries none. */
function plannedMove(token: LooseToken, options: MoveOptions): PlannedMove | null {
    const moves = options['_movement'] as Readonly<Record<string, PlannedMove | undefined>> | undefined;
    return moves?.[token.id ?? ''] ?? null;
}

/** The update option that repeats a held move along the path it was dragged, not in a straight line to its end. */
function repeatPath(token: LooseToken, planned: PlannedMove | null): object {
    if (planned === null || typeof token.id !== 'string' || (planned.method !== 'dragging' && planned.method !== 'keyboard')) return {};
    const waypoints = [...(planned.passed.waypoints ?? []), ...(planned.pending?.waypoints ?? [])].filter((waypoint) => waypoint.intermediate !== true);
    if (waypoints.length === 0) return {};
    const { method, terrainOptions, constrainOptions, measureOptions } = planned;
    return { movement: { [token.id]: { waypoints: foundry.utils.deepClone(waypoints), method, terrainOptions, constrainOptions, measureOptions } } };
}

/** Metres of a measured stretch: its cost (terrain counts), or its distance when the cost is not finite. */
function pathMetres(path: MeasuredPath): number {
    return Number.isFinite(path.cost) ? path.cost : path.distance;
}

/** Metres a token move covers in a straight line, for a move V14 did not measure itself. */
function measureMoveMetres(token: { x?: number; y?: number }, changes: { x?: number | null | undefined; y?: number | null | undefined }): number {
    const grid = (globalThis as { canvas?: { grid?: { size?: number; distance?: number } } }).canvas?.grid;
    const size = typeof grid?.size === 'number' && grid.size > 0 ? grid.size : 0;
    const distancePerCell = typeof grid?.distance === 'number' ? grid.distance : 0;
    if (size === 0 || distancePerCell === 0) return 0; // unknown grid → 0 → budget not enforced
    const oldX = token.x ?? 0;
    const oldY = token.y ?? 0;
    const newX = changes.x ?? oldX;
    const newY = changes.y ?? oldY;
    const cells = Math.hypot((newX - oldX) / size, (newY - oldY) / size);
    return cells * distancePerCell;
}

/**
 * preUpdateToken: block an off-turn or over-budget move, and hold a move that needs
 * its action declared (#805) while the player picks it; return true to allow.
 */
function onPreUpdateToken(tokenDoc: LooseToken, changes: { x?: number | null | undefined; y?: number | null | undefined }, options: MoveOptions = {}): boolean {
    try {
        if (!('x' in changes) && !('y' in changes)) return true;
        if (options[DECLARED_MOVE_OPTION] === true) return true;
        // A teleport places the token (a GM correction, a resize's snap); it is not a move action.
        if (options['teleport'] === true) return true;
        // An undo takes a move back (#768); it needs no action and is never over budget.
        if (options['isUndo'] === true) return true;
        if (WH40KSettings.getMovementAutomation() !== 'full') return true;
        const combat = game.combat as LooseCombat | null;
        if (combat?.started !== true) return true;
        const isActorsTurn = combat.combatant?.tokenId === tokenDoc.id;
        // GMs move freely (narrative / corrections), except the active combatant on its turn.
        if (game.user.isGM && !isActorsTurn) return true;

        const combatant = combat.combatant;
        const declared = isActorsTurn ? readDeclared(combatant) : 'none';
        const moved = movedMetres(readTurnMoves(combatant));
        // V14's own measure, so a move costs what the ruler shows: a diagonal by the scene's grid rule, a bent path by its length.
        const planned = plannedMove(tokenDoc, options);
        const requested =
            planned === null
                ? measureMoveMetres(tokenDoc, changes)
                : pathMetres(planned.passed) + (planned.pending === undefined ? 0 : pathMetres(planned.pending));
        const rates = moveRates(tokenDoc);
        // The turn gate only: the budget itself is the declaration's (an allowance of 0,
        // nothing declared yet, reads as "unknown" to the budget check and would pass).
        const decision = decideTokenMove({
            automation: 'full',
            hasActiveCombat: true,
            isActorsTurn,
            movedThisTurnMetres: 0,
            requestedMetres: 0,
            allowanceMetres: Number.POSITIVE_INFINITY,
        });
        if (!decision.allowed && decision.reason === 'not-your-turn') {
            ui.notifications.warn(t('WH40K.Combat.NotYourTurnMove'));
            return false;
        }
        const actorId = tokenDoc.actor?.id ?? null;
        const pointsLeft = actorId === null ? null : actionBudgetForActor(actorId, tokenDoc.id ?? null)?.halfRemaining ?? null;
        const prompt = movePrompt(declared, moved, requested, rates, pointsLeft);
        if (prompt.kind === 'allow') return true;
        if (prompt.kind === 'refuse' || prompt.kind === 'noActions') {
            const reason =
                prompt.kind === 'noActions'
                    ? t('WH40K.Combat.NoActionsForMove')
                    : t('WH40K.Combat.OverMovementBudget', { remaining: distanceLeft(prompt.remaining) });
            // The GM may still move the token freely.
            if (game.user.isGM) void declareAndMove(tokenDoc, combatant, { kind: 'override', reason }, rates, requested, changes, planned);
            else ui.notifications.warn(reason);
            return false;
        }
        void declareAndMove(tokenDoc, combatant, prompt, rates, requested, changes, planned);
        return false;
    } catch (err) {
        console.error('WH40K | movement enforcement (preUpdateToken) — allowing on error', err);
        return true;
    }
}

/**
 * updateToken: accumulate the moved distance onto the active combatant for the
 * turn. Recorded under every automation level, not only `full`: it is also how a
 * vehicle is known to be moving when it is attacked (#678). Only the client that made
 * the move records it, since the hook fires on every client.
 */
function onUpdateToken(
    tokenDoc: LooseToken,
    changes: { x?: number | null | undefined; y?: number | null | undefined },
    options: MoveOptions,
    userId: string,
): void {
    try {
        if (!('x' in changes) && !('y' in changes)) return;
        if (userId !== game.user.id) return;
        const combat = game.combat as LooseCombat | null;
        const combatant = combat?.combatant;
        if (combat?.started !== true || combatant == null || combatant.tokenId !== tokenDoc.id) return;
        // The document already stands at the new position; the move it records says where it came from.
        const from = tokenDoc.movement?.origin;
        if (from === undefined) return;
        const to = { x: changes.x ?? tokenDoc.x ?? from.x, y: changes.y ?? tokenDoc.y ?? from.y };
        if (tokenDoc.movement?.method === 'undo') {
            void undoTurnMoves(tokenDoc, combatant, to);
            return;
        }
        // Checked after the undo, which Foundry also marks as a teleport.
        if (options['teleport'] === true) return;
        const passed = tokenDoc.movement?.passed;
        const metres = passed === undefined ? measureMoveMetres(from, to) : pathMetres(passed);
        writeMovedMetres(combatant, readMovedMetres(combatant) + metres);
        if (options[FREE_MOVE_OPTION] === true) return;
        const declaredBefore = options[DECLARED_BEFORE_OPTION];
        const before = typeof declaredBefore === 'string' ? parseDeclaredMove(declaredBefore) : readDeclared(combatant);
        void writeTurnMoves(combatant, [...readTurnMoves(combatant), { x: from.x, y: from.y, metres, before }]);
    } catch (err) {
        console.error('WH40K | movement enforcement (updateToken) — ignoring', err);
    }
}

/** Undo: drop the moves taken back, restore what was declared before them, and give back their actions (#768). */
async function undoTurnMoves(tokenDoc: LooseToken, combatant: LooseCombatant, to: { x: number; y: number }): Promise<void> {
    const declared = readDeclared(combatant);
    const undone = undoMoves(readTurnMoves(combatant), declared, to);
    if (undone === null) return;
    const actorId = tokenDoc.actor?.id ?? null;
    if (actorId !== null && undone.refund.length > 0) refundActionsForActor(actorId, undone.refund, tokenDoc.id ?? null);
    writeMovedMetres(combatant, movedMetres(undone.moves));
    await writeTurnMoves(combatant, undone.moves);
    if (undone.declared === declared) return;
    await writeDeclared(combatant, undone.declared);
    if (declared === 'run') await (combatant as FlagAccessor).setFlag?.(SYSTEM_ID, RAN_FLAG, false);
}

/** Reset the starting combatant's moved distance, declared move and Run at the turn-start boundary. */
function resetMovementOnTurnStart(combatant: TurnCombatant | null): void {
    try {
        if (combatant === null) return;
        writeMovedMetres(combatant, 0);
        void writeTurnMoves(combatant, []);
        void writeDeclared(combatant, 'none');
        const target = combatant as FlagAccessor;
        if (target.getFlag?.(SYSTEM_ID, RAN_FLAG) === true) void target.setFlag?.(SYSTEM_ID, RAN_FLAG, false);
    } catch (err) {
        console.error('WH40K | movement enforcement (turn reset) — ignoring', err);
    }
}

/** What a combatant has declared and moved this turn. */
export function turnMovement(combatant: object | null | undefined): { declared: DeclaredMove; moved: number } {
    return { declared: readDeclared(combatant), moved: movedMetres(readTurnMoves(combatant)) };
}

/** The metres left as the player is told them: rounded down to a tenth, so it never promises more than there is. */
export function distanceLeft(metres: number): number {
    return Math.floor(metres * 10 + 1e-6) / 10;
}

/** Whether a token's combatant in the viewed combat Ran since its last turn (#805). */
export function ranSinceLastTurn(tokenId: string): boolean {
    const combatants = (game.combat as { combatants?: Iterable<LooseCombatant & FlagAccessor> } | null)?.combatants ?? [];
    for (const combatant of combatants) if (combatant.tokenId === tokenId) return combatant.getFlag?.(SYSTEM_ID, RAN_FLAG) === true;
    return false;
}

/** Whether the token's combatant has taken the Move action this turn (#768): what Move and Shoot waits for. */
export function movedThisTurn(tokenId: string): boolean {
    const combatant = (game.combat as LooseCombat | null)?.combatant;
    if (combatant?.tokenId !== tokenId) return false;
    return tookMoveAction(readDeclared(combatant), readTurnMoves(combatant), WH40KSettings.getMovementAutomation() === 'full');
}

/** Repeat a move whose action is already declared (a Charge's approach), past the declaration prompt. */
export async function moveDeclared(token: object, to: { x: number; y: number }): Promise<void> {
    await movable(token).update({ x: to.x, y: to.y }, { [DECLARED_MOVE_OPTION]: true });
}

/** Ask which move action this is (#805); null when the player cancels. A GM may also move freely. */
async function askMoveAction(prompt: MoveQuestion, rates: MoveRates, requested: number): Promise<MoveChoice | 'secondHalf' | 'free' | null> {
    const distances: Record<MoveChoice | 'secondHalf', number> = { half: rates.half, full: rates.full, run: rates.run, secondHalf: rates.half * 2 };
    const options: Array<MoveChoice | 'secondHalf'> = [];
    if (prompt.kind === 'declare') options.push(...prompt.choices);
    if (prompt.kind === 'secondHalf') options.push('secondHalf');
    const buttons: Array<{ action: string; label: string; default: boolean }> = options.map((choice, index) => ({
        action: choice,
        label: t(`WH40K.Combat.MoveDeclare.Choice.${choice}`, { metres: String(distances[choice]) }),
        default: index === 0,
    }));
    if (game.user.isGM) buttons.push({ action: 'free', label: t('WH40K.Combat.MoveDeclare.Free'), default: false });
    const distance = { metres: String(Math.round(requested * 10) / 10), half: String(rates.half) };
    const body =
        prompt.kind === 'override'
            ? prompt.reason
            : t(prompt.kind === 'declare' ? 'WH40K.Combat.MoveDeclare.Body' : 'WH40K.Combat.MoveDeclare.SecondHalfBody', distance);
    const runNote = options.includes('run') ? `<p>${t('WH40K.Combat.MoveDeclare.RunNote')}</p>` : '';
    const content = `<p>${body}</p>${runNote}`;
    const result = await foundry.applications.api.DialogV2.wait({
        window: { title: t('WH40K.Combat.MoveDeclare.Title') },
        content,
        buttons,
        rejectClose: false,
    });
    return typeof result === 'string' && (result === 'free' || result === 'secondHalf' || result === 'half' || result === 'full' || result === 'run')
        ? result
        : null;
}

/** Register the combat movement-enforcement hooks. Idempotent enough for boot. */
export function registerMovementEnforcement(): void {
    Hooks.on('preUpdateToken', (doc, changes, options) => onPreUpdateToken(doc as LooseToken, changes as { x?: number; y?: number }, options as MoveOptions));
    Hooks.on('updateToken', (doc, changes, options, userId) => {
        onUpdateToken(doc, changes, options, userId);
    });
    // Per-turn budget resets via the shared turn-start hook (#413), the single
    // place the combatant turn boundary is derived.
    onTurnStart(resetMovementOnTurnStart);
}
