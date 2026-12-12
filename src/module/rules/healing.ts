/**
 * Healing (core rules, "Healing"; every line prints the same three states).
 *
 * Damage taken is `max − value` wounds. A character is:
 *  - **Lightly Damaged** while that damage is no more than twice their Toughness
 *    bonus (#792);
 *  - **Heavily Damaged** once it exceeds twice their Toughness bonus;
 *  - **Critically Damaged** once they carry Critical damage (damage past their
 *    wounds, `system.wounds.critical`).
 *
 * The thresholds read the same in DH1, DH2, RT, DW, BC and OW, so there is no
 * per-line branch. The Medicae action options (First Aid, Extended Care,
 * Surgery) live here as a small registry; the consumer (Acolyte.rollMedicaeAction)
 * picks the right difficulty modifier and duration.
 */

export type DamageTier = 'unharmed' | 'lightlyDamaged' | 'heavilyDamaged' | 'critical';

/** The wound state a damage tier reads. */
export interface DamageTierInput {
    /** Wounds remaining (`system.wounds.value`). */
    woundsValue: number;
    /** Maximum wounds (`system.wounds.max`). */
    woundsMax: number;
    /** Critical damage carried (`system.wounds.critical`). */
    criticalDamage: number;
    /** The patient's Toughness bonus (Unnatural Toughness included). */
    toughnessBonus: number;
}

/**
 * Classify a patient's damage tier (#432, #792). Critical damage is its own tier,
 * because First Aid stabilises rather than simply heals, and Superior Chirurgeon's
 * penalty text keys off it. Otherwise the patient is Heavily Damaged once the
 * damage they have taken (`max − value`) exceeds twice their Toughness bonus.
 */
export function getDamageTier({ woundsValue, woundsMax, criticalDamage, toughnessBonus }: DamageTierInput): DamageTier {
    if (criticalDamage > 0) return 'critical';
    const damageTaken = Math.max(0, woundsMax - woundsValue);
    if (damageTaken === 0) return 'unharmed';
    if (damageTaken > 2 * Math.max(0, toughnessBonus)) return 'heavilyDamaged';
    return 'lightlyDamaged';
}

/** Langpack key for a damage tier, for surfacing the determined tier on a card. */
export const DAMAGE_TIER_LABEL_KEYS: Record<DamageTier, string> = {
    unharmed: 'WH40K.SkillUse.Tier.Unharmed',
    lightlyDamaged: 'WH40K.SkillUse.Tier.LightlyDamaged',
    heavilyDamaged: 'WH40K.SkillUse.Tier.HeavilyDamaged',
    critical: 'WH40K.SkillUse.Tier.Critical',
};

const NATURAL_HEALING_DAYS: Record<DamageTier, number> = {
    unharmed: 0,
    lightlyDamaged: 1,
    heavilyDamaged: 7,
    // Critical damage does not recover faster than Heavily Damaged through rest;
    // clearing a specific Critical Injury follows that injury's own recovery.
    critical: 7,
};

/** Days of natural rest required to recover 1 wound at the given tier. */
export function getNaturalHealingDays(tier: DamageTier): number {
    return NATURAL_HEALING_DAYS[tier];
}

/**
 * RAW First-Aid test penalty for the patient's condition (DH2 rules):
 * Challenging (+0) base, **−10 if Heavily Damaged**, **−10 per point of Critical
 * damage** if Critically Damaged. Lightly Damaged / Unharmed carry no penalty.
 * Content-agnostic — it is the First Aid rule keyed off the patient's tier, not a
 * per-item value. Returns a non-positive modifier to add to the roll's target.
 */
export function firstAidTierPenalty(tier: DamageTier, criticalDamage = 0): number {
    if (tier === 'critical') return -10 * Math.max(1, criticalDamage);
    if (tier === 'heavilyDamaged') return -10;
    return 0;
}

/** Why a patient's condition moves the First Aid difficulty, for its card row (#792). */
export interface FirstAidConditionPenalty {
    tier: DamageTier;
    /** The signed modifier (0 when the condition carries none). */
    value: number;
    /** Damage taken (`max − value`). */
    damageTaken: number;
    /** The Heavily Damaged threshold: twice the Toughness bonus. */
    heavyThreshold: number;
    criticalDamage: number;
}

/**
 * The patient's tier, the First Aid modifier it carries, and the numbers that
 * decided it, so the roll card can say where the penalty came from (#792).
 */
export function firstAidConditionPenalty(input: DamageTierInput): FirstAidConditionPenalty {
    const tier = getDamageTier(input);
    return {
        tier,
        value: firstAidTierPenalty(tier, input.criticalDamage),
        damageTaken: Math.max(0, input.woundsMax - input.woundsValue),
        heavyThreshold: 2 * Math.max(0, input.toughnessBonus),
        criticalDamage: input.criticalDamage,
    };
}

export type MedicaeActionKind = 'firstAid' | 'extendedCare' | 'surgery' | 'diagnose' | 'extractBullet';

export interface MedicaeAction {
    kind: MedicaeActionKind;
    label: string;
    difficulty: number; // d100 test modifier
    description: string;
    durationLabel: string;
}

export const MEDICAE_ACTIONS: Record<MedicaeActionKind, MedicaeAction> = {
    firstAid: {
        kind: 'firstAid',
        label: 'First Aid',
        difficulty: 0, // Ordinary
        description: 'Stabilise a fallen ally. Closes Blood Loss; restores 1 wound on success.',
        durationLabel: '1 round',
    },
    extendedCare: {
        kind: 'extendedCare',
        label: 'Extended Care',
        difficulty: -10, // Difficult
        description: 'A full day of focused care. Restores Toughness bonus in wounds; doubles natural healing for the day.',
        durationLabel: '1 day',
    },
    surgery: {
        kind: 'surgery',
        label: 'Surgery',
        difficulty: -20, // Hard
        description: 'Operate on a critically damaged patient. Removes one Critical Injury severity tier on success.',
        durationLabel: 'GM hours',
    },
    diagnose: {
        kind: 'diagnose',
        label: 'Diagnose',
        difficulty: 0,
        description: 'Identify a disease, poison, or unknown affliction. Used to determine an appropriate counter.',
        durationLabel: '1 minute',
    },
    extractBullet: {
        kind: 'extractBullet',
        label: 'Extract Embedded Object',
        difficulty: -10,
        description: 'Remove an embedded bullet, shard, or barb. Failure deals 1d5 Impact damage at the location.',
        durationLabel: '1 minute',
    },
};
