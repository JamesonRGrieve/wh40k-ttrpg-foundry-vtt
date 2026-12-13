/**
 * @file The opponent's test in an opposed skill or characteristic test (#787).
 *
 * Rolled through the opponent's own roll pipeline — the unified roll dialog, every
 * situational and condition modifier as a sourced row on the card — and then
 * handed back: the card says whose contest it answers and carries the result as a
 * flag, which the client that posted the first test applies (`basic-action-manager`).
 */

import { t } from '../i18n/t.ts';
import type { OpposingTest } from '../rules/opposed-test.ts';
import { SimpleSkillData } from './action-data.ts';
import { OPPOSED_OUTCOME_FLAG, type OpposedOutcome, type OpposedPromptContext, opposingTestLabel, tieBreakBonus } from './opposed-test-flow.ts';

export class OpposedResponseActionData extends SimpleSkillData {
    readonly prompt: OpposedPromptContext;
    /** The test rolled: the prompt's, or the one the GM picked on it. */
    readonly test: OpposingTest;
    /** The result, once the test has resolved. */
    outcome: OpposedOutcome | null = null;

    constructor(prompt: OpposedPromptContext, test: OpposingTest) {
        super();
        this.prompt = prompt;
        this.test = test;
    }

    /** State whose contest this answers and flag the result for the client holding the first test. */
    override async descriptionText(): Promise<void> {
        await super.descriptionText();
        const rollData = this.rollData;
        const actor = rollData.sourceActor;
        const outcome: OpposedOutcome = {
            opposedId: this.prompt.opposedId,
            opponentName: actor?.name ?? this.prompt.opponentName,
            testLabel: opposingTestLabel(this.test),
            success: rollData.success,
            dos: rollData.dos,
            dof: rollData.dof,
            charBonus: tieBreakBonus(rollData),
            roll: rollData.roll?.total ?? 0,
        };
        this.outcome = outcome;
        this.chatFlags = { ...this.chatFlags, [OPPOSED_OUTCOME_FLAG]: outcome };
        this.addEffect(
            t('WH40K.OpposedTest.EffectTitle'),
            t('WH40K.OpposedTest.Answered', { initiator: this.prompt.initiatorName, test: this.prompt.initiatorTest }),
        );
    }
}
