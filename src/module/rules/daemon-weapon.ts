/**
 * Daemon weapon binding (a DH2 supplement).
 *
 * Binding Strength tiers govern the weapon's stat baseline and the number
 * of Attributes the wielder may select. Pact with the bound entity carries an
 * always-on Subtlety penalty while wielded.
 */

export type BindingStrength = 'minor' | 'lesser' | 'normal' | 'greater' | 'major';

export interface BindingStrengthProfile {
    strength: BindingStrength;
    label: string;
    /** Attributes the wielder may choose / are baked in. */
    attributes: number;
    /** Subtlety modifier applied while the weapon is wielded. */
    subtletyPenalty: number;
    /** Difficulty modifier on the Daemonic Mastery binding test. */
    bindingDifficulty: number;
}

export const BINDING_STRENGTH_PROFILES: Record<BindingStrength, BindingStrengthProfile> = {
    minor: { strength: 'minor', label: 'Minor', attributes: 1, subtletyPenalty: -1, bindingDifficulty: 0 },
    lesser: { strength: 'lesser', label: 'Lesser', attributes: 2, subtletyPenalty: -2, bindingDifficulty: -10 },
    normal: { strength: 'normal', label: 'Normal', attributes: 3, subtletyPenalty: -3, bindingDifficulty: -20 },
    greater: { strength: 'greater', label: 'Greater', attributes: 4, subtletyPenalty: -5, bindingDifficulty: -30 },
    major: { strength: 'major', label: 'Major', attributes: 5, subtletyPenalty: -8, bindingDifficulty: -40 },
};
