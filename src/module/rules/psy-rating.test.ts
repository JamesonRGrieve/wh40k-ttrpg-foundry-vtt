import { describe, expect, it } from 'vitest';
import { canEditPsyRating, grantedPsyRating, showsPsychicPanel } from './psy-rating.ts';

describe('grantedPsyRating', () => {
    it('is the highest rating an owned origin grants, or 0', () => {
        expect(grantedPsyRating([])).toBe(0);
        expect(grantedPsyRating([{ system: {} }, { system: { grants: { psyRating: 2 } } }, { system: { grants: { psyRating: 1 } } }])).toBe(2);
        expect(grantedPsyRating([{ system: { grants: { psyRating: null } } }])).toBe(0);
    });
});

describe('canEditPsyRating', () => {
    it('needs only edit mode in a line that does not sell Psy Rating', () => {
        expect(canEditPsyRating({ inEditMode: true, freeform: false, soldByAdvancement: false })).toBe(true);
        expect(canEditPsyRating({ inEditMode: false, freeform: true, soldByAdvancement: false })).toBe(false);
    });

    it('needs Freeform Characters as well where the advancement dialog sells it (#571)', () => {
        expect(canEditPsyRating({ inEditMode: true, freeform: false, soldByAdvancement: true })).toBe(false);
        expect(canEditPsyRating({ inEditMode: true, freeform: true, soldByAdvancement: true })).toBe(true);
    });
});

describe('showsPsychicPanel', () => {
    const nobody = { powers: 0, rating: 0, origins: [], canEdit: false };

    it('hides from a character with nothing psychic', () => {
        expect(showsPsychicPanel(nobody)).toBe(false);
        expect(showsPsychicPanel({ ...nobody, origins: [{ system: {} }] })).toBe(false);
    });

    it('shows for a rating, a power, a psyker origin, or anyone who can type a rating in', () => {
        expect(showsPsychicPanel({ ...nobody, rating: 1 })).toBe(true);
        expect(showsPsychicPanel({ ...nobody, powers: 1 })).toBe(true);
        const psykerOrigin = { system: { grantsPsychicPowers: true } };
        expect(showsPsychicPanel({ ...nobody, origins: [psykerOrigin] })).toBe(true);
        expect(showsPsychicPanel({ ...nobody, canEdit: true })).toBe(true);
    });
});
