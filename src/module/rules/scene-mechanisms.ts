/**
 * @file Scene mechanisms: doors that take a test to open, and cogitators whose menus
 * act on the scene. The pure half: reading the flags a map author writes, and deciding
 * what a pass or a menu command changes. The canvas half (`canvas/scene-mechanisms-canvas.ts`)
 * reads the scene and writes the changes through the GM.
 *
 * Every object a mechanism acts on is named by its `flags.wh40k-rpg.tag`, a string the
 * author gives it, so a cogitator entry can name a door, a light or a region that it
 * cannot otherwise identify. One tag may name several objects.
 *
 * A door Wall carries `flags.wh40k-rpg.door`:
 *   { condition, lock, methods: [{ test, key, modifier, result }] }
 * and is LOCKED in Foundry. A player who clicks it is offered its methods; a pass
 * unlocks the door (it then opens normally) or forces it open.
 *
 * A cogitator Tile carries `flags.wh40k-rpg.cogitator`:
 *   { title, reach, lock?, methods?, menu: [entry, …] }
 * where an entry is `{ label, action: door | light | region, target, state }`,
 * `{ label, action: records, records: [uuid, …] }` or `{ label, action: menu, menu: [entry, …] }`.
 *
 * Nothing here reads `CONST` or a document: door states are symbolic and the canvas
 * maps them, so this module is unit-testable without Foundry.
 */

/** What holds a door shut. A sealed door offers no test: only a cogitator or the GM opens it. */
export const MECHANISM_LOCKS = ['locked', 'jammed', 'sealed'] as const;
export type MechanismLock = (typeof MECHANISM_LOCKS)[number];

/** A door's state of repair, shown to the player who tries it. */
export const DOOR_CONDITIONS = ['intact', 'worn', 'damaged', 'ruined'] as const;
export type DoorCondition = (typeof DOOR_CONDITIONS)[number];

/** What a passed test does: unlock (the door then opens normally) or force it open. */
export const MECHANISM_RESULTS = ['unlock', 'open'] as const;
export type MechanismResult = (typeof MECHANISM_RESULTS)[number];

/** Whether a method tests a skill or a characteristic. */
export const MECHANISM_TESTS = ['skill', 'characteristic'] as const;
export type MechanismTest = (typeof MECHANISM_TESTS)[number];

/** The largest difficulty modifier either way (the difficulty table runs +60 to -60). */
export const MECHANISM_MODIFIER_LIMIT = 60;

/** One way to beat a lock: a test of a skill or characteristic at a modifier. */
export interface MechanismMethod {
    readonly test: MechanismTest;
    /** An actor skill key (`techUse`) or characteristic key (`strength`). */
    readonly key: string;
    readonly modifier: number;
    readonly result: MechanismResult;
}

/** A door's mechanism, as its flag declares it. */
export interface DoorMechanism {
    readonly condition: DoorCondition;
    readonly lock: MechanismLock;
    readonly methods: readonly MechanismMethod[];
}

/** A door state, symbolic. */
export const DOOR_STATES = ['open', 'closed', 'locked'] as const;
export type DoorState = (typeof DOOR_STATES)[number];

/** The states a light or region entry may set. */
export const SWITCH_STATES = ['on', 'off', 'toggle'] as const;
export type SwitchState = (typeof SWITCH_STATES)[number];

/** A cogitator menu entry that acts on tagged scene objects. */
export type CogitatorSceneEntry =
    | { readonly label: string; readonly action: 'door'; readonly target: string; readonly state: DoorState }
    | { readonly label: string; readonly action: 'light'; readonly target: string; readonly state: SwitchState }
    | { readonly label: string; readonly action: 'region'; readonly target: string; readonly state: SwitchState };

/** Any cogitator menu entry. */
export type CogitatorEntry =
    | CogitatorSceneEntry
    | { readonly label: string; readonly action: 'records'; readonly records: readonly string[] }
    | { readonly label: string; readonly action: 'menu'; readonly menu: readonly CogitatorEntry[] };

/** A cogitator's mechanism, as its flag declares it. */
export interface CogitatorMechanism {
    readonly title: string;
    /** Grid squares between a token and the terminal within which the token can use it. */
    readonly reach: number;
    /** What seals the terminal until a test is passed, or null for an open terminal. */
    readonly lock: MechanismLock | null;
    readonly methods: readonly MechanismMethod[];
    readonly menu: readonly CogitatorEntry[];
}

/** The reach a cogitator flag without one gets: the next square. */
export const DEFAULT_COGITATOR_REACH = 1;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | null {
    return typeof value === 'string' && (values as readonly string[]).includes(value) ? (value as T) : null;
}

function nonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** A method from its flag, or null when it names no test, key or result. The modifier is clamped. */
export function parseMechanismMethod(raw: unknown): MechanismMethod | null {
    if (!isRecord(raw)) return null;
    const test = oneOf(MECHANISM_TESTS, raw['test']);
    const key = nonEmptyString(raw['key']);
    const result = oneOf(MECHANISM_RESULTS, raw['result']);
    if (test === null || key === null || result === null) return null;
    const rawModifier = Number(raw['modifier'] ?? 0);
    const modifier = Number.isFinite(rawModifier) ? Math.max(-MECHANISM_MODIFIER_LIMIT, Math.min(MECHANISM_MODIFIER_LIMIT, Math.round(rawModifier))) : 0;
    return { test, key, modifier, result };
}

function parseMethods(raw: unknown): MechanismMethod[] {
    if (!Array.isArray(raw)) return [];
    return raw.map(parseMechanismMethod).filter((method): method is MechanismMethod => method !== null);
}

/** A door's mechanism from its flag, or null when the flag is absent or names no lock. */
export function parseDoorMechanism(raw: unknown): DoorMechanism | null {
    if (!isRecord(raw)) return null;
    const lock = oneOf(MECHANISM_LOCKS, raw['lock']);
    if (lock === null) return null;
    return { condition: oneOf(DOOR_CONDITIONS, raw['condition']) ?? 'intact', lock, methods: parseMethods(raw['methods']) };
}

/** One menu entry from its flag, or null when it is malformed. A submenu keeps its valid entries. */
export function parseCogitatorEntry(raw: unknown): CogitatorEntry | null {
    if (!isRecord(raw)) return null;
    const label = nonEmptyString(raw['label']);
    if (label === null) return null;
    const action = raw['action'];
    if (action === 'records') {
        const records = Array.isArray(raw['records']) ? raw['records'].filter((uuid): uuid is string => typeof uuid === 'string' && uuid !== '') : [];
        return { label, action, records };
    }
    if (action === 'menu') return { label, action, menu: parseMenu(raw['menu']) };
    const target = nonEmptyString(raw['target']);
    if (target === null) return null;
    if (action === 'door') {
        const state = oneOf(DOOR_STATES, raw['state']);
        return state === null ? null : { label, action, target, state };
    }
    if (action === 'light' || action === 'region') {
        const state = oneOf(SWITCH_STATES, raw['state']) ?? 'toggle';
        return { label, action, target, state };
    }
    return null;
}

function parseMenu(raw: unknown): CogitatorEntry[] {
    if (!Array.isArray(raw)) return [];
    return raw.map(parseCogitatorEntry).filter((entry): entry is CogitatorEntry => entry !== null);
}

/** A cogitator's mechanism from its flag, or null when the flag is absent. */
export function parseCogitatorMechanism(raw: unknown): CogitatorMechanism | null {
    if (!isRecord(raw)) return null;
    const rawReach = Number(raw['reach'] ?? DEFAULT_COGITATOR_REACH);
    return {
        title: nonEmptyString(raw['title']) ?? '',
        reach: Number.isFinite(rawReach) && rawReach >= 0 ? rawReach : DEFAULT_COGITATOR_REACH,
        lock: oneOf(MECHANISM_LOCKS, raw['lock']),
        methods: parseMethods(raw['methods']),
        menu: parseMenu(raw['menu']),
    };
}

/** The methods a lock offers a player: none for a sealed one. */
export function offeredMethods(lock: MechanismLock | null, methods: readonly MechanismMethod[]): readonly MechanismMethod[] {
    return lock === null || lock === 'sealed' ? [] : methods;
}

/** The door's state after a passed test. */
export function doorStateAfterPass(result: MechanismResult): DoorState {
    return result === 'open' ? 'open' : 'closed';
}

/** The entry a path of menu indices leads to, or null when the path leaves the menu. */
export function entryAt(menu: readonly CogitatorEntry[], path: readonly number[]): CogitatorEntry | null {
    let level = menu;
    let entry: CogitatorEntry | null = null;
    for (const index of path) {
        const next = level[index];
        if (next === undefined) return null;
        entry = next;
        level = next.action === 'menu' ? next.menu : [];
    }
    return entry;
}

/** The entries shown at a path: the root menu, or a submenu's entries. Null when the path is no submenu. */
export function menuAt(menu: readonly CogitatorEntry[], path: readonly number[]): readonly CogitatorEntry[] | null {
    if (path.length === 0) return menu;
    const entry = entryAt(menu, path);
    return entry?.action === 'menu' ? entry.menu : null;
}

/** Whether a light should be hidden after a switch entry, given whether it is hidden now. */
export function lightHiddenAfter(state: SwitchState, hidden: boolean): boolean {
    if (state === 'toggle') return !hidden;
    return state === 'off';
}

/** Whether a region behaviour should be disabled after a switch entry, given whether it is now. */
export function behaviourDisabledAfter(state: SwitchState, disabled: boolean): boolean {
    if (state === 'toggle') return !disabled;
    return state === 'off';
}

/** An axis-aligned rectangle in canvas pixels. */
export interface PixelRect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/**
 * The gap between two rectangles in whole grid squares, counting diagonals as one
 * (a token on the next square, side or corner, is 1 away; overlapping is 0).
 */
export function gapInSquares(a: PixelRect, b: PixelRect, gridSize: number): number {
    if (gridSize <= 0) return Number.POSITIVE_INFINITY;
    const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
    const dy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
    const overlapX = a.x < b.x + b.width && b.x < a.x + a.width;
    const overlapY = a.y < b.y + b.height && b.y < a.y + a.height;
    if (overlapX && overlapY) return 0;
    // Touching (a gap of 0 px) is the next square; each whole square between adds one.
    return Math.floor(Math.max(dx, dy) / gridSize) + 1;
}

/** Whether a token's rectangle is within a cogitator's reach of the terminal's rectangle. */
export function withinReach(token: PixelRect, terminal: PixelRect, reach: number, gridSize: number): boolean {
    return gapInSquares(token, terminal, gridSize) <= reach;
}
