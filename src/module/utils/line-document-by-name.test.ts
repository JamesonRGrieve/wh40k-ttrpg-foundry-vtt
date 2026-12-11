import { describe, expect, it } from 'vitest';
import { findLineDocumentByName, type NamedDocumentPack, type NamedIndexRow } from './line-document-by-name.ts';

/** A fake pack of one line and category, holding `docs` by id. */
function pack(line: string, category: string, docs: Record<string, string>, homebrew = false): NamedDocumentPack<string> & { fetched: string[] } {
    const fetched: string[] = [];
    const rows: NamedIndexRow[] = Object.entries(docs).map(([id, name]) => ({ _id: id, name }));
    return {
        metadata: { name: `pack-${line}-${category}-${homebrew ? 'hb' : 'raw'}`, flags: { 'wh40k-rpg': { line, category, homebrew } } },
        fetched,
        getIndex: async () => Promise.resolve(rows),
        getDocument: async (id) => {
            fetched.push(id);
            return Promise.resolve(id in docs ? `${line}:${docs[id] ?? ''}` : null);
        },
    };
}

describe('findLineDocumentByName (#751)', () => {
    const dh2 = pack('dh2', 'talents', { a: 'Jaded' });
    const rt = pack('rt', 'talents', { b: 'Jaded' });
    const rtSkills = pack('rt', 'skills', { c: 'Dodge' });

    it("resolves in the actor's own line, not DH2's printing", async () => {
        await expect(findLineDocumentByName([dh2, rt, rtSkills], 'rt', 'talents', 'Jaded')).resolves.toBe('rt:Jaded');
        await expect(findLineDocumentByName([dh2, rt, rtSkills], 'dh2', 'talents', 'Jaded')).resolves.toBe('dh2:Jaded');
    });

    it('matches the name case-insensitively and keeps to the category', async () => {
        await expect(findLineDocumentByName([dh2, rt, rtSkills], 'rt', 'skills', 'dodge')).resolves.toBe('rt:Dodge');
        await expect(findLineDocumentByName([dh2, rt, rtSkills], 'rt', 'talents', 'Dodge')).resolves.toBeNull();
    });

    it('is null when the line prints no such document, even if another line does', async () => {
        await expect(findLineDocumentByName([dh2], 'bc', 'talents', 'Jaded')).resolves.toBeNull();
    });

    it('never reads a homebrew pack', async () => {
        const homebrew = pack('rt', 'talents', { h: 'Brew' }, true);
        await expect(findLineDocumentByName([homebrew], 'rt', 'talents', 'Brew')).resolves.toBeNull();
        expect(homebrew.fetched).toEqual([]);
    });

    it('takes the first pack in order that holds the name', async () => {
        const first = pack('ow', 'talents', { x: 'Hardy' });
        const second = pack('ow', 'talents', { y: 'Hardy' });
        await expect(findLineDocumentByName([first, second], 'ow', 'talents', 'Hardy')).resolves.toBe('ow:Hardy');
        expect(first.fetched).toEqual(['x']);
        expect(second.fetched).toEqual([]);
    });
});
