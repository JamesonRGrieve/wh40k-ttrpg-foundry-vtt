import { describe, expect, it } from 'vitest';
import { normalisePsychicSubtypes, printedYesNo, PSYCHIC_SUBTYPE_LABELS } from './psychic-subtype.ts';

describe('normalisePsychicSubtypes', () => {
    it('splits the printed line into its words', () => {
        expect(normalisePsychicSubtypes('Attack, Concentration')).toEqual(['Attack', 'Concentration']);
        expect(normalisePsychicSubtypes('Attack and Concentration')).toEqual(['Attack', 'Concentration']);
    });

    it('capitalises a list authored in lower case and drops duplicates and blanks', () => {
        expect(normalisePsychicSubtypes(['concentration', 'attack', 'Attack', ' '])).toEqual(['Concentration', 'Attack']);
        expect(normalisePsychicSubtypes(['defence, concentration'])).toEqual(['Defence', 'Concentration']);
    });

    it('loads nothing authored as an empty list', () => {
        expect(normalisePsychicSubtypes('')).toEqual([]);
        expect(normalisePsychicSubtypes(null)).toEqual([]);
        expect(normalisePsychicSubtypes(undefined)).toEqual([]);
    });

    it('keeps every word the sheet offers as it is stored', () => {
        for (const word of Object.keys(PSYCHIC_SUBTYPE_LABELS)) expect(normalisePsychicSubtypes(word)).toEqual([word]);
    });
});

describe('printedYesNo', () => {
    it('reads a printed Yes / No as a boolean', () => {
        expect(printedYesNo('Yes')).toBe(true);
        expect(printedYesNo(' no ')).toBe(false);
    });

    it('leaves booleans and other text alone', () => {
        expect(printedYesNo(true)).toBe(true);
        expect(printedYesNo('Half Action')).toBe('Half Action');
    });
});
