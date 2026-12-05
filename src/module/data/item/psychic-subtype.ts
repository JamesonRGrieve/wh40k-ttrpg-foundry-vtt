/**
 * Load-time normalisers for two printed psychic-power fields that pack sources
 * author in more than one shape.
 */

/**
 * The action subtypes a Focus Power test can print, keyed by the printed word a
 * power stores in `system.subtype`, valued by the sheet's label key.
 */
export const PSYCHIC_SUBTYPE_LABELS = {
    Attack: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Attack',
    Concentration: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Concentration',
    Defence: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Defence',
    Melee: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Melee',
    Miscellaneous: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Miscellaneous',
    Movement: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Movement',
    Ranged: 'WH40K.ItemSheet.PsychicPower.SubtypeOption.Ranged',
} as const;

/**
 * The printed action subtypes ("Attack, Concentration") as a list of words.
 * Accepts the printed line, a list (from any line's variant container, already
 * flattened), or nothing. Each word is trimmed and capitalised the way the book
 * prints it ("concentration" → "Concentration"), and duplicates are dropped.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: a migrating DataModel source value is untyped until this guard narrows it
export function normalisePsychicSubtypes(value: unknown): string[] {
    const entries = (Array.isArray(value) ? value : [value]).filter((entry): entry is string => typeof entry === 'string');
    const parts: string[] = [];
    for (const word of entries.flatMap((entry) => entry.split(/,|\band\b/i))) {
        const trimmed = word.trim();
        if (trimmed === '') continue;
        const printed = trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
        if (!parts.includes(printed)) parts.push(printed);
    }
    return parts;
}

/**
 * A printed "Yes" / "No" (any case) as a boolean; anything else is returned as
 * is. Foundry's BooleanField reads every string but "true" as false, so a pack
 * document authored "Yes" would otherwise load as false.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: a migrating DataModel source value is untyped until this guard narrows it; anything else passes through for the field to validate
export function printedYesNo(value: unknown): unknown {
    if (typeof value !== 'string') return value;
    const word = value.trim().toLowerCase();
    if (word === 'yes') return true;
    if (word === 'no') return false;
    return value;
}
