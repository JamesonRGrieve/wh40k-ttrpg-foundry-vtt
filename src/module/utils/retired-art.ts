/**
 * Art paths an earlier release served and this one does not (world migration v6).
 *
 * Two kinds. The DH2 item art only MOVED, so its new path follows from the old one. The
 * vendored icon packs were WITHDRAWN (#625): nothing replaces a file one for one, so a
 * document that stored such a path takes the art its compendium source has now. When the
 * source is gone or has no usable art, the stored path is left as it is and reported.
 */

import { isPlainObject } from './item-variant-utils.ts';

/** The served folder the DH2 item art moved from, and the one it lives in now. */
const MOVED_FROM = 'systems/wh40k-rpg/images/items/dh2/';
const MOVED_TO = 'systems/wh40k-rpg/packs/images/items/dh2/';

/** The withdrawn icon packs, under every path they were served from. */
const WITHDRAWN = /^systems\/wh40k-rpg\/(?:packs\/_vendored-ui\/|icons\/(?:items|talents|psykana)\/)/;

/** What became of a stored art path. */
export type ArtStatus = { readonly kind: 'current' } | { readonly kind: 'moved'; readonly path: string } | { readonly kind: 'withdrawn' };

/** Resolves a compendium UUID to the art that document has now, or null when it has none. */
export type SourceArtResolver = (uuid: string) => Promise<string | null>;

/** What became of `path`: still served, moved to a known place, or withdrawn. A leading slash names the same file. */
export function artStatus(path: string): ArtStatus {
    const stored = path.startsWith('/') ? path.slice(1) : path;
    if (stored.startsWith(MOVED_FROM)) return { kind: 'moved', path: `${MOVED_TO}${stored.slice(MOVED_FROM.length)}` };
    return WITHDRAWN.test(stored) ? { kind: 'withdrawn' } : { kind: 'current' };
}

/** The art to store in place of a retired `path`, or null when there is nothing sound to store. */
export async function replacementArt(path: string, sourceUuid: string | null, resolveArt: SourceArtResolver): Promise<string | null> {
    const status = artStatus(path);
    if (status.kind === 'moved') return status.path;
    if (status.kind === 'current' || sourceUuid === null) return null;
    const art = await resolveArt(sourceUuid);
    if (art === null || art === '') return null;
    const source = artStatus(art);
    if (source.kind === 'moved') return source.path;
    return source.kind === 'current' ? art : null;
}

/** One stored retired path, and the document that can say what replaces it. */
export interface RetiredArt {
    /** The stored path. */
    readonly path: string;
    /** The compendium document the art came from, or null when the record names none. */
    readonly sourceUuid: string | null;
}

/** A retired path on an item record. */
export interface RetiredItemArt extends RetiredArt {
    readonly id: string;
    readonly name: string;
}

function stringAt(record: object, key: string): string | null {
    const value = isPlainObject(record) ? record[key] : undefined;
    return typeof value === 'string' && value !== '' ? value : null;
}

/** The retired art an item's STORED record holds, or null. */
export function retiredItemArt(source: object): RetiredItemArt | null {
    const path = stringAt(source, 'img');
    const id = stringAt(source, '_id');
    if (path === null || id === null || artStatus(path).kind === 'current') return null;
    const stats = isPlainObject(source) && isPlainObject(source['_stats']) ? source['_stats'] : {};
    return { id, path, name: stringAt(source, 'name') ?? id, sourceUuid: stringAt(stats, 'compendiumSource') };
}

/** A retired path on one of the origin builder's saved equipment picks. */
export interface RetiredPickArt extends RetiredArt {
    /** The keys from the picks object down to the entry. */
    readonly keys: readonly string[];
}

/**
 * The retired art among the origin builder's saved equipment picks. The builder keys each
 * pick by its compendium UUID, and Foundry stores a dotted key as nested objects, so the
 * entries sit some levels down: any object with a `uuid` of its own is one.
 */
export function retiredPickArt(picks: object, keys: readonly string[] = []): RetiredPickArt[] {
    const sourceUuid = stringAt(picks, 'uuid');
    if (sourceUuid !== null) {
        const path = stringAt(picks, 'img');
        return path === null || artStatus(path).kind === 'current' ? [] : [{ keys, path, sourceUuid }];
    }
    return Object.entries(picks).flatMap(([key, value]) => (isPlainObject(value) ? retiredPickArt(value, [...keys, key]) : []));
}
