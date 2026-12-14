import { describe, expect, it, vi } from 'vitest';
import { artStatus, replacementArt, retiredItemArt, retiredPickArt } from './retired-art.ts';

const UUID = 'Compendium.wh40k-rpg.dh2-weapons.Item.autogun000000000';
const SOURCE = 'https://cdn.example/lorc/bolter-gun.svg';
const WITHDRAWN = 'systems/wh40k-rpg/icons/items/guns/gun_12_b.PNG';
const MOVED = 'systems/wh40k-rpg/images/items/dh2/autogun.webp';
const MOVED_NOW = 'systems/wh40k-rpg/packs/images/items/dh2/autogun.webp';

const resolves = (art: string | null): ReturnType<typeof vi.fn<(uuid: string) => Promise<string | null>>> => vi.fn(async () => Promise.resolve(art));

describe('retired art paths (world migration v6)', () => {
    it.each([
        'systems/wh40k-rpg/packs/_vendored-ui/icons/talents/red/r_05.png',
        'systems/wh40k-rpg/packs/_vendored-ui/icons/items/armor/armor_s02.png',
        'systems/wh40k-rpg/icons/psykana/p_01.png',
        WITHDRAWN,
        `/${WITHDRAWN}`,
    ])('reads %s as withdrawn', (path) => {
        expect(artStatus(path)).toEqual({ kind: 'withdrawn' });
    });

    it('follows the DH2 item art to where it moved, without asking the source', async () => {
        const resolve = resolves(SOURCE);
        expect(artStatus(MOVED)).toEqual({ kind: 'moved', path: MOVED_NOW });
        expect(await replacementArt(MOVED, UUID, resolve)).toBe(MOVED_NOW);
        expect(resolve).not.toHaveBeenCalled();
    });

    it.each([MOVED_NOW, 'icons/svg/item-bag.svg', SOURCE])('leaves %s alone', async (path) => {
        expect(artStatus(path)).toEqual({ kind: 'current' });
        expect(await replacementArt(path, UUID, resolves(SOURCE))).toBeNull();
    });

    it("gives a withdrawn icon its compendium source's art", async () => {
        const resolve = resolves(SOURCE);
        expect(await replacementArt(WITHDRAWN, UUID, resolve)).toBe(SOURCE);
        expect(resolve).toHaveBeenCalledWith(UUID);
    });

    it('guesses nothing when the source is missing, empty or retired itself', async () => {
        expect(await replacementArt(WITHDRAWN, null, resolves(SOURCE))).toBeNull();
        expect(await replacementArt(WITHDRAWN, UUID, resolves(null))).toBeNull();
        expect(await replacementArt(WITHDRAWN, UUID, resolves(''))).toBeNull();
        expect(await replacementArt(WITHDRAWN, UUID, resolves('systems/wh40k-rpg/packs/_vendored-ui/icons/items/axes/a.png'))).toBeNull();
        expect(await replacementArt(WITHDRAWN, UUID, resolves(MOVED))).toBe(MOVED_NOW);
    });
});

describe('finding retired art in stored records', () => {
    it('reads an item record and its compendium source', () => {
        expect(retiredItemArt({ _id: 'gun', name: 'Combat Shotgun', img: WITHDRAWN, _stats: { compendiumSource: UUID } })).toEqual({
            id: 'gun',
            name: 'Combat Shotgun',
            path: WITHDRAWN,
            sourceUuid: UUID,
        });
        expect(retiredItemArt({ _id: 'own', name: 'Own', img: WITHDRAWN })).toMatchObject({ sourceUuid: null });
    });

    it('passes over current art, missing art and a record with no id', () => {
        expect(retiredItemArt({ _id: 'gun', name: 'Gun', img: SOURCE })).toBeNull();
        expect(retiredItemArt({ _id: 'gun', name: 'Gun', img: null })).toBeNull();
        expect(retiredItemArt({ name: 'Gun', img: WITHDRAWN })).toBeNull();
    });

    it('finds the builder picks Foundry nested under their dotted UUID keys', () => {
        const picks = {
            Compendium: {
                'wh40k-rpg': {
                    'dh2-weapons': { old: { uuid: UUID, img: WITHDRAWN, weaponTypes: ['sp'] }, fine: { uuid: 'x', img: SOURCE } },
                },
            },
        };
        expect(retiredPickArt(picks)).toEqual([{ keys: ['Compendium', 'wh40k-rpg', 'dh2-weapons', 'old'], path: WITHDRAWN, sourceUuid: UUID }]);
        expect(retiredPickArt({})).toEqual([]);
    });
});
