/**
 * Guard: a ratchet's check fails on a problem kind its baseline has never seen. The
 * strict, typecheck and dependency ratchets used to write a new kind into the baseline
 * at whatever count it had, so a first occurrence passed and became the floor.
 */
import { describe, expect, it } from 'vitest';
import { newKeyFailures } from '../scripts/lib/keyed-ratchet.mjs';

describe('newKeyFailures', () => {
    it('fails on a key with occurrences that the baseline does not list', () => {
        expect(newKeyFailures({ TS2352: 1, TS2345: 4 }, { TS2345: 4 }, new Set())).toEqual(['TS2352: new, 1 occurrence(s)']);
    });

    it('passes a known key, a graduated key and a key with no occurrences', () => {
        expect(newKeyFailures({ TS2345: 9, TS4114: 0, TS1149: 2 }, { TS2345: 4 }, new Set(['TS1149']))).toEqual([]);
    });

    it('treats an empty baseline as knowing nothing', () => {
        expect(newKeyFailures({ TS2352: 1 }, undefined, new Set())).toHaveLength(1);
    });
});
