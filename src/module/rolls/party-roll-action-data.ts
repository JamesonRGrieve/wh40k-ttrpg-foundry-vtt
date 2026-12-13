/**
 * @file One character's row of a GM party roll (#785).
 *
 * Rolled through the character's own roll dialog, so every situational and condition
 * modifier applies as on any test, with the GM's difficulty preset. Instead of posting
 * a card, the result fills the character's row on the party card.
 */

import type { PartyRollResult } from '../rules/party-roll.ts';
import { SimpleSkillData } from './action-data.ts';
import { submitPartyRollResult } from './party-roll-flow.ts';

export class PartyRollRowActionData extends SimpleSkillData {
    readonly partyId: string;
    /** The row's character: the token actor's UUID for an unlinked token. */
    readonly actorUuid: string;

    constructor(partyId: string, actorUuid: string, difficulty: string) {
        super();
        this.partyId = partyId;
        this.actorUuid = actorUuid;
        this.presetDifficulty = difficulty;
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

    /** Fill the row on the party card; no card of its own. */
    override async sendSimpleTestToChat(): Promise<void> {
        await submitPartyRollResult(this.partyId, this.actorUuid, this.partyRollResult());
    }
}
