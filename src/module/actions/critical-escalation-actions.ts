/**
 * @file The damage card's "raise the severity" button for a creature's body plan
 * (#791): reads the same Critical Effects table one severity up and whispers it to
 * the GM, who applies whichever result suits the location struck.
 */

import { t } from '../i18n/t.ts';
import { escalationCard, parseEscalationRequest } from '../rolls/critical-escalation.ts';
import { actorGameSystemId } from '../rolls/roll-helpers.ts';

const ESCALATION_TEMPLATE = 'systems/wh40k-rpg/templates/chat/critical-escalation-chat.hbs';

/** The struck actor's name and game line, or null when the UUID resolves to no actor. */
async function escalationActor(actorUuid: string): Promise<{ name: string; gameSystem: string } | null> {
    const doc = await fromUuid(actorUuid);
    if (!(doc instanceof Actor)) return null;
    // An NPC carries its line on its DataModel's class, a character in a field.
    return { name: doc.name, gameSystem: actorGameSystemId(doc) ?? '' };
}

/** Post the next severity of the button's Critical Effect to the GM. */
export async function postCriticalEscalation(button: HTMLButtonElement): Promise<void> {
    const request = parseEscalationRequest(button.dataset);
    if (request === null) return;
    // One press per severity: the whisper carries the button for the next one.
    button.disabled = true;
    const actor = await escalationActor(request.actorUuid);
    if (actor === null) return;
    const card = await escalationCard(request, actor);
    if (card === null) {
        ui.notifications.warn(t('WH40K.BodyPlan.Escalation.NoRow'));
        return;
    }
    // The spread is an object literal type, which renderTemplate's index-signature data parameter accepts; the interface is not.
    const content = await foundry.applications.handlebars.renderTemplate(ESCALATION_TEMPLATE, { ...card });
    await ChatMessage.create({ user: game.user.id, content, whisper: ChatMessage.getWhisperRecipients('GM') });
}
