import { describe, expect, it } from 'vitest';
import { criticalDamageAfterInjuryRemoval, editableSeverities } from './critical-injury-severity.ts';

describe('the severity levels an injury sheet edits (#734)', () => {
    it('lists every stored level in order, then the next one to add', () => {
        expect(editableSeverities([3, 1, 2])).toEqual([1, 2, 3, 4]);
    });

    it('offers level 1 when the injury stores none', () => {
        expect(editableSeverities([])).toEqual([1]);
    });

    it('drops duplicates and anything that is not a positive whole level', () => {
        expect(editableSeverities([2, 2, Number.NaN, 0, -1, 1.5])).toEqual([2, 3]);
    });
});

describe('Critical damage after an injury is removed (#792)', () => {
    it('clears Critical damage when the only injury is removed', () => {
        expect(criticalDamageAfterInjuryRemoval(2, [2], [])).toBe(0);
    });

    it('drops to the worst injury left when the worst one is removed', () => {
        expect(criticalDamageAfterInjuryRemoval(4, [4], [1, 3])).toBe(3);
    });

    it('leaves Critical damage alone when a worse injury remains', () => {
        expect(criticalDamageAfterInjuryRemoval(4, [1], [4])).toBe(4);
    });

    it('never raises Critical damage the GM already lowered', () => {
        expect(criticalDamageAfterInjuryRemoval(1, [5], [3])).toBe(1);
    });

    it('keeps damage past the severity cap while a capped injury remains', () => {
        // Severity is capped at 10; 12 Critical damage with two injuries at 10.
        expect(criticalDamageAfterInjuryRemoval(12, [10], [10])).toBe(10);
        expect(criticalDamageAfterInjuryRemoval(12, [5], [10])).toBe(12);
    });

    it('ignores removed injuries with no usable severity', () => {
        expect(criticalDamageAfterInjuryRemoval(3, [Number.NaN, 0], [])).toBe(3);
    });
});
