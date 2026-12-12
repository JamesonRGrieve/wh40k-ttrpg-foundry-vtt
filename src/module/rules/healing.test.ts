import { describe, expect, it } from 'vitest';
import {
    DAMAGE_TIER_LABEL_KEYS,
    type DamageTier,
    type DamageTierInput,
    firstAidConditionPenalty,
    firstAidTierPenalty,
    getDamageTier,
    getNaturalHealingDays,
    MEDICAE_ACTIONS,
} from './healing';

/** A patient with 12 wounds and Toughness bonus 3 (Heavily Damaged past 6 damage). */
const patient = (woundsValue: number, overrides: Partial<DamageTierInput> = {}): DamageTierInput => ({
    woundsValue,
    woundsMax: 12,
    criticalDamage: 0,
    toughnessBonus: 3,
    ...overrides,
});

describe('getDamageTier (#792: Heavily Damaged past twice the Toughness bonus)', () => {
    it('returns unharmed with no damage taken', () => {
        expect(getDamageTier(patient(12))).toBe('unharmed');
    });
    it('returns unharmed when max is 0', () => {
        expect(getDamageTier(patient(0, { woundsMax: 0 }))).toBe('unharmed');
    });
    it('is Lightly Damaged up to and including twice the Toughness bonus', () => {
        expect(getDamageTier(patient(11))).toBe('lightlyDamaged'); // 1 damage
        expect(getDamageTier(patient(6))).toBe('lightlyDamaged'); // 6 damage = 2×TB
    });
    it('is Heavily Damaged once damage exceeds twice the Toughness bonus', () => {
        expect(getDamageTier(patient(5))).toBe('heavilyDamaged'); // 7 damage
        expect(getDamageTier(patient(0))).toBe('heavilyDamaged');
    });
    it('does not follow the old half-wounds rule (the case raised in play)', () => {
        // 20 wounds, TB 3: 7 damage leaves 13 (> half), yet RAW calls it Heavily Damaged.
        expect(getDamageTier(patient(13, { woundsMax: 20 }))).toBe('heavilyDamaged');
        // 10 wounds, TB 3: 6 damage leaves 4 (< half), yet RAW calls it Lightly Damaged.
        expect(getDamageTier(patient(4, { woundsMax: 10 }))).toBe('lightlyDamaged');
    });
    it('scales with the Toughness bonus', () => {
        expect(getDamageTier(patient(5, { toughnessBonus: 4 }))).toBe('lightlyDamaged'); // 7 ≤ 8
        expect(getDamageTier(patient(3, { toughnessBonus: 4 }))).toBe('heavilyDamaged'); // 9 > 8
    });
    it('treats a negative Toughness bonus as 0', () => {
        expect(getDamageTier(patient(11, { toughnessBonus: -1 }))).toBe('heavilyDamaged');
    });
    it('returns critical when the patient carries critical damage (#432)', () => {
        expect(getDamageTier(patient(0, { criticalDamage: 1 }))).toBe('critical');
        expect(getDamageTier(patient(10, { criticalDamage: 3 }))).toBe('critical');
    });
});

describe('firstAidConditionPenalty (#792)', () => {
    it('reports the tier, the penalty and the numbers that decided it', () => {
        expect(firstAidConditionPenalty(patient(5))).toEqual({
            tier: 'heavilyDamaged',
            value: -10,
            damageTaken: 7,
            heavyThreshold: 6,
            criticalDamage: 0,
        });
    });
    it('carries no penalty for a Lightly Damaged patient', () => {
        expect(firstAidConditionPenalty(patient(8)).value).toBe(0);
    });
    it('charges −10 per point of Critical damage', () => {
        const result = firstAidConditionPenalty(patient(0, { criticalDamage: 2 }));
        expect(result.tier).toBe('critical');
        expect(result.value).toBe(-20);
    });
});

describe('firstAidTierPenalty (#432, RAW DH2)', () => {
    it('no penalty for unharmed or lightly damaged', () => {
        expect(firstAidTierPenalty('unharmed')).toBe(0);
        expect(firstAidTierPenalty('lightlyDamaged')).toBe(0);
    });
    it('-10 for a Heavily Damaged patient', () => {
        expect(firstAidTierPenalty('heavilyDamaged')).toBe(-10);
    });
    it('-10 per point of Critical damage', () => {
        expect(firstAidTierPenalty('critical', 1)).toBe(-10);
        expect(firstAidTierPenalty('critical', 3)).toBe(-30);
        // Critical tier with an unspecified count still penalises at least -10.
        expect(firstAidTierPenalty('critical')).toBe(-10);
    });
});

describe('DAMAGE_TIER_LABEL_KEYS', () => {
    it('has a label key for every tier', () => {
        const tiers: DamageTier[] = ['unharmed', 'lightlyDamaged', 'heavilyDamaged', 'critical'];
        for (const tier of tiers) {
            expect(DAMAGE_TIER_LABEL_KEYS[tier]).toMatch(/^WH40K\.SkillUse\.Tier\./);
        }
    });
});

describe('getNaturalHealingDays', () => {
    it('returns 0 for unharmed', () => {
        expect(getNaturalHealingDays('unharmed')).toBe(0);
    });
    it('returns 1 day for lightly damaged', () => {
        expect(getNaturalHealingDays('lightlyDamaged')).toBe(1);
    });
    it('returns 7 days for heavily damaged', () => {
        expect(getNaturalHealingDays('heavilyDamaged')).toBe(7);
    });
    it('returns 7 days for critical (no faster than heavily damaged)', () => {
        expect(getNaturalHealingDays('critical')).toBe(7);
    });
});

describe('MEDICAE_ACTIONS registry', () => {
    it('has the five canonical Medicae uses', () => {
        for (const key of ['firstAid', 'extendedCare', 'surgery', 'diagnose', 'extractBullet']) {
            expect(MEDICAE_ACTIONS).toHaveProperty(key);
        }
    });
    it('First Aid is Ordinary, Extended Care is Difficult, Surgery is Hard', () => {
        expect(MEDICAE_ACTIONS.firstAid.difficulty).toBe(0);
        expect(MEDICAE_ACTIONS.extendedCare.difficulty).toBe(-10);
        expect(MEDICAE_ACTIONS.surgery.difficulty).toBe(-20);
    });
});
