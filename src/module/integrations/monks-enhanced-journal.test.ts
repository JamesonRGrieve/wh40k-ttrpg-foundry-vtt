import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { echoI18n } from '../testing/i18n-stub.ts';
import type { EnhancedJournalApi, JournalHelpers } from './monks-enhanced-journal.ts';

let journal: typeof import('./monks-enhanced-journal.ts');

beforeAll(async () => {
    vi.stubGlobal('Roll', class {});
    journal = await import('./monks-enhanced-journal.ts');
});

beforeEach(() => {
    vi.stubGlobal('game', { i18n: echoI18n(), settings: { get: () => 'dh2' } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("Monk's Enhanced Journal", () => {
    it("gives its shops throne gelt, kept where a character's purse is", () => {
        const api: EnhancedJournalApi = { currencyname: 'currency', defaultCurrencies: [] };
        journal.adaptEnhancedJournal(api, {});
        expect(api.currencyname).toBe('');
        expect(api.defaultCurrencies.map(({ id, convert }) => ({ id, convert }))).toEqual([{ id: 'throneGelt', convert: 0 }]);
    });

    it("lists the line's characteristics and skills for its encounter tests, and no saving throws", () => {
        const lists = journal.systemLists();
        expect(Object.keys(lists.abilities)).toContain('strength');
        expect(Object.keys(lists.skills)).toContain('awareness');
        expect(lists.savingThrows).toEqual({});
        expect(Object.keys(lists.currencies)).toEqual(['throneGelt']);
    });

    it('names the unit of a price as its currency', () => {
        const helpers: JournalHelpers = { getSystemPrice: () => '50 throne' };
        journal.priceItemData(helpers, (data) => data);
        expect(helpers.getSystemPrice('any', 'price')).toBe('50 throneGelt');
    });

    it('prices plain item data from the item it makes, and leaves an item and a price string alone', () => {
        const getSystemPrice = vi.fn((item: object | string) => (typeof item === 'string' ? item : JSON.stringify(item)));
        const helpers: JournalHelpers = { getSystemPrice };
        const itemFrom = vi.fn(() => ({ type: 'gear', system: { price: { value: 50 } } }));
        journal.priceItemData(helpers, itemFrom);
        expect(helpers.getSystemPrice({ type: 'gear', system: {} }, 'price')).toContain('50');
        helpers.getSystemPrice({ type: 'gear', system: { price: null } }, 'price');
        helpers.getSystemPrice('5 throneGelt', 'price');
        expect(itemFrom).toHaveBeenCalledTimes(1);
    });
});
