import { describe, expect, it } from 'vitest';
import { capResults, distinctLabels } from './browser-rows.ts';

describe('capResults (#748)', () => {
    const rows = Array.from({ length: 5 }, (_, index) => index);

    it('keeps a list within the budget whole', () => {
        expect(capResults(rows, 5, false)).toEqual({ shown: rows, total: 5, truncated: false });
    });

    it('cuts a longer list to the budget and reports the total', () => {
        expect(capResults(rows, 2, false)).toEqual({ shown: [0, 1], total: 5, truncated: true });
    });

    it('shows every row once the user asks for all', () => {
        expect(capResults(rows, 2, true)).toEqual({ shown: rows, total: 5, truncated: false });
    });
});

describe('distinctLabels (#748)', () => {
    it('lists each non-empty label once, sorted', () => {
        const rows = [{ source: 'Book B' }, { source: '' }, { source: 'Book A' }, { source: 'Book B' }];
        expect(distinctLabels(rows, (row) => row.source)).toEqual(['Book A', 'Book B']);
    });
});
