/**
 * Death → lootable pile conversion (#477).
 *
 * Post-combat looting was a manual GM chore: open the dead NPC's sheet, build a
 * container, drag equipment across, hide the body. This converts a body into an
 * Item Piles pile automatically, keyed off the **`dead` status** that #495
 * introduced — so every route to death (damage, fatigue, or a GM toggling the
 * token icon) converts identically, instead of each needing its own hook.
 *
 * Item references stay compendium-linked: the pile receives each item's source
 * object, which for a lean pack item is its join key plus per-actor overlay —
 * the canonical body is never deep-copied (`docs/pack-authoring.md`).
 *
 * Content-agnostic and line-agnostic: nothing here names an item, a line or an
 * actor type beyond the creature/non-creature split, so it works identically
 * across all seven game lines.
 */

import { DEAD_STATUS_ID, SYSTEM_ID } from '../constants.ts';
import { createCorpsePile } from '../integrations/item-piles.ts';

/** Item types that are never loot: intrinsic capability, not carried gear. */
const NON_LOOTABLE_TYPES: ReadonlySet<string> = new Set(['talent', 'trait', 'skill', 'psychicPower', 'origin', 'malignancy', 'mutation', 'disorder']);

/** Minimal owned-item surface the conversion reads (Foundry boundary). */
export interface LootableItem {
    name: string;
    type: string;
    system?: { bound?: boolean; grantedByDefault?: boolean; quantity?: number };
    toObject?: () => object;
}

/**
 * The items a body should yield: carried gear only.
 *
 * Excludes intrinsic item types (talents, traits, skills, powers — capabilities,
 * not possessions) and anything `bound` / `grantedByDefault` (the Unarmed strike
 * and friends from #228/#390, which are the system's fallback, not loot).
 * Pure, so the policy is unit-testable without a world.
 * @param {readonly LootableItem[]} items  The dead actor's owned items.
 * @returns {LootableItem[]}  The subset that transfers to the pile.
 */
export function selectLootableItems(items: readonly LootableItem[]): LootableItem[] {
    return items.filter((item) => {
        if (NON_LOOTABLE_TYPES.has(item.type)) return false;
        if (item.system?.bound === true) return false;
        if (item.system?.grantedByDefault === true) return false;
        return true;
    });
}

/** Minimal actor surface the conversion reads (Foundry boundary). */
export interface LootableActor {
    id?: string | null;
    name?: string | null;
    type: string;
    items: Iterable<LootableItem>;
    /** The token a synthetic (unlinked) actor belongs to; null for a world actor. */
    token?: LootableToken | null;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry `actor.statuses` is a Set of status ids
    statuses?: ReadonlySet<string>;
    /* eslint-disable-next-line no-restricted-syntax -- boundary: `Document#getFlag` is typed by Foundry as returning unknown; the `=== true` comparison at the call site is the narrowing */
    getFlag: (scope: string, key: string) => unknown;
    /* eslint-disable-next-line no-restricted-syntax -- boundary: `Document#setFlag` accepts and resolves to Foundry's untyped flag value */
    setFlag: (scope: string, key: string, value: unknown) => Promise<unknown>;
}

/** Minimal token surface the conversion reads (Foundry boundary). */
export interface LootableToken {
    x: number;
    y: number;
    parent?: { id?: string | null } | null;
    /** The body's look, which its pile wears. */
    name?: string | null;
    texture?: { src?: string | null } | null;
    width?: number;
    height?: number;
    /** Hides the body once its pile stands in its place. */
    update?: (data: { hidden: boolean }) => Promise<object | undefined>;
}

/** A token on the canvas, as the pile-position lookup reads it. */
export interface PlacedLootToken {
    readonly actor?: { readonly id?: string | null } | null;
    readonly document: LootableToken;
}

/**
 * The token a dead actor's pile is placed at. An unlinked token's actor is the
 * token's own synthetic actor, which knows its token; copies of one NPC share the
 * world actor's id, so matching by id alone could put the pile at another copy's
 * body. Only a linked actor (one actor, its tokens) falls back to the id match.
 */
export function lootPileToken(actor: Pick<LootableActor, 'id' | 'token'>, placed: Iterable<PlacedLootToken>): LootableToken | null {
    if (actor.token != null) return actor.token;
    for (const token of placed) if (token.actor?.id === actor.id) return token.document;
    return null;
}

/**
 * Has this body already been converted? The flag makes the conversion
 * idempotent, so re-applying `dead` (GM undo → re-kill, a re-render, a second
 * client's hook) can never spawn a second pile.
 * @param {LootableActor} actor  The dead actor.
 * @returns {boolean}  True when a pile was already produced for this body.
 */
function alreadyLooted(actor: LootableActor): boolean {
    return actor.getFlag(SYSTEM_ID, 'deathLooted') === true;
}

/**
 * Convert a dead body into a lootable pile at its token's position.
 *
 * Preconditions (all silent no-ops, never throws — a failed conversion must not
 * break combat): the actor carries the `dead` status, has not already been
 * converted, and has something lootable.
 *
 * Clearing `dead` does NOT un-convert: the pile is a real object the party may
 * already have looted, so reversing it would destroy player-visible state. The
 * `deathLooted` flag stays set, so a revived-then-re-killed actor does not drop
 * a second copy of gear it no longer has.
 * @param {LootableActor} actor  The actor that just died.
 * @param {LootableToken | null} token  Its placed token, for the pile position.
 * @param {boolean} enabled  The world setting — GM opt-out.
 * @returns {Promise<boolean>}  True when a pile was created.
 */
export async function convertDeadActorToPile(actor: LootableActor, token: LootableToken | null, enabled: boolean): Promise<boolean> {
    try {
        if (!enabled) return false;
        if (token === null) return false;
        if (actor.statuses?.has(DEAD_STATUS_ID) !== true) return false;
        if (alreadyLooted(actor)) return false;

        const lootable = selectLootableItems([...actor.items]);
        if (lootable.length === 0) return false;

        const payload = lootable.map((item) => item.toObject?.() ?? item).filter((data): data is object => typeof data === 'object');
        if (payload.length === 0) return false;

        // Mark BEFORE the async pile creation: two clients (or a re-entrant
        // refresh) reaching here together would otherwise both pass the
        // `alreadyLooted` gate and create two piles.
        await actor.setFlag(SYSTEM_ID, 'deathLooted', true);

        // One pile per body, wearing the body's own token art, name and size, holding all its loot.
        const created = await createCorpsePile(payload, { x: token.x, y: token.y }, token.parent?.id ?? undefined, {
            name: token.name ?? actor.name ?? '',
            img: token.texture?.src ?? '',
            width: token.width ?? 1,
            height: token.height ?? 1,
        });

        if (!created) {
            // Item Piles absent or refused — release the flag so a later attempt
            // (module enabled mid-session) can still convert.
            await actor.setFlag(SYSTEM_ID, 'deathLooted', false);
            return false;
        }
        // The pile takes the body's place on the map.
        await token.update?.({ hidden: true });
        return true;
    } catch (error) {
        console.error(`${SYSTEM_ID} | death-loot: failed converting ${actor.name ?? actor.type} to a pile`, error);
        return false;
    }
}
