/**
 * Whole compendium documents, fetched one request per pack (#746).
 *
 * `fromUuid` asks the server for one document at a time, and Foundry does not share a
 * request that is still in flight, so a caller with sixty references waits for sixty
 * round trips and two callers fetch the same document twice. `prefetchDocuments` groups
 * the references by pack, asks each pack once for the documents its cache lacks, and
 * lets concurrent callers share a fetch. Foundry then keeps the documents in the pack's
 * cache, so a `fromUuid` right after it answers without a request.
 */

/** The part of a compendium pack a batched fetch uses. */
interface DocumentPack {
    has: (id: string) => boolean;
    getDocuments: (query: { _id__in: string[] }) => Promise<object[]>;
}

/** A top-level compendium reference: `Compendium.<package>.<pack>.<type>.<id>`, or the older form with no type. */
const COMPENDIUM_UUID = /^Compendium\.([^.]+\.[^.]+)\.(?:[A-Za-z]+\.)?([A-Za-z0-9]{16})$/u;

/** The pack and document id a compendium reference names, or null for any other reference. Pure. */
export function packReference(uuid: string): { pack: string; id: string } | null {
    const match = COMPENDIUM_UUID.exec(uuid);
    const [, pack, id] = match ?? [];
    return pack === undefined || id === undefined ? null : { pack, id };
}

/** Fetches still in flight, by pack and document id, so concurrent callers share them. */
const inFlight = new Map<string, Promise<void>>();

/** The installed pack named `name`, or undefined outside a running world (headless tooling, unit tests). */
function installedPack(name: string): DocumentPack | undefined {
    if (typeof game === 'undefined' || !('packs' in game)) return undefined;
    return game.packs.get(name) as DocumentPack | undefined;
}

/** Ask `pack` once for `ids`. A failure is logged and left for the caller's own lookup of each document to report. */
async function fetchIds(name: string, pack: DocumentPack, ids: string[]): Promise<void> {
    try {
        await pack.getDocuments({ _id__in: ids });
    } catch (err) {
        console.warn(`pack-documents: could not read ${ids.length} document(s) from ${name}`, err);
    }
}

/**
 * Put every compendium document `uuids` name in its pack's cache, with at most one
 * request per pack. References that are not top-level compendium documents, or whose pack
 * is not installed, are skipped. Never throws.
 */
export async function prefetchDocuments(uuids: Iterable<string>): Promise<void> {
    const wanted = new Map<string, { pack: DocumentPack; ids: string[] }>();
    const waits = new Set<Promise<void>>();
    for (const uuid of new Set(uuids)) {
        const reference = packReference(uuid);
        if (reference === null) continue;
        const pending = inFlight.get(`${reference.pack}.${reference.id}`);
        if (pending !== undefined) {
            waits.add(pending);
            continue;
        }
        const batch = wanted.get(reference.pack);
        const pack = batch?.pack ?? installedPack(reference.pack);
        if (pack === undefined || pack.has(reference.id)) continue;
        if (batch === undefined) wanted.set(reference.pack, { pack, ids: [reference.id] });
        else batch.ids.push(reference.id);
    }
    for (const [name, { pack, ids }] of wanted) {
        const keys = ids.map((id) => `${name}.${id}`);
        const fetching = fetchIds(name, pack, ids).finally(() => {
            for (const key of keys) inFlight.delete(key);
        });
        for (const key of keys) inFlight.set(key, fetching);
        waits.add(fetching);
    }
    await Promise.all(waits);
}
