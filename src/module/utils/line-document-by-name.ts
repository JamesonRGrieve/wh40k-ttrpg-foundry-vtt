/**
 * Find a compendium document by name in one game line's book packs (#751).
 *
 * An origin grants skills and talents by name. Each line prints its own Dodge or
 * Jaded, with its own UUID, cost and rules text, so the lookup is scoped to the
 * owning actor's line and never borrows another line's printing.
 */

import { lineBookPacks } from './line-packs.ts';
import { type IndexablePack, readPackIndex } from './pack-index.ts';

/** One index row: its id and display name. */
export interface NamedIndexRow {
    _id: string;
    name?: string;
}

/** The part of a compendium pack the lookup reads: the shared index and a document fetch. */
export interface NamedDocumentPack<D> extends IndexablePack<NamedIndexRow> {
    getDocument: (id: string) => Promise<D | null | undefined>;
}

/**
 * The first document named `name` (case-insensitive) in `line`'s `category` book
 * packs, in pack order; null when no pack of that line holds one.
 */
export async function findLineDocumentByName<D>(packs: Iterable<NamedDocumentPack<D>>, line: string, category: string, name: string): Promise<D | null> {
    const wanted = name.toLowerCase();
    for (const pack of lineBookPacks(packs, line, category)) {
        // eslint-disable-next-line no-await-in-loop -- packs are searched in order and the first match wins
        const index = await readPackIndex(pack);
        const entry = [...index].find((row) => row.name?.toLowerCase() === wanted);
        // eslint-disable-next-line no-await-in-loop -- as above: the match ends the search
        if (entry !== undefined) return (await pack.getDocument(entry._id)) ?? null;
    }
    return null;
}
