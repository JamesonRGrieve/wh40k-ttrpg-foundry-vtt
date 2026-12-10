import { describe, expect, it } from 'vitest';
import { hitsForDegrees } from './auto-fire.ts';
import { capPsychicHits, PSYCHIC_ATTACK_TYPES } from './psychic-attack.ts';

/**
 * Psychic Barrage / Storm hits (#813). A Barrage scores one hit for the first degree
 * of success plus one per two more; a Storm one hit per degree; both held to the
 * psyker's effective psy rating for the power.
 */
describe('psychic attack types', () => {
    it('are the four printed kinds', () => {
        expect([...PSYCHIC_ATTACK_TYPES]).toEqual(['bolt', 'blast', 'barrage', 'storm']);
    });
});

describe('capPsychicHits', () => {
    it("holds a Barrage's hits to the effective psy rating", () => {
        // Smite at PR 3, 3 degrees of success: 1 + 1 = 2 hits, under the cap.
        expect(capPsychicHits(hitsForDegrees('semi', 3), 3)).toBe(2);
        // 9 degrees: 1 + 4 = 5 hits, capped at PR 3.
        expect(capPsychicHits(hitsForDegrees('semi', 9), 3)).toBe(3);
    });

    it("holds a Storm's hits to the effective psy rating", () => {
        expect(capPsychicHits(hitsForDegrees('full', 4), 6)).toBe(4);
        expect(capPsychicHits(hitsForDegrees('full', 4), 2)).toBe(2);
    });

    it('always leaves the one hit a success scores', () => {
        expect(capPsychicHits(1, 0)).toBe(1);
        expect(capPsychicHits(3, Number.NaN)).toBe(1);
    });
});
