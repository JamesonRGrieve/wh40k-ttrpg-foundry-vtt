import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetJoined, hydrateActorInMemory, prefetchActorJoins } from './compendium-hydrate.ts';

/**
 * The join reads each pack once (#746), and a pass over an actor nothing has touched
 * does no per-item work (#747).
 */

interface Fields {
    damage?: string;
    cost?: number;
}
interface StubItem {
    id: string;
    name: string;
    img: string | null;
    pack: null;
    type: string;
    system: Fields & Record<string, string | number>;
    _source: { system: Fields & Record<string, string | number> };
    _stats: { compendiumSource: string };
    updateSource: (changes: { system?: Fields & Record<string, string | number> }) => void;
}

const idOf = (n: number): string => String(n).padStart(16, '0');
const uuidOf = (n: number): string => `Compendium.wh40k-rpg.weapons.Item.${idOf(n)}`;

/** A lean owned weapon joined to the `n`th pack weapon. */
function leanWeapon(n: number): StubItem {
    const item: StubItem = {
        id: `own${n}`,
        name: `Weapon ${n}`,
        img: null,
        pack: null,
        type: 'weapon',
        system: { cost: n },
        _source: { system: { cost: n } },
        _stats: { compendiumSource: uuidOf(n) },
        updateSource: ({ system }) => {
            if (system === undefined) return;
            item.system = system;
            item._source = { system };
        },
    };
    return item;
}

const held = new Set<string>();
const getDocuments = vi.fn(async (query: { _id__in: string[] }) => {
    for (const id of query._id__in) held.add(id);
    return Promise.resolve([]);
});
const fetchUuid = vi.fn(async (_uuid: string) => Promise.resolve({ img: null, type: 'weapon', system: { damage: '1d10', cost: 0 } }));

beforeEach(() => {
    held.clear();
    vi.stubGlobal('game', { packs: new Map([['wh40k-rpg.weapons', { has: (id: string) => held.has(id), getDocuments }]]) });
    vi.stubGlobal('fromUuid', fetchUuid);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const actorOf = (...items: StubItem[]): { type: string; items: { contents: StubItem[] } } => ({ type: 'dh2-npc', items: { contents: items } });

describe('the batched join (#746)', () => {
    it('fetches an inventory in one request and joins every item', async () => {
        const actor = actorOf(leanWeapon(1), leanWeapon(2), leanWeapon(3));
        expect(await hydrateActorInMemory(actor)).toBe(3);
        expect(getDocuments).toHaveBeenCalledExactlyOnceWith({ _id__in: [idOf(1), idOf(2), idOf(3)] });
        expect(actor.items.contents.map((item) => item.system)).toEqual([1, 2, 3].map((cost) => ({ damage: '1d10', cost })));
    });

    it('fetches a whole world in one request, which the joins then read', async () => {
        const actors = [actorOf(leanWeapon(1), leanWeapon(2)), actorOf(leanWeapon(2), leanWeapon(3))];
        await prefetchActorJoins(actors);
        await Promise.all(actors.map(async (actor) => hydrateActorInMemory(actor)));
        expect(getDocuments).toHaveBeenCalledExactlyOnceWith({ _id__in: [idOf(1), idOf(2), idOf(3)] });
    });
});

describe('a pass with nothing changed (#747)', () => {
    it('reads no compendium document again', async () => {
        const actor = actorOf(leanWeapon(1), leanWeapon(2));
        await hydrateActorInMemory(actor);
        fetchUuid.mockClear();
        expect(await hydrateActorInMemory(actor)).toBe(0);
        expect(fetchUuid).not.toHaveBeenCalled();
    });

    it('joins only the item that was updated, replaced or added', async () => {
        const [first, second] = [leanWeapon(1), leanWeapon(2)];
        const actor = actorOf(first, second);
        await hydrateActorInMemory(actor);
        fetchUuid.mockClear();

        forgetJoined(first);
        await hydrateActorInMemory(actor);
        second._source = { system: { cost: 9 } };
        await hydrateActorInMemory(actor);
        actor.items.contents.push(leanWeapon(3));
        await hydrateActorInMemory(actor);
        expect(fetchUuid.mock.calls.map(([uuid]) => uuid)).toEqual([uuidOf(1), uuidOf(2), uuidOf(3)]);
        expect(second.system).toEqual({ damage: '1d10', cost: 9 });
    });

    it('joins everything again when a compendium document changes', async () => {
        const actor = actorOf(leanWeapon(1), leanWeapon(2));
        await hydrateActorInMemory(actor);
        fetchUuid.mockClear();
        forgetJoined({ pack: 'wh40k-rpg.weapons', parent: null });
        await hydrateActorInMemory(actor);
        expect(fetchUuid).toHaveBeenCalledTimes(2);
    });

    it('tries an item again when its document could not be read', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        fetchUuid.mockRejectedValueOnce(new Error('socket closed'));
        const actor = actorOf(leanWeapon(1));
        expect(await hydrateActorInMemory(actor)).toBe(0);
        expect(await hydrateActorInMemory(actor)).toBe(1);
    });
});
