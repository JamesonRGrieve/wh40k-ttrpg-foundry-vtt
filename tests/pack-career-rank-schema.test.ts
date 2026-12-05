/**
 * Regression guard (PDF Parser request, 2026-12-04): the pack validator flags a
 * career rank Foundry would reject. The origin-path schema numbers
 * `careerAdvancement.ranks[].rank` from 1 (`min: 1`, integer), and one bad rank
 * makes Foundry drop the whole career on load, so the build must say so first.
 */

import { describe, expect, it } from 'vitest';
import { type SchemaWarning, validateDocument } from '../src/packs/validate-schema.cjs';

/** The career-rank warnings a career with these ranks trips. */
function rankWarnings(ranks: readonly object[]): string[] {
    const warnings: SchemaWarning[] = [];
    validateDocument(
        {
            name: 'Test Career',
            _id: 'TestCareerRank01',
            type: 'originPath',
            system: { careerAdvancement: { ranks }, source: { dh1: { provenance: 'homebrew' } } },
        },
        'test.json',
        warnings,
    );
    return warnings.filter((w) => w.rule === 'career-rank-out-of-range').map((w) => w.detail);
}

describe('career advancement ranks', () => {
    it('passes ranks numbered from 1', () => {
        expect(rankWarnings([{ rank: 1 }, { rank: 2 }, { rank: 8 }])).toEqual([]);
    });

    it('flags a rank of 0, a negative, a fraction or a missing number', () => {
        expect(rankWarnings([{ rank: 0 }, { rank: -1 }, { rank: 1.5 }, { title: 'No number' }])).toHaveLength(4);
    });

    it('names the rank that is out of range', () => {
        expect(rankWarnings([{ rank: 1 }, { rank: 0 }])).toEqual(['system.careerAdvancement.ranks[1].rank = 0 is not a whole number from 1']);
    });
});
