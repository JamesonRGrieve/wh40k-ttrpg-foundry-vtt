/**
 * @file The chat-card side of applied hits (#789): which card a button sits on, recording a
 * hit's damage as applied on that card's message, and marking applied hits when a card
 * renders (on every client, since the flag rides on the message).
 */

import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import { APPLIED_HITS_FLAG, readAppliedHits, withAppliedHit } from '../rules/applied-hits.ts';

/** The chat message a card button sits on, or null when it is not in the chat log. */
export function cardMessage(button: HTMLElement): ChatMessage | null {
    const id = button.closest<HTMLElement>('[data-message-id]')?.dataset['messageId'];
    if (id === undefined || id === '') return null;
    return game.messages.get(id) ?? null;
}

/**
 * Record hit `index` of `message` as applied. Only a user who may update the message (its
 * author or a GM) can write the flag; anyone else's apply still lands, and the dialog guard
 * still holds for them, but other clients aren't told.
 */
export async function recordAppliedHit(message: ChatMessage, index: number): Promise<void> {
    if (!message.canUserModify(game.user, 'update')) {
        console.warn(`WH40K | hit ${index} applied, but ${game.user.name} cannot mark it on message ${message.id ?? ''}`);
        return;
    }
    const applied = withAppliedHit(readAppliedHits(message.getFlag(SYSTEM_ID, APPLIED_HITS_FLAG)), index);
    await message.setFlag(SYSTEM_ID, APPLIED_HITS_FLAG, applied);
}

/**
 * Mark a rendered card's applied hits: each one's Assign Damage button reads Applied and
 * carries `data-applied`. For a player it is disabled; a GM may still press it, and is asked
 * to confirm applying it again.
 */
export function markAppliedHits(html: HTMLElement, applied: readonly number[], isGM: boolean): void {
    if (applied.length === 0) return;
    for (const button of html.querySelectorAll<HTMLButtonElement>('.roll-control__assign-damage[data-hit-index]')) {
        if (!applied.includes(Number(button.dataset['hitIndex']))) continue;
        button.dataset['applied'] = '';
        button.dataset['tooltip'] = t('WH40K.Chat.AssignDamage.HitAppliedTip');
        if (!isGM) button.disabled = true;
        const label = button.querySelector('span:last-child');
        if (label !== null) label.textContent = t('WH40K.Chat.AssignDamage.HitApplied');
    }
}
