import { describe, expect, it } from 'vitest';
import { campaignDateAt } from './campaign-date.ts';

const INCEPTION = { check: 0, fraction: 1, year: 815, millennium: 41 };
const DAY = 86_400;

describe('campaignDateAt (#754)', () => {
    it('reads the inception instant as Day 1 on the inception date', () => {
        expect(campaignDateAt(1000, 1000, INCEPTION)).toEqual({ day: 1, date: '0.001.815.M41' });
    });

    it('counts whole days elapsed since inception, Day 1 first', () => {
        expect(campaignDateAt(1000 + 3 * DAY + 5, 1000, INCEPTION).day).toBe(4);
    });

    it('advances the Imperial date with elapsed time', () => {
        const later = campaignDateAt(30 * DAY, 0, INCEPTION).date;
        expect(later).toMatch(/^0\.\d{3}\.815\.M41$/);
        expect(later).not.toBe('0.001.815.M41');
    });

    it('never reads before inception', () => {
        expect(campaignDateAt(0, 5 * DAY, INCEPTION)).toEqual({ day: 1, date: '0.001.815.M41' });
    });
});
