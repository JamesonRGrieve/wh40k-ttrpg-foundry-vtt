import { afterEach, describe, expect, it, vi } from 'vitest';
import { packReference, prefetchDocuments } from './pack-documents.ts';

/**
 * Compendium documents are fetched one request per pack, and concurrent callers share a
 * fetch (#746).
 */

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const C = 'cccccccccccccccc';
const uuid = (pack: string, id: string): string => `Compendium.wh40k-rpg.${pack}.Item.${id}`;

/** An installed pack whose cache fills when a fetch settles. */
function stubPack(cached: string[] = []): { has: (id: string) => boolean; getDocuments: ReturnType<typeof vi.fn> } {
    const held = new Set(cached);
    return {
        has: (id) => held.has(id),
        getDocuments: vi.fn(async (query: { _id__in: string[] }) => {
            await Promise.resolve();
            for (const id of query._id__in) held.add(id);
            return [];
        }),
    };
}

function install(packs: Record<string, object>): void {
    vi.stubGlobal('game', { packs: new Map(Object.entries(packs).map(([name, pack]) => [`wh40k-rpg.${name}`, pack])) });
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('packReference', () => {
    it('reads the pack and id, with or without the document type', () => {
        expect(packReference(uuid('weapons', A))).toEqual({ pack: 'wh40k-rpg.weapons', id: A });
        expect(packReference(`Compendium.wh40k-rpg.weapons.${A}`)).toEqual({ pack: 'wh40k-rpg.weapons', id: A });
    });

    it('names nothing for a world, embedded or malformed reference', () => {
        for (const other of [`Item.${A}`, `Compendium.wh40k-rpg.npcs.Actor.${A}.Item.${B}`, '']) expect(packReference(other)).toBeNull();
    });
});

describe('prefetchDocuments', () => {
    it('asks each pack once for every document it lacks', async () => {
        const weapons = stubPack([C]);
        const talents = stubPack();
        install({ weapons, talents });
        await prefetchDocuments([uuid('weapons', A), uuid('talents', A), uuid('weapons', B), uuid('weapons', A), uuid('weapons', C), uuid('missing', A)]);
        expect(weapons.getDocuments).toHaveBeenCalledExactlyOnceWith({ _id__in: [A, B] });
        expect(talents.getDocuments).toHaveBeenCalledExactlyOnceWith({ _id__in: [A] });
    });

    it('shares a fetch in flight between concurrent callers', async () => {
        const weapons = stubPack();
        install({ weapons });
        await Promise.all([prefetchDocuments([uuid('weapons', A)]), prefetchDocuments([uuid('weapons', A), uuid('weapons', B)])]);
        expect(weapons.getDocuments.mock.calls).toEqual([[{ _id__in: [A] }], [{ _id__in: [B] }]]);
    });

    it('never throws, and asks again after a failure', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const weapons = stubPack();
        weapons.getDocuments.mockRejectedValueOnce(new Error('socket closed'));
        install({ weapons });
        await expect(prefetchDocuments([uuid('weapons', A)])).resolves.toBeUndefined();
        await prefetchDocuments([uuid('weapons', A)]);
        expect(weapons.getDocuments).toHaveBeenCalledTimes(2);
    });
});
