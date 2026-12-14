/**
 * @file Readying and dropping a weapon in combat (#778), as pure rules.
 *
 * RAW (Ready): drawing or stowing an item is a Half Action; simply letting go of
 * what is in hand is a Free Action. These helpers decide what a draw or stow may
 * do against the turn's action budget and shape the item data a dropped weapon
 * carries, so the orchestration in `actions/weapon-readiness-actions.ts` holds no
 * rules of its own.
 */
import type { ActionBudgetView, ActionKind } from './action-budget.ts';

/** What drawing or stowing a weapon costs. */
export const READY_ACTION: ActionKind = 'half';
/** What dropping what is in hand costs. */
export const DROP_ACTION: ActionKind = 'free';

/**
 * Whether a draw or stow may go ahead, and whether it spends.
 *
 * - `free`: the actor is not in an active encounter, so there is no budget to spend from.
 * - `spend`: the turn has a Half Action left, which the draw or stow spends.
 * - `override`: no Half Action is left, but the GM may draw or stow anyway; nothing is spent.
 * - `refused`: no Half Action is left and a player is asking.
 */
export type ReadyVerdict = 'free' | 'spend' | 'override' | 'refused';

/** Judge a draw or stow against the actor's budget (null when it is not in combat). */
export function readyVerdict(budget: ActionBudgetView | null, isGM: boolean): ReadyVerdict {
    if (budget === null) return 'free';
    if (budget.halfRemaining >= 1) return 'spend';
    return isGM ? 'override' : 'refused';
}

/** The flag key on a dropped weapon's item data, and on the chat card that records the drop. */
export const HELD_DROP_FLAG = 'heldDrop';

/** Who dropped a weapon, and in which drop: undo finds the weapons by `dropId`. */
export interface HeldDropStamp {
    readonly dropId: string;
    readonly actorUuid: string;
}

/**
 * A dropped weapon's own stamp: the drop, plus the id the weapon had on the actor, so an
 * undo brings it back under that id and whatever held the id (a hotbar macro, an effect's
 * origin, a readied-weapon reference) still finds it.
 */
export interface HeldItemStamp extends HeldDropStamp {
    readonly itemId: string;
}

/** The item data surface a drop and its undo rewrite: the id, the held state and the system's flags. */
export interface HeldItemSource {
    _id?: string | null;
    system: { state?: { equipped?: boolean } };
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document flags are untyped JSON per module scope; the held-drop stamp is read through readHeldDropStamp
    flags?: Record<string, Record<string, unknown>>;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Item flags and chat-message flags are untyped JSON; narrowed field by field below
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/** Read a held-drop stamp off a flag value; null when absent or malformed. */
// eslint-disable-next-line no-restricted-syntax -- boundary: Document.getFlag returns an untyped JSON value; narrowed field by field below
export function readHeldDropStamp(raw: unknown): HeldDropStamp | null {
    if (!isRecord(raw)) return null;
    const { dropId, actorUuid } = raw;
    if (typeof dropId !== 'string' || dropId === '' || typeof actorUuid !== 'string' || actorUuid === '') return null;
    return { dropId, actorUuid };
}

/** Read a held-drop stamp off a document's whole `flags` object, under the system's `scope`. */
export function heldDropStampOf(flags: object, scope: string): HeldDropStamp | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document flags are untyped JSON per module scope; narrowed by isRecord on the next line
    const scoped: unknown = Reflect.get(flags, scope);
    return isRecord(scoped) ? readHeldDropStamp(scoped[HELD_DROP_FLAG]) : null;
}

/** The id a dropped weapon had on its actor, off its stamp; null when the stamp carries none. */
export function heldDropItemIdOf(flags: object, scope: string): string | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document flags are untyped JSON per module scope; narrowed by isRecord below
    const scoped: unknown = Reflect.get(flags, scope);
    if (!isRecord(scoped)) return null;
    const stamp = scoped[HELD_DROP_FLAG];
    if (!isRecord(stamp)) return null;
    const { itemId } = stamp;
    return typeof itemId === 'string' && itemId !== '' ? itemId : null;
}

/**
 * The item data a weapon lands in the pile with: no longer in hand, and stamped with
 * the drop. Everything else (the loaded magazine, a jam, the quality state) travels
 * unchanged, so picking it up again restores it as it was.
 */
export function droppedItemData<T extends HeldItemSource>(source: T, scope: string, stamp: HeldItemStamp): T {
    const flags = source.flags ?? {};
    return {
        ...source,
        system: { ...source.system, state: { ...source.system.state, equipped: false } },
        flags: { ...flags, [scope]: { ...flags[scope], [HELD_DROP_FLAG]: { ...stamp } } },
    };
}

/** An undone weapon's item data: the pile copy's id is gone, and the id it had before the drop is back when free. */
export type RestoredItem<T extends HeldItemSource> = Omit<T, '_id'> & { _id?: string };

/**
 * The item data an undone drop returns to the actor with: back in hand, the stamp removed,
 * and under the id it had before the drop. When that id is taken on the actor, or the stamp
 * has none, the id is left out and the actor gives the weapon a new one.
 */
export function restoredItemData<T extends HeldItemSource>(source: T, scope: string, taken: { has: (id: string) => boolean }): RestoredItem<T> {
    const flags = source.flags ?? {};
    const itemId = heldDropItemIdOf(flags, scope);
    const { [HELD_DROP_FLAG]: _stamp, ...rest } = flags[scope] ?? {};
    const { _id: _pileId, ...body } = source;
    const restored = {
        ...body,
        system: { ...source.system, state: { ...source.system.state, equipped: true } },
        flags: { ...flags, [scope]: rest },
    };
    return itemId !== null && !taken.has(itemId) ? { ...restored, _id: itemId } : restored;
}
