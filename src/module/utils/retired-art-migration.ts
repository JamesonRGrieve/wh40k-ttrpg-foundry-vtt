/**
 * World migration v6: repair the art paths earlier releases served and this one does not.
 *
 * Works on what is STORED. The compendium join puts a linked item's current art into its
 * in-memory `_source` (compendium-hydrate.ts), which hides a retired path without repairing
 * it, so the step is split: {@link collectRetiredArt} reads everything in one synchronous
 * pass before anything can await, and {@link repairRetiredArt} writes with `diff: false`.
 * A diffed write would compare against the joined copy, find nothing to change, and never
 * reach the server.
 */

import { type RetiredArt, replacementArt, retiredItemArt, retiredPickArt, type SourceArtResolver } from './retired-art.ts';

/** An item whose stored record the step reads. */
interface ArtItem {
    _source: object;
}

/** What writes an actor's items, on a world actor or an unlinked token's. */
interface ArtItemOwner {
    updateEmbeddedDocuments: (type: 'Item', updates: Array<{ _id: string; img: string }>, options: { diff: false }) => Promise<object[]>;
}

/** The origin builder's saved state, as far as the step reads it. */
interface ArtFlags {
    'wh40k-rpg'?: { originPathBuilderState?: { equipmentSelections?: object | null } | null };
}

/** A world actor, as far as the step touches it. */
export interface ArtActor extends ArtItemOwner {
    name: string;
    items: Iterable<ArtItem>;
    flags: object;
    update: (data: { flags: object }, options: { diff: false }) => Promise<object | undefined>;
}

/** A world item, as far as the step touches it. */
export interface ArtWorldItem extends ArtItem {
    update: (data: { img: string }, options: { diff: false }) => Promise<object | undefined>;
}

/** A scene and its placed tokens: an unlinked token stores the items it changed in its delta. */
export interface ArtScene {
    name: string;
    tokens: Iterable<{ name: string; actorLink: boolean; actor: ArtItemOwner | null; delta: { _source: { items?: object[] | null } } | null }>;
}

/** The retired art one document stores, and the write that replaces it. */
export interface ArtRepair {
    readonly owner: string;
    readonly found: readonly RetiredArt[];
    /** Store the replacements, matched to `found` by index; null where there is none. */
    readonly write: (art: ReadonlyArray<string | null>) => Promise<object | undefined>;
}

/** The repair for a set of item records one owner stores, or none when nothing is retired. */
function itemRepair(owner: string, writer: ArtItemOwner | null, records: readonly object[]): ArtRepair[] {
    const found = records.map(retiredItemArt).filter((item) => item !== null);
    if (found.length === 0) return [];
    return [
        {
            owner,
            found,
            write: async (art) => {
                if (writer === null) throw new Error('the token has no actor to write through');
                const updates = found.flatMap((item, index) => {
                    const img = art[index] ?? null;
                    return img === null ? [] : [{ _id: item.id, img }];
                });
                return writer.updateEmbeddedDocuments('Item', updates, { diff: false });
            },
        },
    ];
}

/** One repair per saved equipment pick: each is its own path inside the actor's flag. */
function pickRepairs(actor: ArtActor): ArtRepair[] {
    const { 'wh40k-rpg': own } = actor.flags as ArtFlags;
    const picks = own?.originPathBuilderState?.equipmentSelections ?? {};
    return retiredPickArt(picks).map((pick) => ({
        owner: `${actor.name} (saved equipment pick)`,
        found: [pick],
        write: async (art) => {
            const equipmentSelections = pick.keys.reduceRight<object>((inner, key) => ({ [key]: inner }), { img: art[0] });
            return actor.update({ flags: { 'wh40k-rpg': { originPathBuilderState: { equipmentSelections } } } }, { diff: false });
        },
    }));
}

/** Every retired art path the world stores. Synchronous, so no compendium join can land part-way. */
export function collectRetiredArt(world: { actors: Iterable<ArtActor>; items: Iterable<ArtWorldItem>; scenes: Iterable<ArtScene> }): ArtRepair[] {
    const repairs: ArtRepair[] = [];
    for (const actor of world.actors) {
        repairs.push(
            ...itemRepair(
                actor.name,
                actor,
                Array.from(actor.items, (item) => item._source),
            ),
            ...pickRepairs(actor),
        );
    }
    for (const item of world.items) {
        const found = retiredItemArt(item._source);
        if (found === null) continue;
        repairs.push({ owner: 'world item', found: [found], write: async (art) => item.update({ img: art[0] ?? found.path }, { diff: false }) });
    }
    for (const scene of world.scenes) {
        for (const token of scene.tokens) {
            // A linked token's items are its world actor's; only an unlinked one stores any.
            if (token.actorLink) continue;
            repairs.push(...itemRepair(`${scene.name}: ${token.name}`, token.actor, token.delta?._source.items ?? []));
        }
    }
    return repairs;
}

/** The current art of the document a compendium UUID names; null when it does not resolve. */
export async function compendiumArt(uuid: string): Promise<string | null> {
    try {
        const doc = await fromUuid(uuid);
        return doc !== null && 'img' in doc && typeof doc.img === 'string' ? doc.img : null;
    } catch (err) {
        console.warn(`WH40K | retired art migration: could not resolve ${uuid}`, err);
        return null;
    }
}

/**
 * Store a replacement for every collected path that has one. A path with no sound
 * replacement stays as it is and is reported; nothing is guessed. Each document is repaired
 * on its own, so one failed write does not stop the rest.
 */
export async function repairRetiredArt(repairs: readonly ArtRepair[], resolveArt: SourceArtResolver): Promise<{ repaired: number; left: string[] }> {
    const known = new Map<string, Promise<string | null>>();
    const resolveOnce: SourceArtResolver = async (uuid) => {
        const art = known.get(uuid) ?? resolveArt(uuid);
        known.set(uuid, art);
        return art;
    };
    const left: string[] = [];
    let repaired = 0;
    for (const { owner, found, write } of repairs) {
        // eslint-disable-next-line no-await-in-loop -- sequential: one document at a time keeps a large world's migration from flooding the server
        const art = await Promise.all(found.map(async (item) => replacementArt(item.path, item.sourceUuid, resolveOnce)));
        found.forEach((item, index) => {
            if ((art[index] ?? null) === null) left.push(`${owner}: ${item.path} (source ${item.sourceUuid ?? 'none'})`);
        });
        const ready = art.filter((img) => img !== null).length;
        if (ready === 0) continue;
        try {
            // eslint-disable-next-line no-await-in-loop -- sequential: one write at a time, as above
            await write(art);
            repaired += ready;
        } catch (err) {
            console.error(`WH40K | retired art migration: ${owner} update failed`, err);
            left.push(`${owner}: ${ready} not written`);
        }
    }
    if (repaired > 0) console.warn(`WH40K | retired art migration: repaired ${repaired} stored image paths`);
    if (left.length > 0) console.warn(`WH40K | retired art migration: left as stored, no current art found:\n${left.join('\n')}`);
    return { repaired, left };
}
