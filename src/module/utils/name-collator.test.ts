import { describe, expect, it } from 'vitest';
import { compareNames } from './name-collator.ts';

describe('compareNames', () => {
    it("orders names as localeCompare does, in each language's own order", () => {
        const names = ['Zeal', 'älter', 'Auspex', 'auspex', 'Öl'];
        for (const lang of ['en', 'de', 'sv']) {
            expect([...names].sort((a, b) => compareNames(a, b, lang))).toEqual([...names].sort((a, b) => a.localeCompare(b, lang)));
        }
    });
});
