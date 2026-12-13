/**
 * @file The chat side of an opposed test against a chosen opponent (#787): the
 * opponent's prompt, the opponent's roll, and handing its result back to the card
 * of the first test.
 */

import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import type { ActionData } from '../rolls/action-data.ts';
import { messageSystemFlag } from '../rolls/evasion-flow.ts';
import { OpposedResponseActionData } from '../rolls/opposed-response-action-data.ts';
import {
    closeOpposedPrompt,
    findOpposedOutcome,
    OPPOSED_OUTCOME_FLAG,
    OPPOSED_PROMPT_FLAG,
    type OpposedOutcome,
    type OpposedPromptContext,
    opposingTestLabel,
    readOpposedOutcome,
    readOpposedPrompt,
} from '../rolls/opposed-test-flow.ts';
import { rerenderActionDataInChat } from '../rolls/roll-helpers.ts';
import { decodeOpposingTest, type OpposingTest } from '../rules/opposed-test.ts';
import type { WH40KBaseActorDocument } from '../types/global.d.ts';
import { onClickOnce } from './click-once.ts';

/** An opponent that can roll a skill through an action subclass (characters and NPCs). */
interface SkillTester {
    rollSkill: (skill: string, speciality?: string | number, options?: { instance?: OpposedResponseActionData; label?: string }) => Promise<void> | void;
}

/** Whether the actor can roll a skill through an action subclass. */
function canRollSkill(actor: object): actor is SkillTester {
    return 'rollSkill' in actor && typeof actor.rollSkill === 'function';
}

/** The opponent the prompt names, as an actor; null when it is gone. */
async function opponentOf(prompt: OpposedPromptContext): Promise<WH40KBaseActorDocument | null> {
    const doc = await fromUuid(prompt.opponentUuid);
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns an untyped document that may be a TokenDocument carrying .actor
    const actor = doc instanceof Actor ? doc : (doc as unknown as { actor?: unknown } | null)?.actor;
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid's Actor is narrowed by instanceof; the system's document type is not surfaced on it
    return actor instanceof Actor ? (actor as unknown as WH40KBaseActorDocument) : null;
}

/**
 * The opponent rolls the opposing test (#787): through its own roll dialog, the
 * card titled after the test and routed through {@link OpposedResponseActionData}.
 * Only the opponent's owners and the GM may answer, and only once.
 * @param prompt  The contest being answered.
 * @param test    The test to roll: the prompt's, or the one the GM picked on it.
 */
export async function answerOpposedPrompt(prompt: OpposedPromptContext, opposing: OpposingTest): Promise<void> {
    const opponent = await opponentOf(prompt);
    if (opponent === null) {
        ui.notifications.warn(t('WH40K.OpposedTest.NoOpponent'));
        return;
    }
    if (!game.user.isGM && !opponent.isOwner) {
        ui.notifications.warn(t('WH40K.OpposedTest.NotYours', { opponent: opponent.name }));
        return;
    }
    if (findOpposedOutcome(prompt.opposedId) !== null) {
        ui.notifications.warn(t('WH40K.OpposedTest.AlreadyAnswered'));
        return;
    }
    const instance = new OpposedResponseActionData(prompt, opposing);
    const label = t('WH40K.OpposedTest.ResponseTitle', { test: opposingTestLabel(opposing) });
    if (opposing.kind === 'characteristic') {
        opponent.rollCharacteristicTest(opposing.key, { label, instance, sourcedModifiers: { bucket: 'opposed-test', components: [] } });
        return;
    }
    if (canRollSkill(opponent)) await opponent.rollSkill(opposing.key, undefined, { instance, label });
}

/**
 * Wire a rendered opposed-test prompt (#787): the Roll button for the opponent's
 * owners and the GM, and the opposing-test picker for the GM only. A prompt already
 * answered renders closed.
 * @param html     The rendered message.
 * @param message  The message, read for its prompt flag.
 */
export function wireOpposedPrompt(html: HTMLElement, message: object): void {
    const prompt = readOpposedPrompt(messageSystemFlag(message, OPPOSED_PROMPT_FLAG));
    if (prompt === null) return;
    const picker = html.querySelector<HTMLSelectElement>('select[data-opposed-test-select]');
    // Only the GM changes the opposing test; the opponent's owner rolls the one named.
    if (picker !== null && !game.user.isGM) picker.closest('[data-opposed-test-picker]')?.remove();
    if (findOpposedOutcome(prompt.opposedId) !== null) {
        closeOpposedPrompt(html, prompt.opposedId, t('WH40K.OpposedTest.AlreadyAnswered'));
        return;
    }
    html.querySelectorAll<HTMLButtonElement>('.roll-control__opposed-respond').forEach((button) => {
        onClickOnce(button, async (event: Event) => {
            event.preventDefault();
            const picked = picker?.isConnected === true ? decodeOpposingTest(picker.value) : null;
            await answerOpposedPrompt(prompt, picked ?? prompt.test);
        });
    });
}

/** What the chat log hands an opposed-test result to: the client holding the first test. */
interface OpposedTestHolder {
    getActionData: (id: string | undefined) => ActionData | null;
}

/**
 * Decide the contest this client posted, once the opponent's result arrives (#787),
 * and re-render its card with the verdict. Every other client holds no ActionData
 * for it and ignores the result.
 * @param holder   The action manager that stored the first test.
 * @param outcome  The opponent's result.
 */
export async function applyOpposedOutcome(holder: OpposedTestHolder, outcome: OpposedOutcome): Promise<void> {
    const actionData = holder.getActionData(outcome.opposedId);
    if (actionData?.opposed?.status !== 'pending') return;
    actionData.resolveOpposedTest(outcome);
    await rerenderActionDataInChat(actionData);
}

/**
 * A newly created message, for the opposed tests (#787): tell a prompt's recipients
 * they are asked to roll, and hand a result to the card it answers.
 * @param holder   The action manager that stores this client's tests.
 * @param message  The created message.
 */
export function onOpposedTestMessage(holder: OpposedTestHolder, message: ChatMessage): void {
    const prompt = readOpposedPrompt(message.getFlag(SYSTEM_ID, OPPOSED_PROMPT_FLAG));
    if (prompt !== null && !message.isAuthor && message.whisper.includes(game.user.id)) {
        ui.notifications.info(t('WH40K.OpposedTest.PromptNotice', { initiator: prompt.initiatorName, opponent: prompt.opponentName }));
    }
    const outcome = readOpposedOutcome(message.getFlag(SYSTEM_ID, OPPOSED_OUTCOME_FLAG));
    if (outcome === null) return;
    for (const element of document.querySelectorAll<HTMLElement>(`[data-opposed-prompt="${CSS.escape(outcome.opposedId)}"]`)) {
        closeOpposedPrompt(element, outcome.opposedId, t('WH40K.OpposedTest.AlreadyAnswered'));
    }
    void applyOpposedOutcome(holder, outcome);
}
