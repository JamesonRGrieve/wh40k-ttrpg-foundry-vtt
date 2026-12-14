import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYSTEM_ID } from '../constants.ts';
import {
    adoptBaseDocuments,
    adoptCompendiumTokenDocuments,
    type CompendiumDropInput,
    cachedCompendiumActor,
    compendiumActorUuidOf,
    ensureCompendiumTokenActor,
    preloadCompendiumTokenActors,
    shouldPlaceTokenOnly,
    unownedBaseIds,
} from './compendium-token-actors.ts';

const base: CompendiumDropInput = {
    type: 'Actor',
    uuid: 'Compendium.wh40k-rpg.dh2-bestiary.Actor.abcdefghijklmnop',
    actorType: 'dh2-npc',
    isCharacter: false,
    ctrlKey: false,
    importSetting: false,
};

describe('shouldPlaceTokenOnly', () => {
    it('places a compendium NPC or vehicle as a token only', () => {
        expect(shouldPlaceTokenOnly(base)).toBe(true);
        expect(shouldPlaceTokenOnly({ ...base, actorType: 'dh2-terracraft' })).toBe(true);
    });

    it('imports characters (they are linked world actors)', () => {
        expect(shouldPlaceTokenOnly({ ...base, actorType: 'dh2-character', isCharacter: true })).toBe(false);
    });

    it('leaves world actors and non-actor drops to core', () => {
        expect(shouldPlaceTokenOnly({ ...base, uuid: 'Actor.abcdefghijklmnop' })).toBe(false);
        expect(shouldPlaceTokenOnly({ ...base, type: 'Item' })).toBe(false);
        expect(shouldPlaceTokenOnly({ ...base, uuid: undefined })).toBe(false);
    });

    it('imports when the type is unknown (no pack index entry)', () => {
        expect(shouldPlaceTokenOnly({ ...base, actorType: undefined })).toBe(false);
    });

    it('honours the Ctrl override and the import setting', () => {
        expect(shouldPlaceTokenOnly({ ...base, ctrlKey: true })).toBe(false);
        expect(shouldPlaceTokenOnly({ ...base, importSetting: true })).toBe(false);
    });
});

describe('compendiumActorUuidOf', () => {
    it('reads the flag, ignoring blanks and non-strings', () => {
        type FlagValue = string | number | undefined;
        const token = (value: FlagValue): { getFlag: () => FlagValue } => ({ getFlag: () => value });
        expect(compendiumActorUuidOf(token(base.uuid))).toBe(base.uuid);
        expect(compendiumActorUuidOf(token(''))).toBeNull();
        expect(compendiumActorUuidOf(token(undefined))).toBeNull();
        expect(compendiumActorUuidOf(token(7))).toBeNull();
    });
});

describe('ensureCompendiumTokenActor', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    interface MockToken {
        getFlag: (scope: string, key: string) => string | undefined;
        actorLink: boolean;
        isLazyDelta: boolean;
        reset: () => void;
        delta: { _createSyntheticActor: (options: { reinitializeCollections: boolean }) => void };
        object: { renderFlags: { set: (flags: { redraw: boolean }) => void } };
        calls: string[];
    }

    function mockToken(uuid: string, isLazyDelta: boolean): MockToken {
        const calls: string[] = [];
        return {
            getFlag: (scope, key) => (scope === SYSTEM_ID && key === 'compendiumActor' ? uuid : undefined),
            actorLink: false,
            isLazyDelta,
            reset: () => calls.push('reset'),
            delta: { _createSyntheticActor: () => calls.push('rebuild') },
            object: { renderFlags: { set: () => calls.push('redraw') } },
            calls,
        };
    }

    it('caches the compendium actor and rebuilds a synthetic actor materialised without it', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.rebuildRebuild0001';
        const actor = { documentName: 'Actor', name: 'Hive Ganger' };
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue(actor));
        const token = mockToken(uuid, false);

        await ensureCompendiumTokenActor(token);

        expect(cachedCompendiumActor(uuid)).toBe(actor);
        expect(token.calls).toEqual(['rebuild', 'reset', 'redraw']);
    });

    it('does not rebuild a still-lazy delta (it will build from the cache on first access)', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.lazyLazyLazy0002';
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ documentName: 'Actor' }));
        const token = mockToken(uuid, true);
        await ensureCompendiumTokenActor(token);
        expect(token.calls).toEqual([]);
    });

    it('loads each UUID once and skips tokens without the flag', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.onceOnceOnce0003';
        const fromUuidSpy = vi.fn().mockResolvedValue({ documentName: 'Actor' });
        vi.stubGlobal('fromUuid', fromUuidSpy);
        const plain = { ...mockToken('', false), getFlag: (): undefined => undefined };
        await preloadCompendiumTokenActors([{ tokens: [mockToken(uuid, true), mockToken(uuid, true), plain] }]);
        expect(fromUuidSpy).toHaveBeenCalledTimes(1);
    });

    it('ignores a UUID that resolves to a non-Actor', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Item.notAnActor000004';
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ documentName: 'Item' }));
        const token = mockToken(uuid, false);
        await ensureCompendiumTokenActor(token);
        expect(cachedCompendiumActor(uuid)).toBeNull();
        expect(token.calls).toEqual([]);
    });
});

describe('unownedBaseIds', () => {
    it('lists the base ids the delta neither holds nor tombstones', () => {
        const delta = [{ _id: 'heldHeldHeld0001' }, { _id: 'tombTombTomb0002', _tombstone: true }, { _id: null }];
        expect(unownedBaseIds(['heldHeldHeld0001', 'tombTombTomb0002', 'newNewNewNew0003'], delta)).toEqual(['newNewNewNew0003']);
    });

    it('lists nothing when the delta owns every base document', () => {
        expect(unownedBaseIds(['aaaaaaaaaaaaaaa1'], [{ _id: 'aaaaaaaaaaaaaaa1' }])).toEqual([]);
        expect(unownedBaseIds([], [])).toEqual([]);
    });
});

describe('adoptBaseDocuments (#779)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    interface CreateCall {
        name: string;
        ids: string[];
        options: { keepId: boolean };
    }

    /** A base collection keyed by id, each document's source carrying its id. */
    function collection(ids: string[]): Map<string, { toObject: () => { _id: string } }> {
        return new Map(ids.map((id) => [id, { toObject: () => ({ _id: id }) }]));
    }

    interface MockAdoptableToken {
        getFlag: (scope: string, key: string) => string | undefined;
        actorLink: boolean;
        isLazyDelta: boolean;
        reset: () => void;
        delta: { _createSyntheticActor: () => void; _source: { items: Array<{ _id: string }>; effects: Array<{ _id: string }> } };
        actor: { createEmbeddedDocuments: (name: 'Item' | 'ActiveEffect', data: object[], options: { keepId: boolean }) => Promise<object[]> };
        calls: CreateCall[];
    }

    /** A token-only token whose delta owns `owned` items; its synthetic actor records each create. */
    function adoptableToken(uuid: string, owned: string[], actorLink = false): MockAdoptableToken {
        const calls: CreateCall[] = [];
        return {
            getFlag: (scope, key) => (scope === SYSTEM_ID && key === 'compendiumActor' ? uuid : undefined),
            actorLink,
            isLazyDelta: true,
            reset: () => undefined,
            delta: { _createSyntheticActor: () => undefined, _source: { items: owned.map((_id) => ({ _id })), effects: [] } },
            actor: {
                createEmbeddedDocuments: async (name, data, options) => {
                    calls.push({ name, ids: data.map((entry) => ('_id' in entry && typeof entry._id === 'string' ? entry._id : '')), options });
                    Object.assign(options, { parentUuid: 'Scene.s.Token.t' });
                    return Promise.resolve(data);
                },
            },
            calls,
        };
    }

    async function cacheBase(uuid: string, items: string[], effects: string[]): Promise<void> {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ documentName: 'Actor', items: collection(items), effects: collection(effects) }));
        await ensureCompendiumTokenActor(adoptableToken(uuid, []));
    }

    it('copies each base item and effect the delta lacks into it, keeping its id', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.adoptAdoptAd0005';
        await cacheBase(uuid, ['clawClawClaw0001', 'blindBlindBl0002'], ['auraAuraAura0003']);
        const token = adoptableToken(uuid, ['clawClawClaw0001']);

        expect(await adoptBaseDocuments(token)).toBe(2);
        expect(token.calls).toEqual([
            { name: 'Item', ids: ['blindBlindBl0002'], options: { keepId: true, parentUuid: 'Scene.s.Token.t' } },
            { name: 'ActiveEffect', ids: ['auraAuraAura0003'], options: { keepId: true, parentUuid: 'Scene.s.Token.t' } },
        ]);
        // Each write got its own options object: the item create's parent never reached the effect create.
        expect(token.calls[0]?.options).not.toBe(token.calls[1]?.options);
    });

    it('writes nothing when the delta already owns every base document', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.ownedOwnedOw0006';
        await cacheBase(uuid, ['clawClawClaw0001'], []);
        const token = adoptableToken(uuid, ['clawClawClaw0001']);
        expect(await adoptBaseDocuments(token)).toBe(0);
        expect(token.calls).toEqual([]);
    });

    it('leaves linked tokens, unflagged tokens and uncached bases alone', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.linkedLinked0007';
        await cacheBase(uuid, ['clawClawClaw0001'], []);
        const linked = adoptableToken(uuid, [], true);
        const unflagged = { ...adoptableToken(uuid, []), getFlag: (): undefined => undefined };
        const uncached = adoptableToken('Compendium.wh40k-rpg.pack.Actor.neverLoadedN0008', []);
        expect(await adoptBaseDocuments(linked)).toBe(0);
        expect(await adoptBaseDocuments(unflagged)).toBe(0);
        expect(await adoptBaseDocuments(uncached)).toBe(0);
        expect([...linked.calls, ...unflagged.calls, ...uncached.calls]).toEqual([]);
    });

    it('loads and adopts across every scene, skipping unflagged tokens', async () => {
        const uuid = 'Compendium.wh40k-rpg.pack.Actor.scenesScenes0009';
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ documentName: 'Actor', items: collection(['clawClawClaw0001']), effects: collection([]) }));
        const first = adoptableToken(uuid, []);
        const second = adoptableToken(uuid, []);
        const plain = { ...adoptableToken(uuid, []), getFlag: (): undefined => undefined };
        expect(await adoptCompendiumTokenDocuments([{ tokens: [first, plain] }, { tokens: [second] }])).toBe(2);
        expect(first.calls.map((call) => call.ids)).toEqual([['clawClawClaw0001']]);
        expect(second.calls.map((call) => call.ids)).toEqual([['clawClawClaw0001']]);
        expect(plain.calls).toEqual([]);
    });
});
