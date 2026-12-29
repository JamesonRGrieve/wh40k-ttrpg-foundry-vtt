/**
 * @file Pure view model for the card listing the round's self-repair tests: Regeneration at
 * the start of a creature's turn, Reanimation for every downed creature at the end of the
 * round. Each test prints as base ± difficulty = target against the d100, with what it did.
 * Reads no Foundry globals: the words come through the injected labels.
 */

import type { RecoveryKind, RecoveryTestResult } from '../../rules/recovery.ts';
import type { I18nKey } from '../../types/i18n-keys';
import type { GrenadeLabels } from './grenade-throw-view.ts';

/** One test as the card reads it. */
export interface RecoveryCardEntry {
    creature: string;
    trait: string;
    kind: RecoveryKind;
    characteristic: string;
    result: RecoveryTestResult;
    /** Wounds or Magnitude regained. */
    regained: number;
    horde: boolean;
    overridden: boolean;
}

/** How a test came out. */
export type RecoveryOutcome = 'recovers' | 'fails' | 'over';

/** One test as the card renders it. */
export interface RecoveryCardRow {
    index: number;
    creature: string;
    trait: string;
    outcome: RecoveryOutcome;
    outcomeLabel: string;
    effectLabel: string;
    overridden: boolean;
    test: {
        label: string;
        base: number;
        roll: number;
        target: number;
        degreesLabel: string;
        components: Array<{ label: string; value: number; tooltipData: string }>;
    } | null;
}

/** The card's render context. */
export interface RecoveryCard {
    title: string;
    rows: RecoveryCardRow[];
}

const OUTCOME_KEYS: Readonly<Record<RecoveryOutcome, I18nKey>> = {
    recovers: 'WH40K.Recovery.Outcome.Recovers',
    fails: 'WH40K.Recovery.Outcome.Fails',
    over: 'WH40K.Recovery.Outcome.Over',
};

/** What the test did, in words. */
function effectLabel(entry: RecoveryCardEntry, outcome: RecoveryOutcome, labels: GrenadeLabels): string {
    if (outcome === 'over') return labels.localize('WH40K.Recovery.Effect.Over');
    if (outcome === 'fails') return entry.kind === 'reanimation' ? labels.localize('WH40K.Recovery.Effect.StaysDown') : '';
    if (entry.horde) return labels.localize('WH40K.Recovery.Effect.Magnitude', { amount: entry.regained });
    const key = entry.kind === 'reanimation' ? 'WH40K.Recovery.Effect.StandsUp' : 'WH40K.Recovery.Effect.Heals';
    return labels.localize(key, { amount: entry.regained });
}

/** How the test came out. */
export function recoveryOutcome(result: RecoveryTestResult): RecoveryOutcome {
    if (result.passed) return 'recovers';
    return result.over ? 'over' : 'fails';
}

/** The test's formula, or null when the GM ruled the outcome without a roll. */
function testRows(entry: RecoveryCardEntry, labels: GrenadeLabels): RecoveryCardRow['test'] {
    const { base, modifier, target, roll, passed, degreesOfFailure } = entry.result;
    if (roll === null) return null;
    const label = labels.localize('WH40K.HitTest.Component.Difficulty');
    return {
        label: labels.localize('WH40K.GrenadeRider.TestLabel', { characteristic: labels.characteristic(entry.characteristic) }),
        base,
        roll,
        target,
        degreesLabel: passed ? '' : labels.localize('WH40K.GrenadeRider.DegreesOfFailure', { degrees: degreesOfFailure }),
        components: modifier === 0 ? [] : [{ label, value: modifier, tooltipData: JSON.stringify({ source: entry.trait, label, value: modifier }) }],
    };
}

/** The card for the tests of one kind made together. */
export function buildRecoveryCard(entries: readonly RecoveryCardEntry[], labels: GrenadeLabels): RecoveryCard {
    const reanimation = entries.some((entry) => entry.kind === 'reanimation');
    return {
        title: labels.localize(reanimation ? 'WH40K.Recovery.Title.Reanimation' : 'WH40K.Recovery.Title.Regeneration'),
        rows: entries.map((entry, index) => {
            const outcome = recoveryOutcome(entry.result);
            return {
                index,
                creature: entry.creature,
                trait: entry.trait,
                outcome,
                outcomeLabel: labels.localize(OUTCOME_KEYS[outcome]),
                effectLabel: effectLabel(entry, outcome, labels),
                overridden: entry.overridden,
                test: testRows(entry, labels),
            };
        }),
    };
}
