/**
 * @file damage-formula-parts — where a damage formula may break onto a second line.
 *
 * The weapon sheet's DAMAGE tile is one column wide, and a formula like
 * "1d10+2+SB" holds no space to break at, so it ran past the tile's edge.
 */

/** "1d10+2+SB" as "1d10", "+2", "+SB": the parts joined give the formula back. Pure. */
export function damageFormulaParts(formula: string): string[] {
    return formula.split(/(?=\+)/);
}
