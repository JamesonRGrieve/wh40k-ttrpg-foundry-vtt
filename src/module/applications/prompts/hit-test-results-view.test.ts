import { describe, expect, it } from 'vitest';
import { hitTestFromRaw, resolveHitTest } from '../../rules/hit-test.ts';
import type { GrenadeLabels } from './grenade-throw-view.ts';
import { buildHitTestResultsCard, type HitTestCardEntry, hitTestOutcome } from './hit-test-results-view.ts';

/**
 * The card listing what a hit's tests did to its target (#769): each row prints the
 * test's formula with its provenance rows, how it came out, and what landed.
 */

const LABELS: GrenadeLabels = {
    localize: (key, params) => (params === undefined ? key : `${key}${JSON.stringify(params)}`),
    characteristic: (key) => key.toUpperCase(),
    lang: 'en',
};

const STUN = hitTestFromRaw({
    characteristic: 'toughness',
    modifierPerLevel: -10,
    condition: 'stunned',
    fatigue: 1,
    duration: { kind: 'degreesOfFailure', base: 0, formula: '' },
});

function entry(overrides: Partial<HitTestCardEntry>): HitTestCardEntry {
    return { source: 'Concussive (2)', characteristic: 'toughness', result: null, overridden: false, tableName: '', tableResult: '', ...overrides };
}

const failed = resolveHitTest({
    test: STUN,
    hit: { level: 2, damageSuffered: 5, armour: 0, strengthBonus: 3, attackDegrees: 0 },
    characteristic: 40,
    roll: 45,
    rolledRounds: null,
    rolledFailDamage: null,
    rolledCharacteristicDamage: null,
});

describe('hitTestOutcome', () => {
    it('reads pending, suffers and resisted', () => {
        expect(hitTestOutcome(null)).toBe('pending');
        expect(hitTestOutcome(failed)).toBe('suffers');
        expect(hitTestOutcome({ ...failed, suffers: false })).toBe('resisted');
    });
});

describe('buildHitTestResultsCard', () => {
    it('prints a failed test with its formula rows and everything that landed', () => {
        const card = buildHitTestResultsCard('Cultist', [entry({ result: failed })], (id) => `#${id}`, LABELS);
        expect(card.target).toBe('Cultist');
        const [row] = card.rows;
        expect(row).toMatchObject({ index: 0, source: 'Concussive (2)', outcome: 'suffers', overridden: false });
        expect(row?.test).toMatchObject({ base: 40, roll: 45, target: 20 });
        expect(row?.test?.label).toBe('WH40K.GrenadeRider.TestLabel{"characteristic":"TOUGHNESS"}');
        expect(row?.test?.components).toEqual([
            {
                label: 'WH40K.HitTest.Component.Level',
                value: -20,
                tooltipData: JSON.stringify({ source: 'level', label: 'WH40K.HitTest.Component.Level', value: -20 }),
            },
        ]);
        expect(row?.test?.degreesLabel).toBe('WH40K.GrenadeRider.DegreesOfFailure{"degrees":3}');
        expect(row?.effectLabel).toBe(
            'WH40K.GrenadeRider.ConditionRounds.Other{"condition":"#stunned","rounds":3}; WH40K.HitTest.Fatigue.One{"levels":1}',
        );
    });

    it('a resisted test prints its formula and no effect', () => {
        const card = buildHitTestResultsCard('Cultist', [entry({ result: { ...failed, suffers: false } })], (id) => id, LABELS);
        expect(card.rows[0]?.outcomeLabel).toBe('WH40K.HitTest.Outcome.Resisted');
        expect(card.rows[0]?.effectLabel).toBe('');
    });

    it('a test waiting for the end of the turn prints no formula', () => {
        const card = buildHitTestResultsCard('Cultist', [entry({ source: 'Toxic (1)' })], (id) => id, LABELS);
        expect(card.rows[0]).toMatchObject({ outcome: 'pending', test: null, effectLabel: '', outcomeLabel: 'WH40K.HitTest.Outcome.Pending' });
    });

    it('names the extra damage, the characteristic damage and the table roll', () => {
        const result = {
            ...failed,
            condition: '',
            rounds: null,
            fatigue: 0,
            failDamage: { amount: 6, damageType: '', ignoresArmour: true, ignoresToughness: true },
            characteristicDamage: { characteristic: 'toughness', amount: 2 },
        };
        const card = buildHitTestResultsCard('Cultist', [entry({ result, tableName: 'Hallucinogenic', tableResult: 'Bugs' })], (id) => id, LABELS);
        expect(card.rows[0]?.effectLabel).toBe(
            [
                'WH40K.HitTest.FailDamage{"amount":6}',
                'WH40K.GrenadeRider.CharacteristicDamage{"amount":2,"characteristic":"TOUGHNESS"}',
                'WH40K.HitTest.TableResult{"table":"Hallucinogenic","result":"Bugs"}',
            ].join('; '),
        );
    });

    it('a condition lasting the encounter says so, and a GM ruling is marked', () => {
        const result = { ...failed, test: null, rounds: null, untilEncounterEnd: true, fatigue: 0 };
        const card = buildHitTestResultsCard('Cultist', [entry({ result, overridden: true })], (id) => id, LABELS);
        expect(card.rows[0]?.effectLabel).toBe('WH40K.GrenadeRider.ConditionEncounter{"condition":"stunned"}');
        expect(card.rows[0]?.overridden).toBe(true);
        expect(card.rows[0]?.test).toBeNull();
    });
});
