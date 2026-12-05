/**
 * Regression tests: the compendium join carries a canonical item's nested items
 * (a psychic power's attack specials) onto a lean owned copy, in memory.
 *
 * Nested items live in `flags['wh40k-rpg'].nested`, not `system`. The join copied
 * only `system` and `img`, so a character who owned Psychic Shriek rolled it without
 * the Concussive (1) the book prints, even once the compendium power carried it.
 */
import { afterEach, describe, expect, it, type Mock, vi } from 'vitest';
import { hydrateActorInMemory } from './compendium-hydrate.ts';

const SHRIEK = 'Compendium.wh40k-rpg.dh2-core-items-psychic-powers.Item.Xr8tGnK4wPbY6mJq';
const CONCUSSIVE = { _id: 'PsyShriekConc001', name: 'Concussive', type: 'attackSpecial', system: { enabled: true, hasLevel: true, level: 1 } };

type NestedFlags = { 'wh40k-rpg'?: { nested?: object[] } };

interface OwnedPower {
    id: string;
    name: string;
    img: null;
    type: string;
    system: { prCost: number };
    _source: { system: { prCost: number }; flags: NestedFlags };
    _stats: { compendiumSource: string };
    updateSource: Mock<(changes: object, options?: object) => void>;
}

function ownedShriek(flags: NestedFlags = {}): OwnedPower {
    return {
        id: 'shriek',
        name: 'Psychic Shriek',
        img: null,
        type: 'psychicPower',
        system: { prCost: 3 },
        _source: { system: { prCost: 3 }, flags },
        _stats: { compendiumSource: SHRIEK },
        updateSource: vi.fn(),
    };
}

function actorOwning(item: OwnedPower): { name: string; items: { contents: OwnedPower[] }; reset: Mock<() => void> } {
    return { name: 'Psyker', items: { contents: [item] }, reset: vi.fn() };
}

/** The canonical power: the same system as the owned copy, plus its nested special. */
function stubCanonical(nested: object[]): void {
    vi.stubGlobal(
        'fromUuid',
        vi.fn(async (uuid: string) =>
            Promise.resolve(
                uuid === SHRIEK
                    ? { img: null, type: 'psychicPower', system: { prCost: 3 }, _source: { system: { prCost: 3 }, flags: { 'wh40k-rpg': { nested } } } }
                    : null,
            ),
        ),
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('the compendium join carries nested attack specials', () => {
    it('gives a lean owned power the canonical Concussive (1), merged into its flags', async () => {
        stubCanonical([CONCUSSIVE]);
        const shriek = ownedShriek();
        const actor = actorOwning(shriek);

        await expect(hydrateActorInMemory(actor)).resolves.toBe(1);

        const flagWrite = shriek.updateSource.mock.calls.map((call) => call[0]).find((changes) => 'flags' in changes);
        expect(flagWrite).toEqual({ flags: { 'wh40k-rpg': { nested: [CONCUSSIVE] } } });
        expect(actor.reset).toHaveBeenCalledOnce();
    });

    it('keeps the nested list an owned power already stores (persisted wins)', async () => {
        stubCanonical([CONCUSSIVE]);
        const own = { ...CONCUSSIVE, system: { enabled: false, hasLevel: true, level: 1 } };
        const shriek = ownedShriek({ 'wh40k-rpg': { nested: [own] } });

        await expect(hydrateActorInMemory(actorOwning(shriek))).resolves.toBe(0);
        expect(shriek.updateSource).not.toHaveBeenCalled();
    });

    it('does nothing when the canonical item nests nothing', async () => {
        stubCanonical([]);
        const shriek = ownedShriek();

        await expect(hydrateActorInMemory(actorOwning(shriek))).resolves.toBe(0);
        expect(shriek.updateSource).not.toHaveBeenCalled();
    });
});
