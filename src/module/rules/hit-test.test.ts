import { describe, expect, it } from 'vitest';
import {
    durationRounds,
    type HitTestData,
    type HitTestHit,
    type HitTestInput,
    hitTestApplies,
    hitTestComponents,
    hitTestDealsCharacteristicDamage,
    hitTestFromRaw,
    hitTestHasTest,
    hitTestIsResolvable,
    hitTestRollsDuration,
    noHitTest,
    parseHitTestSource,
    resolveHitTest,
    scoreD100Test,
    serializeHitTestSource,
} from './hit-test.ts';

/**
 * The tests a hit demands of its target (#769): a weapon quality's or a Critical Damage
 * row's test, its modifier and its consequence, all pack data. The shapes below are the
 * ones the books print, written as the packs author them: a Toughness test at −10 per
 * quality level with Stunned per degree, one at −5 per damage point, one at +10 per
 * armour point with Stunned for half the damage, an Agility test whose failure
 * immobilises, a test with extra damage that ignores armour and Toughness.
 */

function test(overrides: Partial<HitTestData>): HitTestData {
    return hitTestFromRaw(overrides);
}

const HIT: HitTestHit = { level: 0, damageSuffered: 0, armour: 0, strengthBonus: 3, attackDegrees: 0 };

function input(data: HitTestData, overrides: Partial<HitTestInput> = {}): HitTestInput {
    return {
        test: data,
        hit: HIT,
        characteristic: 40,
        roll: null,
        rolledRounds: null,
        rolledFailDamage: null,
        rolledCharacteristicDamage: null,
        ...overrides,
    };
}

/** A Toughness test at −10 per level; Stunned 1 round per degree of failure. */
const PER_LEVEL_STUN = test({
    characteristic: 'toughness',
    modifierPerLevel: -10,
    condition: 'stunned',
    duration: { kind: 'degreesOfFailure', base: 0, formula: '' },
});

describe('hitTestFromRaw', () => {
    it('fills every field a raw payload leaves out', () => {
        expect(hitTestFromRaw({})).toEqual(noHitTest());
        expect(hitTestFromRaw(null)).toEqual(noHitTest());
        expect(hitTestFromRaw('toxic')).toEqual(noHitTest());
    });

    it('merges the nested blocks over their defaults', () => {
        const merged = hitTestFromRaw({ characteristic: 'agility', failDamage: { formula: '1d10' }, duration: { kind: 'roll' } });
        expect(merged.characteristic).toBe('agility');
        expect(merged.failDamage).toEqual({ formula: '1d10', damageType: '', ignoresArmour: false, ignoresToughness: false });
        expect(merged.duration).toEqual({ kind: 'roll', base: 0, formula: '', divisor: 1, round: 'up' });
    });
});

describe('the hit test source on the damage card (serializeHitTestSource / parseHitTestSource)', () => {
    it("round-trips a hit's qualities and line through the Assign button's attribute", () => {
        const source = {
            qualities: [
                { identifier: 'concussive', name: 'Concussive', level: 1 },
                { identifier: 'toxic', name: 'Toxic', level: 0 },
            ],
            weaponLine: 'dh2',
        };
        expect(parseHitTestSource(serializeHitTestSource(source))).toEqual(source);
    });

    it('reads a missing, malformed or partial attribute as no qualities', () => {
        const none = { qualities: [], weaponLine: '' };
        expect(parseHitTestSource(undefined)).toEqual(none);
        expect(parseHitTestSource('')).toEqual(none);
        expect(parseHitTestSource('{not json')).toEqual(none);
        expect(parseHitTestSource('"toxic"')).toEqual(none);
        expect(parseHitTestSource(JSON.stringify({ qualities: [{ name: 'Toxic' }, { identifier: 'toxic', name: 'Toxic' }, 7] }))).toEqual({
            qualities: [{ identifier: 'toxic', name: 'Toxic', level: 0 }],
            weaponLine: '',
        });
    });
});

describe('predicates', () => {
    it('an empty test has no test and nothing to resolve', () => {
        expect(hitTestHasTest(noHitTest())).toBe(false);
        expect(hitTestIsResolvable(noHitTest())).toBe(false);
    });

    it('a consequence with no test still resolves (a condition the hit always applies)', () => {
        const always = test({ condition: 'prone', damageThreshold: 'strengthBonus' });
        expect(hitTestHasTest(always)).toBe(false);
        expect(hitTestIsResolvable(always)).toBe(true);
    });

    it('each consequence makes a test resolvable', () => {
        expect(hitTestIsResolvable(test({ failDamage: { formula: '1d10', damageType: '', ignoresArmour: false, ignoresToughness: false } }))).toBe(true);
        expect(hitTestIsResolvable(test({ fatigue: 1 }))).toBe(true);
        expect(hitTestIsResolvable(test({ effectTable: 'Compendium.x.y.RollTable.z' }))).toBe(true);
        expect(hitTestIsResolvable(test({ characteristicDamage: { characteristic: 'toughness', formula: '1d5', perDegree: 0 } }))).toBe(true);
    });

    it('rolls a duration only for a condition with a roll formula', () => {
        expect(hitTestRollsDuration(test({ condition: 'stunned', duration: { kind: 'roll', base: 0, formula: '1d5' } }))).toBe(true);
        expect(hitTestRollsDuration(test({ duration: { kind: 'roll', base: 0, formula: '1d5' } }))).toBe(false);
        expect(hitTestRollsDuration(test({ condition: 'stunned', duration: { kind: 'roll', base: 0, formula: '' } }))).toBe(false);
    });

    it('deals characteristic damage only with both a characteristic and a formula', () => {
        expect(hitTestDealsCharacteristicDamage(test({ characteristicDamage: { characteristic: 'toughness', formula: '', perDegree: 1 } }))).toBe(false);
        expect(hitTestDealsCharacteristicDamage(test({ characteristicDamage: { characteristic: 'toughness', formula: '1d5', perDegree: 0 } }))).toBe(true);
    });
});

describe('hitTestApplies (the damage gate)', () => {
    it('an ungated test applies to any hit', () => {
        expect(hitTestApplies(PER_LEVEL_STUN, { damageSuffered: 0, strengthBonus: 3 })).toBe(true);
    });

    it('"any" needs at least 1 damage after soak', () => {
        const gated = test({ damageThreshold: 'any' });
        expect(hitTestApplies(gated, { damageSuffered: 0, strengthBonus: 3 })).toBe(false);
        expect(hitTestApplies(gated, { damageSuffered: 1, strengthBonus: 3 })).toBe(true);
    });

    it('"strengthBonus" needs more damage than the target\'s Strength Bonus', () => {
        const gated = test({ damageThreshold: 'strengthBonus' });
        expect(hitTestApplies(gated, { damageSuffered: 3, strengthBonus: 3 })).toBe(false);
        expect(hitTestApplies(gated, { damageSuffered: 4, strengthBonus: 3 })).toBe(true);
    });
});

describe('hitTestComponents (provenance rows)', () => {
    it('scales the per-level modifier by the quality level', () => {
        expect(hitTestComponents(PER_LEVEL_STUN, { ...HIT, level: 2 })).toEqual([{ source: 'level', value: -20 }]);
    });

    it('scales per damage point and per armour point, and keeps the flat difficulty', () => {
        const data = test({ characteristic: 'toughness', modifier: 10, modifierPerDamage: -5, modifierPerArmour: 10 });
        expect(hitTestComponents(data, { ...HIT, damageSuffered: 4, armour: 3 })).toEqual([
            { source: 'difficulty', value: 10 },
            { source: 'damage', value: -20 },
            { source: 'armour', value: 30 },
        ]);
    });

    it('scales per degree of success the attack scored', () => {
        const data = test({ characteristic: 'toughness', modifierPerAttackDegree: -10 });
        expect(hitTestComponents(data, { ...HIT, attackDegrees: 3 })).toEqual([{ source: 'attackDegree', value: -30 }]);
    });

    it('drops zero rows, so a Challenging (+0) test prints none', () => {
        expect(hitTestComponents(test({ characteristic: 'toughness' }), HIT)).toEqual([]);
    });
});

describe('scoreD100Test', () => {
    it('sums the rows into the target and counts degrees of failure', () => {
        const scored = scoreD100Test(40, [{ source: 'level', value: -20 }], 45);
        expect(scored.target).toBe(20);
        expect(scored.passed).toBe(false);
        expect(scored.degreesOfFailure).toBe(3);
    });

    it('a pass carries no degrees of failure', () => {
        expect(scoreD100Test(40, [], 12)).toMatchObject({ passed: true, degreesOfFailure: 0 });
    });

    it('a narrow failure still counts one degree', () => {
        expect(scoreD100Test(40, [], 41).degreesOfFailure).toBeGreaterThanOrEqual(1);
    });
});

describe('durationRounds', () => {
    it('adds the degrees to the base', () => {
        expect(durationRounds({ kind: 'degreesOfFailure', base: 1, formula: '' }, 3, null)).toBe(4);
    });

    it('divides the degrees, rounding up by default and down when asked', () => {
        expect(durationRounds({ kind: 'degreesOfFailure', base: 0, formula: '', divisor: 2 }, 3, null)).toBe(2);
        expect(durationRounds({ kind: 'degreesOfFailure', base: 0, formula: '', divisor: 2, round: 'down' }, 3, null)).toBe(1);
    });

    it('divides the damage suffered for a damage-based duration', () => {
        expect(durationRounds({ kind: 'damageSuffered', base: 0, formula: '', divisor: 2, round: 'down' }, 0, null, 7)).toBe(3);
    });

    it('takes the rolled rounds for a rolled duration, and none for the encounter', () => {
        expect(durationRounds({ kind: 'roll', base: 0, formula: '1d5' }, 0, 4)).toBe(4);
        expect(durationRounds({ kind: 'encounter', base: 0, formula: '' }, 2, null)).toBeNull();
    });
});

describe('resolveHitTest', () => {
    it('a failed per-level test stuns for a round per degree', () => {
        const result = resolveHitTest(input(PER_LEVEL_STUN, { hit: { ...HIT, level: 2 }, roll: 45 }));
        expect(result.suffers).toBe(true);
        expect(result.test?.target).toBe(20);
        expect(result.condition).toBe('stunned');
        expect(result.rounds).toBe(3);
    });

    it('a passed test lands nothing', () => {
        const result = resolveHitTest(input(PER_LEVEL_STUN, { hit: { ...HIT, level: 1 }, roll: 10 }));
        expect(result).toMatchObject({ suffers: false, rounds: null, failDamage: null, fatigue: 0, effectTable: '' });
    });

    it('a consequence with no test always lands', () => {
        const result = resolveHitTest(input(test({ condition: 'prone' })));
        expect(result.test).toBeNull();
        expect(result.suffers).toBe(true);
        expect(result.condition).toBe('prone');
    });

    it("a failure deals its rolled extra damage with the test's armour and Toughness flags", () => {
        const toxic = test({
            characteristic: 'toughness',
            modifierPerDamage: -5,
            failDamage: { formula: '1d10', damageType: 'impact', ignoresArmour: true, ignoresToughness: true },
        });
        const result = resolveHitTest(input(toxic, { hit: { ...HIT, damageSuffered: 4 }, roll: 30, rolledFailDamage: 7 }));
        expect(result.test?.target).toBe(20);
        expect(result.failDamage).toEqual({ amount: 7, damageType: 'impact', ignoresArmour: true, ignoresToughness: true });
    });

    it('a failure adds its Fatigue and halves the degrees into Stunned rounds', () => {
        const shock = test({
            characteristic: 'toughness',
            condition: 'stunned',
            fatigue: 1,
            duration: { kind: 'degreesOfFailure', base: 0, formula: '', divisor: 2 },
        });
        const result = resolveHitTest(input(shock, { roll: 75 }));
        expect(result.fatigue).toBe(1);
        expect(result.rounds).toBe(Math.ceil((result.test?.degreesOfFailure ?? 0) / 2));
    });

    it('adds per-degree characteristic damage to the rolled amount', () => {
        const data = test({ characteristic: 'toughness', characteristicDamage: { characteristic: 'toughness', formula: '1d5', perDegree: 1 } });
        const result = resolveHitTest(input(data, { roll: 65, rolledCharacteristicDamage: 2 }));
        expect(result.characteristicDamage).toEqual({ characteristic: 'toughness', amount: 2 + (result.test?.degreesOfFailure ?? 0) });
    });

    it('names the effect table only on a failure', () => {
        const data = test({ characteristic: 'toughness', effectTable: 'Compendium.x.y.RollTable.z' });
        expect(resolveHitTest(input(data, { roll: 90 })).effectTable).toBe('Compendium.x.y.RollTable.z');
        expect(resolveHitTest(input(data, { roll: 5 })).effectTable).toBe('');
    });

    it("the GM's ruling replaces the roll: a pass lands nothing, a failure counts one degree", () => {
        const passed = resolveHitTest(input(PER_LEVEL_STUN, { roll: 99, forced: false }));
        expect(passed.suffers).toBe(false);
        expect(passed.test).toBeNull();
        const failed = resolveHitTest(input(PER_LEVEL_STUN, { roll: 1, forced: true }));
        expect(failed.suffers).toBe(true);
        expect(failed.test).toBeNull();
        expect(failed.rounds).toBe(1);
    });
});
