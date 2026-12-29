/**
 * @file The Undo button on damage and attack cards, and the undo it runs. The
 * record and its snapshot are `rules/card-undo.ts`.
 */

import ConfirmationDialog from '../applications/dialogs/confirmation-dialog.ts';
import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import { refundAttack } from '../rules/action-economy.ts';
import { CARD_UNDO_FLAG, type CardUndo, parseCardUndo, type UndoTarget } from '../rules/card-undo.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import { onClickOnce } from './click-once.ts';

/** A document an undo writes back to. */
interface UndoableDoc {
    readonly isOwner: boolean;
    readonly items?: { has: (id: string) => boolean };
    readonly effects?: { has: (id: string) => boolean };
    update: (data: Record<string, FlagValue>) => Promise<object | undefined>;
    deleteEmbeddedDocuments: (type: string, ids: string[]) => Promise<object[]>;
}

/** The chat message an undo record rides on. */
export interface UndoMessage {
    readonly isAuthor: boolean;
    readonly flags: object;
    setFlag: (scope: string, key: string, value: CardUndo) => Promise<object | undefined>;
}

/** The card's undo record, or null. */
function cardUndoOf(message: UndoMessage): CardUndo | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; a flag holds JSON, which FlagValue covers
    return parseCardUndo(foundry.utils.getProperty(message.flags, `${SYSTEM_ID}.${CARD_UNDO_FLAG}`) as FlagValue);
}

function docSync(uuid: string): UndoableDoc | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuidSync returns Foundry's Document union; the undo reads the update / delete surface
    return (fromUuidSync(uuid) ?? null) as unknown as UndoableDoc | null;
}

/** Whether this user may undo the card: the GM, or its author when they own every document it changed. */
function canUndoCard(message: UndoMessage, record: CardUndo): boolean {
    if (record.undone) return false;
    if (game.user.isGM) return true;
    return message.isAuthor && record.targets.every((target) => docSync(target.uuid)?.isOwner === true);
}

/** Put one target back: its values, then remove what the change created. */
async function undoTarget(target: UndoTarget): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Foundry's Document union; the undo reads the update / delete surface
    const doc = (await fromUuid(target.uuid)) as unknown as UndoableDoc | null;
    if (doc === null) return;
    if (Object.keys(target.restore).length > 0) await doc.update({ ...target.restore });
    const items = target.createdItems.filter((id) => doc.items?.has(id) === true);
    if (items.length > 0) await doc.deleteEmbeddedDocuments('Item', items);
    const effects = target.createdEffects.filter((id) => doc.effects?.has(id) === true);
    if (effects.length > 0) await doc.deleteEmbeddedDocuments('ActiveEffect', effects);
}

/** Confirm, then undo the card's change and mark it undone. */
async function undoCard(message: UndoMessage): Promise<void> {
    const record = cardUndoOf(message);
    if (record === null || !canUndoCard(message, record)) return;
    const confirmed = await ConfirmationDialog.confirm({
        title: t('WH40K.CardUndo.Title'),
        content: t(record.kind === 'damage' ? 'WH40K.CardUndo.DamageContent' : 'WH40K.CardUndo.AttackContent'),
        confirmLabel: t('WH40K.CardUndo.Confirm'),
        cancelLabel: t('WH40K.Cancel'),
    });
    if (!confirmed) return;
    for (const target of record.targets) {
        // eslint-disable-next-line no-await-in-loop -- sequential: each document's write completes before the next
        await undoTarget(target);
    }
    if (record.spent !== null) await refundAttack(record.spent);
    await message.setFlag(SYSTEM_ID, CARD_UNDO_FLAG, { ...record, undone: true });
}

/** Add the Undo button, or the undone mark, to a rendered card. */
export function renderCardUndo(message: UndoMessage, html: HTMLElement): void {
    const record = cardUndoOf(message);
    if (record === null) return;
    const content = html.querySelector('.message-content') ?? html;
    if (record.undone) {
        content.classList.add('tw-line-through', 'tw-opacity-60');
        const mark = document.createElement('div');
        mark.className = 'tw-mt-1 tw-text-center tw-text-xs tw-font-bold tw-uppercase tw-tracking-wide tw-text-[color:var(--wh40k-text-muted)] tw-no-underline';
        mark.textContent = t('WH40K.CardUndo.Undone');
        content.after(mark);
        return;
    }
    if (!canUndoCard(message, record)) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'roll-control__undo tw-mt-1 tw-flex tw-w-full tw-items-center tw-justify-center tw-gap-1 tw-text-xs';
    button.innerHTML = '<i class="fa-solid fa-rotate-left"></i>';
    button.append(t('WH40K.CardUndo.Button'));
    button.dataset['tooltip'] = t(record.kind === 'damage' ? 'WH40K.CardUndo.DamageTip' : 'WH40K.CardUndo.AttackTip');
    onClickOnce(button, async () => undoCard(message));
    content.append(button);
}
