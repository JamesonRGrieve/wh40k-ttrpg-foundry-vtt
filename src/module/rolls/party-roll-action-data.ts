/**
 * @file One character's row of a GM party roll (#785).
 *
 * Rolled through the character's own roll dialog, so every situational and condition
 * modifier applies as on any test, with the GM's difficulty preset. Instead of posting
 * a card, the result fills the character's row on the party card. A hidden roll is not
 * rolled here at all: the row's target goes to the GM's client, which rolls it.
 */

import { t } from '../i18n/t.ts';
import type { PartyRollResult } from '../rules/party-roll.ts';
import { SimpleSkillData } from './action-data.ts';
import { type HiddenPartyTest, submitHiddenPartyTest, submitPartyRollResult } from './party-roll-flow.ts';
import { isD100Success, resolveDegreesMethod } from './roll-helpers.ts';

export class PartyRollRowActionData extends SimpleSkillData {
    readonly partyId: string;
    /** The row's character: the token actor's UUID for an unlinked token. */
    readonly actorUuid: string;

    /** Whether the GM's client rolls this row, and nobody else learns the result. */
    readonly hidden: boolean;

    constructor(partyId: string, actorUuid: string, difficulty: string, hidden: boolean) {
        super();
        this.partyId = partyId;
        this.actorUuid = actorUuid;
        this.presetDifficulty = difficulty;
        this.hidden = hidden;
    }

    /** The row's result, as the card shows it: the printed degrees and every modifier with its source. */
    partyRollResult(): PartyRollResult {
        const rollData = this.rollData;
        rollData.buildModifierSources();
        const degrees = rollData.printedDegrees;
        return {
            roll: rollData.roll?.total ?? 0,
            target: rollData.modifiedTarget,
            success: rollData.success,
            dos: degrees.dos,
            dof: degrees.dof,
            base: rollData.baseTarget,
            components: rollData.modifierSources.map((component) => ({ label: component.label, value: component.value, source: component.source })),
        };
    }

    /**
     * A hidden row rolls no die on this client. `success` stands only for "no condition
     * fails this test" until the row is sent.
     */
    override async calculateSuccessOrFailure(): Promise<void> {
        if (!this.hidden) {
            await super.calculateSuccessOrFailure();
            return;
        }
        this.rollData.success = true;
        this.rollData.dos = 0;
        this.rollData.dof = 0;
        this.applyConditionOutcomeRules();
    }

    /** What the GM's client needs to roll the row. */
    hiddenTest(): HiddenPartyTest {
        const rollData = this.rollData;
        rollData.buildModifierSources();
        const entered = rollData.roll?.total ?? null;
        return {
            target: rollData.modifiedTarget,
            base: rollData.baseTarget,
            components: rollData.modifierSources.map(({ label, value, source }) => ({ label, value, source })),
            degreesMethod: resolveDegreesMethod(rollData.gameSystemId),
            keepMode: rollData.keepMode,
            autoFail: !rollData.success && (entered === null || isD100Success(entered, rollData.modifiedTarget)),
            entered,
        };
    }

    /** Fill the row on the party card; no card of its own. */
    override async sendSimpleTestToChat(): Promise<void> {
        // Posting only the target rolls nothing, so there is no result to fill the row with.
        if (this.rollData.isTargetOnly === true) {
            ui.notifications.warn(t('WH40K.PartyRoll.EnterRoll'));
            return;
        }
        if (this.hidden) {
            const request = this.hiddenTest();
            // The dialog plays a passed Dodge's or Parry's cue next, for every client.
            this.rollData.success = false;
            await submitHiddenPartyTest(this.partyId, this.actorUuid, request);
            return;
        }
        await submitPartyRollResult(this.partyId, this.actorUuid, this.partyRollResult());
    }
}
