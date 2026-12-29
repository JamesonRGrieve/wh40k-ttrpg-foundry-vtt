import { describe, expect, it } from 'vitest';
import { computeCharacteristicTotals } from '../data/shared/characteristic-math';
import { getFatigueHalvedCharacteristic } from './fatigue';
import {
    characteristicKeyOf,
    movementAgilityBonus,
    unnaturalBonusOf,
    unnaturalDegrees,
    unnaturalEffects,
    type UnnaturalItem,
    withSheetMultiplier,
} from './unnatural-characteristic';

const trait = (unnatural: '' | 'multiply' | 'add', specialization: string, level = 0): UnnaturalItem => ({
    type: 'trait',
    name: 'Unnatural',
    system: { unnatural, specialization, level },
});

describe('characteristicKeyOf', () => {
    it.each([
        ['Strength', 'strength'],
        ['Strength (+4)', 'strength'],
        ['Toughness (×2)', 'toughness'],
        ['Strength x2', 'strength'],
        ['Weapon Skill (4)', 'weaponSkill'],
        ['', ''],
    ])('reads %s as %s', (text, key) => {
        expect(characteristicKeyOf(text)).toBe(key);
    });
});

describe('unnaturalEffects', () => {
    it('doubles the bonus for an unrated multiplying trait (DH1 / RT / DW)', () => {
        expect(unnaturalEffects([trait('multiply', 'Strength')])).toEqual({ strength: { multiplier: 2, added: 0 } });
    });

    it('raises the multiplier by one for each further selection', () => {
        expect(unnaturalEffects([trait('multiply', 'Strength'), trait('multiply', 'Strength')])['strength']?.multiplier).toBe(3);
    });

    it('adds the level, or the number in the specialization (DH2 / BC / OW)', () => {
        expect(unnaturalEffects([trait('add', 'Toughness', 3)])['toughness']).toEqual({ multiplier: 1, added: 3 });
        expect(unnaturalEffects([trait('add', 'Toughness (4)')])['toughness']).toEqual({ multiplier: 1, added: 4 });
    });

    it('lets the printed sign win over the trait borrowed from another line', () => {
        expect(unnaturalEffects([trait('add', 'Strength (×2)')])['strength']).toEqual({ multiplier: 2, added: 0 });
        expect(unnaturalEffects([trait('multiply', 'Strength (+4)')])['strength']).toEqual({ multiplier: 1, added: 4 });
    });

    it('ignores other items, other traits and an adding trait with no rating', () => {
        expect(
            unnaturalEffects([
                { type: 'talent', system: { unnatural: 'add', specialization: 'Strength', level: 2 } },
                trait('', 'Strength', 2),
                trait('add', 'Strength'),
            ]),
        ).toEqual({});
    });
});

describe('the bonus', () => {
    it('multiplies, then adds', () => {
        expect(unnaturalBonusOf(4, { multiplier: 2, added: 0 })).toBe(8);
        expect(unnaturalBonusOf(4, { multiplier: 1, added: 3 })).toBe(7);
    });

    it('never stacks the sheet multiplier with the trait that states the same thing', () => {
        expect(withSheetMultiplier({ multiplier: 2, added: 0 }, 2)).toEqual({ multiplier: 2, added: 0 });
        expect(withSheetMultiplier(undefined, 0)).toEqual({ multiplier: 1, added: 0 });
        expect(withSheetMultiplier(undefined, 3).multiplier).toBe(3);
    });

    it('reaches the characteristic totals and the fatigue halving', () => {
        expect(computeCharacteristicTotals(45, 0, { multiplier: 2, added: 0 })).toEqual({ total: 45, bonus: 8 });
        expect(computeCharacteristicTotals(41, 0, { multiplier: 1, added: 3 })).toEqual({ total: 41, bonus: 7 });
        expect(getFatigueHalvedCharacteristic(41, 7, { multiplier: 1, added: 3 }, 0, 8)).toEqual({ effectiveValue: 21, effectiveBonus: 5 });
    });

    it('leaves movement on the natural Agility Bonus for a multiplying trait only', () => {
        expect(movementAgilityBonus({ effectiveBonus: 8, unnaturalMultiplier: 2 })).toBe(4);
        expect(movementAgilityBonus({ effectiveBonus: 9, bonusModifier: 1, unnaturalMultiplier: 2 })).toBe(5);
        expect(movementAgilityBonus({ effectiveBonus: 7 })).toBe(7);
    });

    it('grants half an added rating as degrees', () => {
        expect([undefined, 1, 4, 5].map((added) => unnaturalDegrees(added))).toEqual([0, 0, 2, 2]);
    });
});
