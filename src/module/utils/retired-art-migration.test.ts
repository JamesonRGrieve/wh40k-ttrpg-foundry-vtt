import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { type ArtActor, type ArtScene, type ArtWorldItem, collectRetiredArt, repairRetiredArt } from './retired-art-migration.ts';

const UUID = 'Compendium.wh40k-rpg.dh2-weapons.Item.autogun000000000';
const GONE = 'Compendium.wh40k-rpg.dh2-weapons.Item.gone000000000000';
const ART = 'https://cdn.example/lorc/bolter-gun.svg';
const WITHDRAWN = 'systems/wh40k-rpg/icons/items/guns/gun_12_b.PNG';
const MOVED = 'systems/wh40k-rpg/images/items/dh2/autogun.webp';
const MOVED_NOW = 'systems/wh40k-rpg/packs/images/items/dh2/autogun.webp';

interface ItemRecord {
    _id: string;
    name: string;
    img: string;
    _stats: { compendiumSource: string | null };
}

const record = (id: string, img: string, compendiumSource: string | null = UUID): ItemRecord => ({ _id: id, name: id, img, _stats: { compendiumSource } });

/** An actor whose writes are recorded. */
interface RecordingActor extends ArtActor {
    items: Array<{ _source: ItemRecord }>;
    update: Mock<ArtActor['update']>;
    updateEmbeddedDocuments: Mock<ArtActor['updateEmbeddedDocuments']>;
}

function makeActor(name: string, records: ItemRecord[], flags: ArtActor['flags'] = {}): RecordingActor {
    const updateEmbeddedDocuments = vi.fn<ArtActor['updateEmbeddedDocuments']>(async () => Promise.resolve([]));
    const update = vi.fn<ArtActor['update']>(async () => Promise.resolve({}));
    return { name, items: records.map((source) => ({ _source: source })), flags, update, updateEmbeddedDocuments };
}

function makeScene(name: string, token: { actorLink?: boolean; actor: ArtActor | null; delta: ItemRecord[] | null }): ArtScene {
    const delta = token.delta === null ? null : { _source: { items: token.delta } };
    return { name, tokens: [{ name: 'Mook', actorLink: token.actorLink ?? false, actor: token.actor, delta }] };
}

const resolve = async (uuid: string): Promise<string | null> => Promise.resolve(uuid === UUID ? ART : null);

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe('retired art migration (v6)', () => {
    it("repairs a world actor's items in one undiffed write, and leaves current art alone", async () => {
        const npc = makeActor('NPC', [record('gun', WITHDRAWN), record('rifle', MOVED), record('fine', ART)]);

        const result = await repairRetiredArt(collectRetiredArt({ actors: [npc], items: [], scenes: [] }), resolve);

        expect(result).toEqual({ repaired: 2, left: [] });
        expect(npc.updateEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith(
            'Item',
            [
                { _id: 'gun', img: ART },
                { _id: 'rifle', img: MOVED_NOW },
            ],
            { diff: false },
        );
    });

    it('repairs a world item', async () => {
        const update = vi.fn<ArtWorldItem['update']>(async () => Promise.resolve({}));
        await repairRetiredArt(collectRetiredArt({ actors: [], items: [{ _source: record('pistol', WITHDRAWN), update }], scenes: [] }), resolve);
        expect(update).toHaveBeenCalledExactlyOnceWith({ img: ART }, { diff: false });
    });

    it("repairs the items an unlinked token's delta stores, on every scene, and no inherited one", async () => {
        const first = makeActor('Mook', [record('gun', WITHDRAWN), record('inherited', WITHDRAWN)]);
        const second = makeActor('Mook', []);
        const scenes = [
            makeScene('Underhive', { actor: first, delta: [record('gun', WITHDRAWN)] }),
            makeScene('Dome', { actor: second, delta: [record('axe', WITHDRAWN)] }),
        ];

        await repairRetiredArt(collectRetiredArt({ actors: [], items: [], scenes }), resolve);

        expect(first.updateEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith('Item', [{ _id: 'gun', img: ART }], { diff: false });
        expect(second.updateEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith('Item', [{ _id: 'axe', img: ART }], { diff: false });
    });

    it('leaves a linked token to its world actor, and passes over a token with no delta', () => {
        const linked = makeScene('A', { actorLink: true, actor: makeActor('PC', []), delta: [record('gun', WITHDRAWN)] });
        const bare = makeScene('B', { actor: makeActor('Mook', []), delta: null });
        expect(collectRetiredArt({ actors: [], items: [], scenes: [linked, bare] })).toEqual([]);
    });

    it("repairs the origin builder's saved equipment picks where Foundry nested them", async () => {
        const picks = { Compendium: { 'wh40k-rpg': { 'dh2-weapons': { autogun: { uuid: UUID, img: WITHDRAWN } } } } };
        const pc = makeActor('A.Z.', [], { 'wh40k-rpg': { originPathBuilderState: { equipmentSelections: picks } } });

        const result = await repairRetiredArt(collectRetiredArt({ actors: [pc], items: [], scenes: [] }), resolve);

        expect(result.repaired).toBe(1);
        const repaired = { Compendium: { 'wh40k-rpg': { 'dh2-weapons': { autogun: { img: ART } } } } };
        expect(pc.update).toHaveBeenCalledExactlyOnceWith(
            { flags: { 'wh40k-rpg': { originPathBuilderState: { equipmentSelections: repaired } } } },
            { diff: false },
        );
    });

    it('still repairs a path the compendium join hid after the collecting pass', async () => {
        const gun = record('gun', WITHDRAWN);
        const npc = makeActor('NPC', [gun]);
        const repairs = collectRetiredArt({ actors: [npc], items: [], scenes: [] });
        gun.img = ART; // the join lands: in memory only, the server still stores the old path

        await repairRetiredArt(repairs, resolve);

        expect(npc.updateEmbeddedDocuments).toHaveBeenCalledExactlyOnceWith('Item', [{ _id: 'gun', img: ART }], { diff: false });
    });

    it('leaves and reports what has no current art, without guessing', async () => {
        const npc = makeActor('NPC', [record('lost', WITHDRAWN, GONE), record('own', WITHDRAWN, null)]);

        const result = await repairRetiredArt(collectRetiredArt({ actors: [npc], items: [], scenes: [] }), resolve);

        expect(npc.updateEmbeddedDocuments).not.toHaveBeenCalled();
        expect(result).toEqual({ repaired: 0, left: [`NPC: ${WITHDRAWN} (source ${GONE})`, `NPC: ${WITHDRAWN} (source none)`] });
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(GONE));
    });

    it('keeps going when a write fails or a token has no actor', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const failing = makeActor('Broken', [record('gun', WITHDRAWN)]);
        failing.updateEmbeddedDocuments.mockRejectedValue(new Error('boom'));
        const next = makeActor('Next', [record('gun', WITHDRAWN)]);
        const orphan = makeScene('Dome', { actor: null, delta: [record('axe', WITHDRAWN)] });

        const result = await repairRetiredArt(collectRetiredArt({ actors: [failing, next], items: [], scenes: [orphan] }), resolve);

        expect(next.updateEmbeddedDocuments).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ repaired: 1, left: ['Broken: 1 not written', 'Dome: Mook: 1 not written'] });
    });

    it('asks each compendium source once', async () => {
        const ask = vi.fn(resolve);
        const actors = [makeActor('One', [record('a', WITHDRAWN), record('b', WITHDRAWN)]), makeActor('Two', [record('a', WITHDRAWN)])];
        await repairRetiredArt(collectRetiredArt({ actors, items: [], scenes: [] }), ask);
        expect(ask).toHaveBeenCalledTimes(1);
    });
});
