/**
 * @file Pure view model for the card listing what a hit's tests did to its target (#769):
 * each test a weapon quality or a Critical Damage row demanded, printed as base ± every
 * provenance row = target against the d100, and what landed — the condition for its
 * duration, Fatigue, the extra damage, the characteristic damage, the table to roll — or
 * that the test waits for the end of the target's turn. Reads no Foundry globals: the
 * words come through the injected labels, so the card, its story and its tests share it.
 */

import { pluralKey } from '../../i18n/plural.ts';
import type { HitTestComponentSource, HitTestResult } from '../../rules/hit-test.ts';
import type { I18nKey } from '../../types/i18n-keys';
import type { GrenadeLabels } from './grenade-throw-view.ts';

/** How a test came out: the consequence landed, the target resisted, or it waits for the end of the turn. */
export type HitTestOutcome = 'suffers' | 'resisted' | 'pending';

/** One provenance row of a test, with its payload for the shared wh40k-tooltip "modifier" type. */
interface HitTestComponentRow {
    label: string;
    value: number;
    tooltipData: string;
}

/** One test as the card renders it. */
export interface HitTestResultRow {
    /** The row's place on the card; the GM's re-roll and override name it. */
    index: number;
    /** What demanded the test: "Toxic (2)", "Critical Damage: Energy, Body (5)". */
    source: string;
    outcome: HitTestOutcome;
    outcomeLabel: string;
    test: { label: string; base: number; roll: number; target: number; degreesLabel: string; components: HitTestComponentRow[] } | null;
    /** What landed, joined: "Stunned for 3 rounds; 1 level of Fatigue"; '' when nothing did. */
    effectLabel: string;
    /** Whether the GM overrode the test's outcome. */
    overridden: boolean;
}

/** The card's render context. */
export interface HitTestResultsCard {
    target: string;
    rows: HitTestResultRow[];
}

/** One test as the card reads it: where it came from, how it was tested, and what it did. */
export interface HitTestCardEntry {
    source: string;
    characteristic: string;
    /** The resolved result; null while the test waits for the end of the target's turn. */
    result: HitTestResult | null;
    overridden: boolean;
    /** The display name of the table a failure rolls on, and what it gave; '' for none. */
    tableName: string;
    tableResult: string;
}

const OUTCOME_LABEL_KEYS: Readonly<Record<HitTestOutcome, I18nKey>> = {
    suffers: 'WH40K.HitTest.Outcome.Suffers',
    resisted: 'WH40K.HitTest.Outcome.Resisted',
    pending: 'WH40K.HitTest.Outcome.Pending',
};

const COMPONENT_LABEL_KEYS: Readonly<Record<HitTestComponentSource, I18nKey>> = {
    difficulty: 'WH40K.HitTest.Component.Difficulty',
    level: 'WH40K.HitTest.Component.Level',
    damage: 'WH40K.HitTest.Component.Damage',
    armour: 'WH40K.HitTest.Component.Armour',
    attackDegree: 'WH40K.HitTest.Component.AttackDegree',
};

/** How the test came out. */
export function hitTestOutcome(result: HitTestResult | null): HitTestOutcome {
    if (result === null) return 'pending';
    return result.suffers ? 'suffers' : 'resisted';
}

/** The condition that landed, with its duration. */
function conditionPart(result: HitTestResult, conditionName: string, labels: GrenadeLabels): string {
    if (result.condition === '') return '';
    if (result.rounds !== null)
        return labels.localize(pluralKey('WH40K.GrenadeRider.ConditionRounds', result.rounds, labels.lang), {
            condition: conditionName,
            rounds: result.rounds,
        });
    if (result.untilEncounterEnd) return labels.localize('WH40K.GrenadeRider.ConditionEncounter', { condition: conditionName });
    return conditionName;
}

/** Everything that landed on the target, as the card states it; '' when nothing did. */
function effectLabel(entry: HitTestCardEntry, conditionName: string, labels: GrenadeLabels): string {
    const { result } = entry;
    if (!result?.suffers) return '';
    const damage = result.failDamage;
    const characteristicDamage = result.characteristicDamage;
    const parts = [
        conditionPart(result, conditionName, labels),
        result.fatigue > 0 ? labels.localize(pluralKey('WH40K.HitTest.Fatigue', result.fatigue, labels.lang), { levels: result.fatigue }) : '',
        damage === null ? '' : labels.localize('WH40K.HitTest.FailDamage', { amount: damage.amount }),
        characteristicDamage === null
            ? ''
            : labels.localize('WH40K.GrenadeRider.CharacteristicDamage', {
                  amount: characteristicDamage.amount,
                  characteristic: labels.characteristic(characteristicDamage.characteristic),
              }),
        entry.tableName === '' ? '' : labels.localize('WH40K.HitTest.TableResult', { table: entry.tableName, result: entry.tableResult }),
    ];
    return parts.filter((part) => part !== '').join('; ');
}

/** The test's formula rows, or null when nothing was rolled. */
function testRows(entry: HitTestCardEntry, labels: GrenadeLabels): HitTestResultRow['test'] {
    const test = entry.result?.test ?? null;
    if (test === null) return null;
    return {
        label: labels.localize('WH40K.GrenadeRider.TestLabel', { characteristic: labels.characteristic(entry.characteristic) }),
        base: test.base,
        roll: test.roll,
        target: test.target,
        degreesLabel: test.passed ? '' : labels.localize('WH40K.GrenadeRider.DegreesOfFailure', { degrees: test.degreesOfFailure }),
        components: test.components.map((component) => {
            const label = labels.localize(COMPONENT_LABEL_KEYS[component.source]);
            return { label, value: component.value, tooltipData: JSON.stringify({ source: component.source, label, value: component.value }) };
        }),
    };
}

/**
 * The results card for the tests a hit demanded of `target`.
 *
 * @param target        The struck creature's name.
 * @param entries       Each test, in the order the hit demanded them.
 * @param conditionName The display name of a condition registry id.
 * @param labels        The langpack and characteristic names.
 */
export function buildHitTestResultsCard(
    target: string,
    entries: readonly HitTestCardEntry[],
    conditionName: (id: string) => string,
    labels: GrenadeLabels,
): HitTestResultsCard {
    return {
        target,
        rows: entries.map((entry, index) => {
            const outcome = hitTestOutcome(entry.result);
            const condition = entry.result?.condition ?? '';
            return {
                index,
                source: entry.source,
                outcome,
                outcomeLabel: labels.localize(OUTCOME_LABEL_KEYS[outcome]),
                test: testRows(entry, labels),
                effectLabel: effectLabel(entry, condition === '' ? '' : conditionName(condition), labels),
                overridden: entry.overridden,
            };
        }),
    };
}
