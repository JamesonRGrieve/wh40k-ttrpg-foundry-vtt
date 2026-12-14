/**
 * @file Drawing, stowing and dropping a weapon in combat (#778).
 *
 * Drawing or stowing a weapon spends a Half Action from the turn's budget; a player
 * with none left is refused, a GM goes ahead with a notice. Dropping what is in hand
 * is a Free Action: the held weapons land in a loot pile at the token's feet (merging
 * into one already there) through the inventory's own drop, and a chat card records
 * the drop with an Undo that takes them back. Out of combat nothing is spent.
 */

import { SYSTEM_ID } from '../constants.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import type { WH40KItem } from '../documents/item.ts';
import { pluralKey } from '../i18n/plural.ts';
import { t } from '../i18n/t.ts';
import { removeItemsFromItemPile } from '../integrations/item-piles.ts';
import { ItemDropManager } from '../managers/item-drop-manager.ts';
import { actionBudgetForActor, refundActionForActor, spendActionForActor } from '../rules/action-economy.ts';
import { canEquipWeapon, handsForWeapon, resolveAvailableHands } from '../rules/hand-budget.ts';
import {
    DROP_ACTION,
    droppedItemData,
    HELD_DROP_FLAG,
    heldDropStampOf,
    type HeldDropStamp,
    type HeldItemSource,
    READY_ACTION,
    readHeldDropStamp,
    readyVerdict,
    restoredItemData,
} from '../rules/weapon-readiness.ts';
import { onClickOnce } from './click-once.ts';

const HELD_DROP_CARD_TEMPLATE = 'systems/wh40k-rpg/templates/chat/held-drop-card.hbs';

/** An item's source data, as a drop lands it in a pile and an undo re-creates it. */
type ItemSource = ReturnType<WH40KItem['toObject']>;

/** The weapon surface a draw or stow reads and writes. */
export interface ReadyWeapon {
    readonly name: string;
    readonly type: string;
    readonly system: { readonly isTwoHanded?: boolean; readonly state?: { readonly equipped?: boolean } };
    readonly update: (data: { 'system.state.equipped': boolean }) => Promise<object | undefined>;
}

/** The actor surface a draw or stow reads: its other weapons, its hands, and its combatant. */
export interface ReadyActor {
    readonly id: string | null;
    readonly name: string;
    readonly items: Iterable<ReadyWeapon>;
    readonly system: object;
    readonly token?: { readonly id: string | null } | null;
}

/** The combatant's token, when the actor is a token's synthetic actor. */
function tokenIdOf(actor: { readonly token?: { readonly id: string | null } | null }): string | null {
    return actor.token?.id ?? null;
}

function isHeld(weapon: ReadyWeapon): boolean {
    return weapon.type === 'weapon' && weapon.system.state?.equipped === true;
}

/** Whether the actor's hands can take `weapon` on top of what they already hold; warns when not (#418). */
function handsAllow(actor: ReadyActor, weapon: ReadyWeapon): boolean {
    const cost = handsForWeapon(weapon.system.isTwoHanded === true);
    const otherCosts = [...actor.items].filter((other) => other !== weapon && isHeld(other)).map((other) => handsForWeapon(other.system.isTwoHanded === true));
    // eslint-disable-next-line no-restricted-syntax -- boundary: `hands` is an optional per-line actor field absent from the shared system union; narrowed inline
    const available = resolveAvailableHands((actor.system as { hands?: number }).hands);
    if (canEquipWeapon(available, otherCosts, cost)) return true;
    const remaining = Math.max(0, available - otherCosts.reduce((sum, c) => sum + c, 0));
    ui.notifications.warn(t(pluralKey('WH40K.Combat.HandBudgetExceeded', cost, game.i18n.lang), { weapon: weapon.name, cost, remaining, available }));
    return false;
}

/**
 * Draw a weapon into the hand, or stow the one held. In combat it spends a Half Action;
 * a player with none left is refused, a GM may go ahead (nothing spent, a notice
 * posted). Drawing is refused when the hands are full. Returns whether it happened.
 */
export async function readyWeapon(actor: ReadyActor, weapon: ReadyWeapon): Promise<boolean> {
    const drawing = weapon.system.state?.equipped !== true;
    if (drawing && weapon.type === 'weapon' && !handsAllow(actor, weapon)) return false;
    const actorId = actor.id ?? '';
    const verdict = readyVerdict(actionBudgetForActor(actorId, tokenIdOf(actor)), game.user.isGM);
    const names = { actor: actor.name, weapon: weapon.name };
    if (verdict === 'refused') {
        ui.notifications.warn(t('WH40K.Ready.NoHalfAction', names));
        return false;
    }
    await weapon.update({ 'system.state.equipped': drawing });
    if (verdict === 'spend') spendActionForActor(actorId, READY_ACTION, tokenIdOf(actor));
    if (verdict === 'override') ui.notifications.info(t('WH40K.Ready.Override', names));
    return true;
}

/** A pile token as the undo scan reads it: the items of its (synthetic) actor. */
export interface PileTokenLike<I> {
    readonly actor: { readonly items: Iterable<I> } | null;
}

/** A pile item as the undo scan reads it: its flags, where the held-drop stamp lives. */
export interface FlaggedItemLike {
    readonly flags: object;
}

/** Every item on the scene's piles that drop `dropId` put there, with the token it lies on. */
export function droppedItemsOnScene<T extends PileTokenLike<I>, I extends FlaggedItemLike>(tokens: Iterable<T>, dropId: string): Array<{ token: T; item: I }> {
    const found: Array<{ token: T; item: I }> = [];
    for (const token of tokens) {
        for (const item of token.actor?.items ?? []) {
            if (heldDropStampOf(item.flags, SYSTEM_ID)?.dropId === dropId) found.push({ token, item });
        }
    }
    return found;
}

/** A scene token as the undo reads it: its pile's items, and the world Actor behind it. */
interface PileToken extends PileTokenLike<WH40KItem> {
    readonly actorId: string | null;
    readonly actor: { readonly items: Iterable<WH40KItem> & { readonly size: number } } | null;
}

/** What the drop card renders. */
interface HeldDropCardContext {
    readonly dropId: string;
    readonly actorUuid: string;
    readonly body: string;
    readonly undone: string;
}

async function heldDropCardContent(context: HeldDropCardContext): Promise<string> {
    return foundry.applications.handlebars.renderTemplate(HELD_DROP_CARD_TEMPLATE, { ...context });
}

/**
 * Drop what the actor holds (or just `only`, one held weapon) into a pile at its token's
 * feet: a Free Action in combat. Each weapon lands no longer held and stamped with the
 * drop, keeping its magazine and state; a chat card records it with an Undo.
 */
export async function dropHeldWeapons(actor: WH40KBaseActor, only?: WH40KItem): Promise<void> {
    const held = only === undefined ? actor.items.filter((item) => isHeld(item)) : [only].filter((item) => isHeld(item));
    if (held.length === 0) {
        ui.notifications.warn(t('WH40K.HeldDrop.NothingHeld', { actor: actor.name }));
        return;
    }
    const stamp: HeldDropStamp = { dropId: foundry.utils.randomID(), actorUuid: actor.uuid ?? '' };
    const dropped: string[] = [];
    // One after another: two weapons dropped together must merge into one pile, not race to make two.
    await held.reduce<Promise<void>>(async (previous, weapon) => {
        await previous;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Item#toObject returns the document's untyped source; the held state and flags are the only fields reshaped
        const source = weapon.toObject() as unknown as HeldItemSource;
        // eslint-disable-next-line no-restricted-syntax -- boundary: the reshaped source goes back to Item#toObject's untyped shape for createEmbeddedDocuments
        const prepared = droppedItemData(source, SYSTEM_ID, { ...stamp, itemId: weapon.id ?? '' }) as unknown as ItemSource;
        await ItemDropManager.dropItemFromActor(actor, weapon, prepared);
        // The drop deletes the weapon from the actor once it has landed (an Item Piles drop returns no pile to check).
        if (!actor.items.has(weapon.id ?? '')) dropped.push(weapon.name);
    }, Promise.resolve());
    if (dropped.length === 0) return;
    spendActionForActor(actor.id ?? '', DROP_ACTION, tokenIdOf(actor));
    const content = await heldDropCardContent({
        dropId: stamp.dropId,
        actorUuid: stamp.actorUuid,
        body: t('WH40K.HeldDrop.Dropped', { actor: actor.name, weapons: dropped.join(', ') }),
        undone: '',
    });
    await ChatMessage.create({
        content,
        speaker: ChatMessage.getSpeaker({ actor }),
        flags: { [SYSTEM_ID]: { [HELD_DROP_FLAG]: { ...stamp, weapons: dropped } } },
    });
}

/**
 * Undo a drop: the weapons it put on this scene's piles go back into the actor's hand
 * (an emptied loot pile is cleared away; Item Piles clears its own per its settings), the Free Action is
 * refunded, and the card is marked undone. Warns when the weapons are gone.
 */
async function undoHeldDrop(message: ChatMessage, stamp: HeldDropStamp): Promise<void> {
    const actor = await fromUuid<WH40KBaseActor>(stamp.actorUuid);
    const scene = canvas.scene;
    if (actor === null || scene === null) return;
    // eslint-disable-next-line no-restricted-syntax -- boundary: scene.tokens is a Foundry EmbeddedCollection of TokenDocuments; read as pile tokens
    const tokens = Array.from(scene.tokens as unknown as Iterable<PileToken>);
    const found = droppedItemsOnScene<PileToken, WH40KItem>(tokens, stamp.dropId);
    if (found.length === 0) {
        ui.notifications.warn(t('WH40K.HeldDrop.UndoMissing', { actor: actor.name }));
        return;
    }
    // eslint-disable-next-line no-restricted-syntax -- boundary: Item#toObject returns the document's untyped source; restored and re-created on the actor
    const restored = found.map(({ item }) => restoredItemData(item.toObject() as unknown as HeldItemSource, SYSTEM_ID, actor.items));
    // keepId: each weapon comes back under the id it had before the drop (restoredItemData leaves it out when taken).
    // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments item-data param is not statically typed for our projection
    await actor.createEmbeddedDocuments('Item', restored as unknown as Parameters<typeof actor.createEmbeddedDocuments<'Item'>>[1], { keepId: true });
    // One pile at a time: a pile emptied by one removal is cleared before the next is read.
    await found.reduce<Promise<void>>(async (previous, { token, item }) => {
        await previous;
        if (await removeItemsFromItemPile(token, [item])) return;
        // A plain loot pile (no Item Piles): take the weapon out, and clear the pile once it is empty.
        await item.delete();
        const pile = token.actorId === null ? undefined : game.actors.get(token.actorId);
        if (pile !== undefined && token.actor?.items.size === 0) await ItemDropManager.clearLootPile(pile);
    }, Promise.resolve());
    refundActionForActor(actor.id ?? '', DROP_ACTION, tokenIdOf(actor));
    const names = found.map(({ item }) => item.name).join(', ');
    const undone = t('WH40K.HeldDrop.Undone', { actor: actor.name, weapons: names });
    const content = await heldDropCardContent({ dropId: stamp.dropId, actorUuid: stamp.actorUuid, body: '', undone });
    if (message.canUserModify(game.user, 'update')) await message.update({ content });
}

/** Wire a drop card's Undo: shown only to the GM and the dropping actor's owners. */
export function wireHeldDropCard(message: ChatMessage, html: HTMLElement): void {
    const stamp = readHeldDropStamp(message.getFlag(SYSTEM_ID, HELD_DROP_FLAG));
    if (stamp === null) return;
    const button = html.querySelector<HTMLElement>('[data-held-drop-undo]');
    if (button === null) return;
    const actor = fromUuidSync(stamp.actorUuid) as { isOwner?: boolean } | null;
    if (!game.user.isGM && actor?.isOwner !== true) {
        button.remove();
        return;
    }
    onClickOnce(button, async () => undoHeldDrop(message, stamp));
}
