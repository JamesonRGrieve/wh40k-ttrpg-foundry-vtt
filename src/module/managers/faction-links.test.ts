import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyFactionJournalDrop, isFactionField } from './faction-links.ts';

const JOURNAL = 'JournalEntry.abcdefghijklmnop';
const warn = vi.fn();

beforeEach(() => {
    vi.stubGlobal('game', { i18n: { localize: (key: string) => key, format: (key: string) => key } });
    vi.stubGlobal('ui', { notifications: { warn } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    warn.mockClear();
});

function actor(isOwner: boolean): { name: string; isOwner: boolean; update: (data: { [path: string]: string }) => Promise<object | undefined> } {
    return { name: 'Varo', isOwner, update: vi.fn(async () => Promise.resolve({})) };
}

describe('isFactionField (#796)', () => {
    it('knows the three faction fields and nothing else', () => {
        expect(['faction', 'subfaction', 'allegiance'].every(isFactionField)).toBe(true);
        expect(isFactionField('role')).toBe(false);
        expect(isFactionField(undefined)).toBe(false);
    });
});

describe('applyFactionJournalDrop (#796)', () => {
    it("links the dropped journal in the field it was dropped on, on the owner's sheet", async () => {
        const npc = actor(true);
        expect(await applyFactionJournalDrop(npc, 'subfaction', { type: 'JournalEntry', uuid: JOURNAL })).toBe(true);
        expect(npc.update).toHaveBeenCalledWith({ 'system.subfaction': JOURNAL });
    });

    it('refuses a drop by someone who does not own the actor, and says so', async () => {
        const npc = actor(false);
        expect(await applyFactionJournalDrop(npc, 'faction', { type: 'JournalEntry', uuid: JOURNAL })).toBe(true);
        expect(npc.update).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("leaves anything but a journal to the sheet's own drop", async () => {
        const npc = actor(true);
        expect(await applyFactionJournalDrop(npc, 'faction', { type: 'Item', uuid: 'Item.abcdefghijklmnop' })).toBe(false);
        expect(npc.update).not.toHaveBeenCalled();
    });
});
