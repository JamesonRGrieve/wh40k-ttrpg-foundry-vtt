/**
 * @file A test another module asked for (Monk's TokenBar), rolled through the actor's
 * own roll dialog or, when the request is to be rolled at once, with that dialog's
 * defaults. Either way every situational and condition modifier applies. The result
 * goes back to the asker; no card is posted.
 */

import { t } from '../i18n/t.ts';
import type { RequestedTest } from '../rules/requested-test.ts';
import { SimpleSkillData } from './action-data.ts';
import { tieBreakBonus } from './opposed-test-flow.ts';
import { isD100Success, resolveDegreesMethod } from './roll-helpers.ts';

/** The evaluated d100 and what it was rolled for; null when nothing was rolled. */
export type RequestedTestResult = { readonly roll: Roll; readonly test: RequestedTest } | null;

export class RequestedTestActionData extends SimpleSkillData {
    #onResult: ((result: RequestedTestResult) => void) | null;

    /**
     * @param immediate  Roll at once with the dialog's defaults, without showing it.
     * @param onResult   Told the result once. A closed dialog tells nothing, so the asker's button stays.
     */
    constructor(immediate: boolean, onResult: (result: RequestedTestResult) => void) {
        super();
        this.#onResult = onResult;
        if (immediate) this.skipPrompt = () => this.#answer(null);
    }

    #answer(result: RequestedTestResult): void {
        const onResult = this.#onResult;
        this.#onResult = null;
        onResult?.(result);
    }

    /** The test as rolled: its target with every named part, and what the tie-break reads. */
    requestedTest(): RequestedTest {
        const rollData = this.rollData;
        rollData.buildModifierSources();
        const target = rollData.modifiedTarget;
        return {
            target,
            base: rollData.baseTarget,
            parts: rollData.modifierSources.map(({ label, value }) => ({ label, value })),
            autoFail: !rollData.success && isD100Success(rollData.roll?.total ?? 0, target),
            degreesMethod: resolveDegreesMethod(rollData.gameSystemId),
            charBonus: tieBreakBonus(rollData),
        };
    }

    /** Hand the result to the asker; no card of its own. */
    override async sendSimpleTestToChat(): Promise<void> {
        const roll = this.rollData.roll;
        if (this.rollData.isTargetOnly === true || roll === null) {
            ui.notifications.warn(t('WH40K.RequestedTest.EnterRoll'));
            return Promise.resolve();
        }
        this.#answer({ roll, test: this.requestedTest() });
        return Promise.resolve();
    }
}
