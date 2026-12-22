/**
 * @file The rows of a GM party roll card (#785): each row's Roll button, for that
 * character's owners and the GM, opening the character's own roll dialog.
 */

import { makeRichTooltipsFocusable } from '../applications/components/tooltip-activation.ts';
import { t } from '../i18n/t.ts';
import { messageSystemFlag } from '../rolls/evasion-flow.ts';
import { PartyRollRowActionData } from '../rolls/party-roll-action-data.ts';
import { PARTY_ROLL_FLAG, PARTY_ROLL_LEDGER_FLAG, partyRollTestLabel, renderPartyRollForGM } from '../rolls/party-roll-flow.ts';
import { partyRollRow, type PartyRollState, readPartyRoll } from '../rules/party-roll.ts';
import type { WH40KBaseActorDocument } from '../types/global.d.ts';
import { onClickOnce } from './click-once.ts';

/** An actor that can roll a skill through an action subclass (characters and NPCs). */
interface SkillTester {
    rollSkill: (
        skill: string,
        speciality?: string | number,
        options?: { instance?: PartyRollRowActionData; label?: string; specialisation?: string },
    ) => Promise<void> | void;
}

function canRollSkill(actor: object): actor is SkillTester {
    return 'rollSkill' in actor && typeof actor.rollSkill === 'function';
}

/** The row's character as an actor (a token's synthetic actor for an unlinked token); null when gone. */
async function rowActor(actorUuid: string): Promise<WH40KBaseActorDocument | null> {
    const doc = await fromUuid(actorUuid);
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns an untyped document that may be a TokenDocument carrying .actor
    const actor = doc instanceof Actor ? doc : (doc as unknown as { actor?: unknown } | null)?.actor;
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid's Actor is narrowed by instanceof; the system's document type is not surfaced on it
    return actor instanceof Actor ? (actor as unknown as WH40KBaseActorDocument) : null;
}

/**
 * Roll a character's row: through their own roll dialog, the GM's difficulty preset,
 * the result filling the row. Only the character's owners and the GM may, and only once.
 */
async function rollPartyRow(state: PartyRollState, actorUuid: string): Promise<void> {
    const row = partyRollRow(state, actorUuid);
    if (row === null) return;
    if (row.rolled) {
        ui.notifications.warn(t('WH40K.PartyRoll.AlreadyRolled', { name: row.name }));
        return;
    }
    const actor = await rowActor(actorUuid);
    if (actor === null) {
        ui.notifications.warn(t('WH40K.PartyRoll.NoActor', { name: row.name }));
        return;
    }
    if (!game.user.isGM && !actor.isOwner) {
        ui.notifications.warn(t('WH40K.PartyRoll.NotYours', { name: row.name }));
        return;
    }
    const instance = new PartyRollRowActionData(state.id, actorUuid, state.difficulty, state.hidden);
    const partyTest = state.test;
    const label = t('WH40K.PartyRoll.RowTitle', { test: partyRollTestLabel(partyTest) });
    if (partyTest.kind === 'characteristic') {
        actor.rollCharacteristicTest(partyTest.key, { label, instance, sourcedModifiers: { bucket: 'party-roll', components: [] } });
        return;
    }
    if (!canRollSkill(actor)) return;
    const specialisation = partyTest.specialisation;
    await actor.rollSkill(partyTest.key, undefined, { instance, label, ...(specialisation === '' ? {} : { specialisation }) });
}

/** Whether this user may roll the row: the GM always, a player for a character they own. */
async function mayRollRow(actorUuid: string): Promise<boolean> {
    if (game.user.isGM) return true;
    const actor = await rowActor(actorUuid);
    return actor?.isOwner === true;
}

/**
 * Wire a rendered party roll card (#785): keep each unrolled row's Roll button only
 * for the users who may roll it, and hand a click to {@link rollPartyRow}. On a GM's
 * client a hidden roll's card is redrawn with the results that client holds.
 * @param html     The rendered message.
 * @param message  The message, read for its party roll flag.
 */
export async function wirePartyRollCard(html: HTMLElement, message: object): Promise<void> {
    // Read from `flags`, not `getFlag`: the render hook may hand over a payload that is not a ChatMessage.
    const state = readPartyRoll(messageSystemFlag(message, PARTY_ROLL_FLAG));
    if (state === null) return;
    if (state.hidden && game.user.isGM && messageSystemFlag(message, PARTY_ROLL_LEDGER_FLAG) !== true) {
        const card = document.createElement('template');
        card.innerHTML = (await renderPartyRollForGM(state)).trim();
        html.querySelector('[data-wh40k-hook="party-roll-card"]')?.replaceWith(card.content);
        makeRichTooltipsFocusable(html);
    }
    const rows = await Promise.all(
        [...html.querySelectorAll<HTMLButtonElement>('.roll-control__party-roll')].map(async (button) => {
            const actorUuid = button.dataset['actorUuid'] ?? '';
            return { button, actorUuid, allowed: await mayRollRow(actorUuid) };
        }),
    );
    for (const { button, actorUuid, allowed } of rows) {
        if (!allowed) {
            button.remove();
            continue;
        }
        onClickOnce(button, async (event: Event) => {
            event.preventDefault();
            await rollPartyRow(state, actorUuid);
        });
    }
}
