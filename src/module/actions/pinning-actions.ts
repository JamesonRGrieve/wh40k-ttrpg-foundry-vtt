/**
 * @file A Pinning test called from an attack card (Suppressing Fire's arc, an
 * Overwatch shot's target): the creature's owner, or the GM, rolls it at the
 * card's modifier.
 */

import { t } from '../i18n/t.ts';

/** The actor a Pinning button names, as the roll reads it. */
interface PinnableActor {
    readonly isOwner: boolean;
    rollPinningTest: (triggerModifier?: number) => void;
}

/** Roll the Pinning test a card's button names, if this user owns the creature. */
export async function rollPinningFromCard(button: HTMLElement): Promise<void> {
    const uuid = button.dataset['actorUuid'];
    if (uuid === undefined || uuid === '') return;
    const modifier = Number(button.dataset['modifier'] ?? 0);
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Foundry's Document union; the Pinning roll reads the actor's ownership and roll method
    const actor = (await fromUuid(uuid)) as unknown as PinnableActor | null;
    if (actor === null || typeof actor.rollPinningTest !== 'function') {
        ui.notifications.warn(t('WH40K.Notify.Action.NoActor'));
        return;
    }
    if (!actor.isOwner) {
        ui.notifications.warn(t('WH40K.Pinning.NotYours'));
        return;
    }
    actor.rollPinningTest(Number.isFinite(modifier) ? modifier : 0);
}
