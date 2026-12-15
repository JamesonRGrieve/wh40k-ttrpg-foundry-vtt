/**
 * Psychic attack types (#813): how an attack power delivers its bolts.
 *
 * Every line that prints psychic attacks (DH2, BC, OW) has the same four. A Bolt
 * is one hit; a Blast fills an area; a Barrage scores one hit for the first degree
 * of success plus one per two more, like semi-automatic fire; a Storm scores one
 * hit per degree of success, like full-automatic fire. A Barrage's or a Storm's
 * hits cannot exceed the psyker's effective psy rating for the power.
 *
 * The type a power has is content, authored on the power as `system.attackType`;
 * this module holds only the four kinds and the ceiling math.
 */

/** The four psychic attack types, as stored on a power's `attackType`. */
export const PSYCHIC_ATTACK_TYPES = ['bolt', 'blast', 'barrage', 'storm'] as const;

export type PsychicAttackType = (typeof PSYCHIC_ATTACK_TYPES)[number];

/** Each attack type's label, as the item sheets show it (the schema sheet's choice keys). */
export const PSYCHIC_ATTACK_LABELS: Readonly<Record<PsychicAttackType, string>> = {
    bolt: 'WH40K.ItemFields.Common.FIELDS.attackType.choices.Bolt',
    blast: 'WH40K.ItemFields.Common.FIELDS.attackType.choices.Blast',
    barrage: 'WH40K.ItemFields.Common.FIELDS.attackType.choices.Barrage',
    storm: 'WH40K.ItemFields.Common.FIELDS.attackType.choices.Storm',
};

/**
 * A Barrage's or Storm's hits, held to the psyker's effective psy rating for the
 * power. Always at least the one hit a successful test scores.
 */
export function capPsychicHits(hits: number, effectivePsyRating: number): number {
    const ceiling = Math.max(1, Math.trunc(Number.isFinite(effectivePsyRating) ? effectivePsyRating : 1));
    return Math.max(1, Math.min(Math.trunc(hits), ceiling));
}
