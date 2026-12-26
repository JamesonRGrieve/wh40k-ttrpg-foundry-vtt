/**
 * @file Psy Rating outside the roll: the rating an origin grants, who sees the psychic
 * panel, and who may type a rating in.
 *
 * Which origins grant a rating, or make a psyker, is DATA on the origin-path document
 * (`grants.psyRating`, `grantsPsychicPowers`); nothing here names one.
 */
import { grantsPsychicPowers } from './psyker-unlock.ts';

/** An owned origin-path item, as far as these rules read it. */
export interface PsyOrigin {
    system: { grantsPsychicPowers?: boolean; grants?: { psyRating?: number | null } | undefined };
}

/** The highest Psy Rating the owned origins grant; 0 when none grants one. */
export function grantedPsyRating(origins: Iterable<PsyOrigin>): number {
    let granted = 0;
    for (const { system } of origins) granted = Math.max(granted, system.grants?.psyRating ?? 0);
    return granted;
}

/**
 * Whether the Psy Rating, psyker type and focus can be typed in on the sheet. In the
 * aptitude lines the advancement dialog sells Psy Rating, so typing it needs Freeform
 * Characters (#571). The career lines have no such purchase (there it is a talent),
 * so edit mode is enough: nothing else could set it.
 */
export function canEditPsyRating(state: { inEditMode: boolean; freeform: boolean; soldByAdvancement: boolean }): boolean {
    return state.inEditMode && (state.freeform || !state.soldByAdvancement);
}

/**
 * Whether the Combat tab shows the psychic panel: for a psyker (a rating, a known power,
 * or an origin that makes one), and for anyone who could type a rating in, since the
 * panel is where a character's first rating and first power are added.
 */
export function showsPsychicPanel(state: { powers: number; rating: number; origins: Iterable<PsyOrigin>; canEdit: boolean }): boolean {
    if (state.powers > 0 || state.rating > 0 || state.canEdit) return true;
    return [...state.origins].some(({ system }) => grantsPsychicPowers(system));
}
