/**
 * Unit tests for the in-memory compendium hydration join.
 *
 * Covers the pure merge (`buildHydratedSystem`, persisted-wins) and the
 * resilience contract of `buildHydrationPatches`: it runs on a hot
 * prep/render path, so a compendium ref that can't resolve (a `fromUuid`
 * throw — e.g. a not-yet-ready `documentClass` surfacing as
 * "...reading 'database'") must be SKIPPED, never propagated. An
 * unguarded throw here became an unhandled rejection via the `void`ed
 * `createActor` hook / a crashed sheet render.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildActorVariantJoin, buildHydratedSystem, buildHydrationPatches, hydrateActorInMemory } from './compendium-hydrate.ts';
import { packMetadata } from './testing/pack-metadata.ts';
import { rememberLineVariantSource } from './utils/item-variant-utils.ts';

/** Minimal structural shape matching the slice of an owned item `buildHydrationPatches` reads. */
interface MockItem {
    id: string | null;
    name: string | null;
    img: string | null;
    type: string;
    system: Record<string, number | string>;
    _stats?: { compendiumSource?: string | null };
}
const actorWith = (...items: MockItem[]): { items: { contents: MockItem[] } } => ({ items: { contents: items } });

const leanWeapon: MockItem = {
    id: 'i1',
    name: 'Bolt Pistol',
    img: null,
    type: 'weapon',
    system: { cost: 7 },
    _stats: { compendiumSource: 'Compendium.wh40k-rpg.dh2-weapons.Item.abc' },
};

describe('buildHydratedSystem (persisted-wins merge)', () => {
    it('overlays the actor-persisted fields on the canonical source body', () => {
        const merged = buildHydratedSystem({ damage: '1d10', nested: { x: 1, y: 2 }, cost: 0 }, { cost: 5, nested: { y: 9 } });
        expect(merged).toEqual({ damage: '1d10', nested: { x: 1, y: 9 }, cost: 5 });
    });
});

describe('buildHydrationPatches — resilience on the hot prep/render path', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('SKIPS an item whose fromUuid throws — never propagates (resolves to [])', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.stubGlobal('fromUuid', vi.fn().mockRejectedValue(new Error("Cannot read properties of undefined (reading 'database')")));
        await expect(buildHydrationPatches(actorWith(leanWeapon))).resolves.toEqual([]);
    });

    it('skips an item whose ref resolves to null', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue(null));
        await expect(buildHydrationPatches(actorWith(leanWeapon))).resolves.toEqual([]);
    });

    it('leaves a self-contained item (no compendiumSource / variantOf) untouched without calling fromUuid', async () => {
        const fromUuidSpy = vi.fn();
        vi.stubGlobal('fromUuid', fromUuidSpy);
        const selfContained: MockItem = { id: 'i2', name: 'Natural Claws', img: null, type: 'weapon', system: {} };
        await expect(buildHydrationPatches(actorWith(selfContained))).resolves.toEqual([]);
        expect(fromUuidSpy).not.toHaveBeenCalled();
    });

    it('produces a patch (canonical body, persisted fields winning) when the ref resolves', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: 'icons/bolt.webp', system: { damage: '1d10+5', cost: 0 } }));
        const patches = await buildHydrationPatches(actorWith(leanWeapon));
        expect(patches).toHaveLength(1);
        expect(patches[0]).toMatchObject({ _id: 'i1', system: { damage: '1d10+5', cost: 7 } });
    });

    /**
     * #574: a LEAN embed (no `system` on disk) lost its canonical description on
     * hydration. Two mechanisms, both exercised here against the exact shapes of
     * the Adeptus Astartes Dreadnought's Walker trait:
     *   - the canonical `description` is a per-line variant container
     *     (`{ rt: { value } }`). `updateSource` re-cleans WITHOUT `_migrateData`,
     *     so the container must be materialized to the owning line here or the
     *     schema strips the unknown `rt` key → empty description.
     *   - the lean overlay's schema-default empty strings (`description.value`,
     *     `descriptionText`) must not clobber the canonical's real text.
     */
    it('resolves a canonical per-line description and keeps flat text through the lean overlay (#574)', async () => {
        vi.stubGlobal(
            'fromUuid',
            vi.fn().mockResolvedValue({
                img: null,
                system: {
                    description: { rt: { value: '<p>Walker rules</p>' } },
                    descriptionText: 'Walker rules',
                    gameSystems: ['rt'],
                },
            }),
        );
        const patches = await buildHydrationPatches({
            system: { gameSystem: 'dw' },
            items: {
                contents: [
                    {
                        id: 't1',
                        name: 'Walker',
                        img: null,
                        type: 'vehicleTrait',
                        // The derived defaults a lean embed presents: empty description text.
                        system: { description: { value: '', chat: '', summary: '' }, descriptionText: '' },
                        _stats: { compendiumSource: 'Compendium.wh40k-rpg.hb-generic-items-vehicle-traits.Item.fLE0SYIIfp7Ecx09' },
                    },
                ],
            },
        });
        expect(patches).toHaveLength(1);
        const sys = patches[0]?.['system'] as { description?: { value?: string }; descriptionText?: string };
        // The per-line container is collapsed to its branch — never left as `{ rt: … }`.
        expect(sys.description).not.toHaveProperty('rt');
        expect(sys.description?.value).toBe('<p>Walker rules</p>');
        // The flat canonical text is NOT clobbered by the overlay's empty default.
        expect(sys.descriptionText).toBe('Walker rules');
    });

    it('still lets a genuinely customised (non-empty) persisted description win — no over-correction (#574)', async () => {
        // Canonical carries an extra field (`weight`) the lean overlay lacks, so a
        // patch is produced (the join is not a no-op) and we can assert the
        // authored, non-empty description still wins over the canonical body.
        vi.stubGlobal(
            'fromUuid',
            vi.fn().mockResolvedValue({ img: null, system: { description: { value: 'Canonical text', chat: '', summary: '' }, weight: 5 } }),
        );
        const patches = await buildHydrationPatches({
            system: { gameSystem: 'dh2' },
            items: {
                contents: [
                    {
                        id: 'c1',
                        name: 'Custom',
                        img: null,
                        type: 'trait',
                        system: { description: { value: 'Actor override', chat: '', summary: '' } },
                        _stats: { compendiumSource: 'Compendium.wh40k-rpg.dh2-traits.Item.c' },
                    },
                ],
            },
        });
        expect(patches).toHaveLength(1);
        const sys = patches[0]?.['system'] as { description?: { value?: string }; weight?: number };
        expect(sys.description?.value).toBe('Actor override');
        expect(sys.weight).toBe(5);
    });

    /**
     * The canonical a join fetches was flattened to the WORLD line when it
     * loaded. A BC psyker's copy of a BC/DH1 power must join the BC branch, from
     * the canonical's recorded unflattened source — and an unedited DH1 value
     * already stored on the copy is re-pointed to BC, in memory only.
     */
    it("joins a multi-line canonical on the OWNER's line, not the world line the canonical loaded on", async () => {
        const pristine = { range: { bc: '15 metres x Psy Rating', dh1: '100m' }, focusPower: { bc: { modifier: 10 }, dh1: { modifier: 0, threshold: 11 } } };
        const worldFlat = { range: '100m', focusPower: { modifier: 0, threshold: 11 } };
        const canonical = { type: 'psychicPower', img: null, system: worldFlat, _source: { system: worldFlat } };
        rememberLineVariantSource(canonical, pristine);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue(canonical));
        const item = {
            id: 'p1',
            name: 'Fire Bolt',
            img: null,
            type: 'psychicPower',
            system: structuredClone(worldFlat),
            _stats: { compendiumSource: 'Compendium.wh40k-rpg.bc-psychic-powers.Item.fb' },
        };

        const patches = await buildHydrationPatches({ type: 'bc-character', system: {}, items: { contents: [item] } });
        expect(patches).toHaveLength(1);
        expect(patches[0]?.['system']).toEqual({ range: '15 metres x Psy Rating', focusPower: { modifier: 10 } });

        // The same canonical, owned on its world line (a DH1 actor), needs no patch.
        await expect(buildHydrationPatches({ type: 'dh1-character', system: {}, items: { contents: [item] } })).resolves.toEqual([]);
    });
});

/**
 * The actor-level join: a named individual authored as a `variantOf` an unnamed
 * class (the *Excrucian* → the Devastation-class Cruiser) stores only what makes
 * it that individual and inherits the class's stats at load.
 *
 * Same contract as the item join it mirrors — persisted wins, in memory only,
 * best-effort on a hot render path — plus a bound on the chain walk, because
 * authored data can contain a cycle and this must not hang.
 */
describe('buildActorVariantJoin — a named individual inherits its class', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    /** A named individual: no inventory, just its own system payload and a name. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: an untyped Foundry actor system payload is the input under test
    const named = (system: Record<string, unknown>): { items: { contents: [] }; name: string; system: Record<string, unknown> } => ({
        items: { contents: [] },
        name: 'Excrucian',
        system,
    });

    it('returns null for an actor that is its own base, without calling fromUuid', async () => {
        const fromUuidSpy = vi.fn();
        vi.stubGlobal('fromUuid', fromUuidSpy);
        await expect(buildActorVariantJoin(named({ variantOf: '', armour: 20 }))).resolves.toBeNull();
        expect(fromUuidSpy).not.toHaveBeenCalled();
    });

    it('inherits the class stats the individual does not state', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { armour: 20, hullIntegrity: { max: 70 }, turretRating: 2 } }));
        const joined = await buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.base', notes: { rt: 'Karrad Vall honour guard' } }));
        expect(joined).toMatchObject({ armour: 20, hullIntegrity: { max: 70 }, turretRating: 2, notes: { rt: 'Karrad Vall honour guard' } });
    });

    it('lets the individual OVERRIDE a class stat it does state', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { armour: 20, turretRating: 2 } }));
        const joined = await buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.base', turretRating: 5 }));
        expect(joined).toMatchObject({ armour: 20, turretRating: 5 });
    });

    it('walks a chain, nearer base overriding the further one', async () => {
        const chainedResolve = vi
            .fn()
            .mockResolvedValueOnce({ img: null, system: { variantOf: 'Compendium.x.Actor.root', armour: 22, speed: 5 } })
            .mockResolvedValueOnce({ img: null, system: { armour: 20, speed: 4, detection: 10 } });
        vi.stubGlobal('fromUuid', chainedResolve);
        const joined = await buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.mid', speed: 9 }));
        expect(joined).toMatchObject({ armour: 22, speed: 9, detection: 10 });
    });

    it('stops on a variantOf cycle instead of hanging', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { variantOf: 'Compendium.x.Actor.self', armour: 20 } }));
        const joined = await buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.self', speed: 5 }));
        expect(joined).toMatchObject({ armour: 20, speed: 5 });
    });

    it('returns null — never throws — when the base cannot be resolved', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockRejectedValue(new Error("Cannot read properties of undefined (reading 'database')")));
        await expect(buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.base', speed: 5 }))).resolves.toBeNull();
    });

    it('returns null when the join would be a no-op, so the actor is not reset needlessly', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { armour: 20 } }));
        await expect(buildActorVariantJoin(named({ variantOf: 'Compendium.x.Actor.base', armour: 20 }))).resolves.toBeNull();
    });
});

/**
 * Foundry seals every DataModel `_source` and builds the system model with
 * `copy: false`, so a document's `_source.system` is itself sealed. A schema
 * field with `required: false` and no `initial` (origin-path `effectText`,
 * talent `specialization`) is absent from a lean item, and a RECURSIVE
 * `updateSource` then tries to add it to the sealed object — the live
 * "Cannot add property effectText, object is not extensible" crash on token
 * create. The join must commit `system` as a wholesale replacement.
 */
describe('hydrateActorInMemory — commits onto a sealed source', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    type SystemPayload = Record<string, string | number>;
    interface SealedDoc {
        _source: { system: SystemPayload };
        readonly system: SystemPayload;
        updateSource: (changes: { system?: SystemPayload }, options?: { recursive: false }) => void;
    }

    /** A document whose `updateSource` mirrors Foundry's commit: per-key into the sealed system unless `recursive: false`. */
    const sealedDoc = (system: SystemPayload): SealedDoc => {
        const source = { system: Object.seal({ ...system }) };
        return {
            _source: source,
            get system() {
                return source.system;
            },
            updateSource(changes, options) {
                const next = changes.system;
                if (next === undefined) return;
                if (options?.recursive === false) source.system = Object.seal({ ...next });
                else Object.assign(source.system, next);
            },
        };
    };

    it('adds a canonical field the lean item lacks without throwing', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { effectText: '<p>Gain a Fate point.</p>', xpCost: 0 } }));
        const doc = sealedDoc({ xpCost: 100 });
        const item = { id: 'o1', name: 'Mind Cleansed', img: null, type: 'originPath', _stats: { compendiumSource: 'Compendium.x.Item.o' }, ...doc };
        const actor = { items: { contents: [item] }, reset: vi.fn() };
        await expect(hydrateActorInMemory(actor)).resolves.toBe(1);
        expect(doc._source.system).toEqual({ effectText: '<p>Gain a Fate point.</p>', xpCost: 100 });
        expect(actor.reset).toHaveBeenCalledOnce();
    });

    it('adds a base field to a named individual without throwing', async () => {
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { specialization: 'Las', armour: 20 } }));
        const doc = sealedDoc({ variantOf: 'Compendium.x.Actor.base', armour: 25 });
        const actor = { items: { contents: [] }, name: 'Excrucian', reset: vi.fn(), ...doc };
        await expect(hydrateActorInMemory(actor)).resolves.toBe(0);
        expect(doc._source.system).toEqual({ variantOf: 'Compendium.x.Actor.base', specialization: 'Las', armour: 25 });
    });

    /**
     * 6499b134f: a canonical body that fails validation (live: a weapon whose
     * compendium damage formula is "-") threw out of `updateSource`, and the boot
     * join awaits every actor, so one bad item stopped the system's `ready`. Each
     * item's commit is now isolated: the bad one is logged and skipped, the rest join.
     */
    it('one item whose canonical body fails validation is skipped; the others still join', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { damage: '1d10' } }));
        const bad = {
            id: 'bad',
            name: 'Broken Stub',
            img: null,
            type: 'weapon',
            _stats: { compendiumSource: 'Compendium.x.Item.bad' },
            ...sealedDoc({ cost: 1 }),
            updateSource: (): void => {
                throw new Error('validation failed: damage "-" is not a formula');
            },
        };
        const goodDoc = sealedDoc({ cost: 2 });
        const good = { id: 'good', name: 'Good Stub', img: null, type: 'weapon', _stats: { compendiumSource: 'Compendium.x.Item.good' }, ...goodDoc };
        const actor = { items: { contents: [bad, good] }, name: 'Mixed Arsenal', reset: vi.fn() };
        await expect(hydrateActorInMemory(actor)).resolves.toBe(1);
        expect(goodDoc._source.system).toEqual({ damage: '1d10', cost: 2 });
        expect(actor.reset).toHaveBeenCalledOnce();
        expect(errors).toHaveBeenCalledWith(expect.stringContaining('skipped item bad on Mixed Arsenal'), expect.any(Error));
    });

    it('an actor whose only joinable item fails is left unreset, and the join still resolves', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, system: { damage: '1d10' } }));
        const bad = {
            id: 'bad',
            name: 'Broken Stub',
            img: null,
            type: 'weapon',
            _stats: { compendiumSource: 'Compendium.x.Item.bad' },
            ...sealedDoc({ cost: 1 }),
            updateSource: (): void => {
                throw new Error('validation failed');
            },
        };
        const actor = { items: { contents: [bad] }, name: 'Lone Stub', reset: vi.fn() };
        await expect(hydrateActorInMemory(actor)).resolves.toBe(0);
        expect(actor.reset).not.toHaveBeenCalled();
    });
});

/**
 * Live in voidship-escapade: a lean stub's `_source.system` is cleaned through
 * its schema, so every field it never stored holds the schema initial. Those
 * initials used to win the join, turning every lean weapon into a primitive
 * melee weapon and every lean armour into AP 0.
 */
describe('schema initials defer to the canonical body', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    const weaponDefaults = {
        class: 'melee',
        type: 'primitive',
        damage: { type: 'impact', bonus: 0, penetration: 0 },
        special: [],
        requiredTraining: undefined,
        specialization: '',
    };
    const canonicalLaspistol = {
        class: 'pistol',
        type: 'las',
        damage: { type: 'energy', bonus: 2, penetration: 0 },
        special: ['reliable'],
        requiredTraining: 'Las',
    };

    it('keeps the canonical value where the persisted value is only the schema initial', () => {
        const persisted = {
            class: 'melee',
            type: 'primitive',
            damage: { type: 'impact', bonus: 0, penetration: 0 },
            special: [],
            requiredTraining: undefined,
            specialization: '',
        };
        expect(buildHydratedSystem(canonicalLaspistol, persisted, weaponDefaults)).toEqual({ ...canonicalLaspistol, specialization: '' });
    });

    it('still lets a value the actor genuinely stored win', () => {
        const persisted = { class: 'basic', type: 'primitive', damage: { type: 'impact', bonus: 5, penetration: 0 }, special: [], specialization: 'Las' };
        expect(buildHydratedSystem(canonicalLaspistol, persisted, weaponDefaults)).toEqual({
            class: 'basic',
            type: 'las',
            damage: { type: 'energy', bonus: 5, penetration: 0 },
            special: ['reliable'],
            requiredTraining: 'Las',
            specialization: 'Las',
        });
    });

    /**
     * #484 reverse staleness: a linked talent stored before its canonical gained
     * `modifiers.skills.medicae = 20` carries the schema's EMPTY modifiers block.
     * Empty maps merge (they hold no key to win) and zeroed/empty-array leaves are
     * schema initials, so the stale block cannot shadow the canonical +20.
     */
    it('a stale empty modifiers block does not shadow the canonical modifiers (#484)', () => {
        const emptyModifiers = {
            characteristics: {},
            skills: {},
            combat: { attack: 0, damage: 0, penetration: 0, defense: 0, initiative: 0, speed: 0 },
            resources: { wounds: 0, fate: 0, insanity: 0, corruption: 0 },
            other: [],
            situational: { characteristics: [], skills: [], combat: [] },
        };
        const canonical = { identifier: 'superiorChirurgeon', modifiers: { ...structuredClone(emptyModifiers), skills: { medicae: 20 } } };
        const persisted = { identifier: 'superiorChirurgeon', modifiers: structuredClone(emptyModifiers) };
        const merged = buildHydratedSystem(canonical, persisted, { identifier: '', modifiers: structuredClone(emptyModifiers) });
        expect(merged['modifiers']).toEqual(canonical.modifiers);
    });

    it('reads the defaults from the item type DataModel in the join', async () => {
        vi.stubGlobal('CONFIG', { Item: { dataModels: { armour: { cleanData: () => ({ armourPoints: { body: 0, head: 0 }, coverage: [] }) } } } });
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, type: 'armour', system: { armourPoints: { body: 4, head: 0 }, coverage: ['body'] } }));
        const leanArmour = {
            id: 'a1',
            name: 'Flak Vest',
            img: null,
            type: 'armour',
            system: { armourPoints: { body: 0, head: 0 }, coverage: [] },
            _stats: { compendiumSource: 'Compendium.x.Item.flak' },
        };
        const patches = await buildHydrationPatches({ items: { contents: [leanArmour] } });
        expect(patches[0]).toMatchObject({ system: { armourPoints: { body: 4, head: 0 }, coverage: ['body'] } });
    });
});

/**
 * #583 triage warned: treating "stored == default" as unset would refill an
 * emptied magazine from the canonical full clip on every load. Instance state
 * always wins, default or not.
 */
describe('instance state is never deferred to canonical', () => {
    const defaults = {
        class: 'melee',
        clip: { max: 0, value: 0, magazine: [] },
        jammed: false,
        state: { equipped: false, identified: true },
        uses: { value: null, max: null },
        quantity: 1,
    };

    it('keeps an emptied magazine empty', () => {
        const canonical = { class: 'pistol', clip: { max: 12, value: 12, magazine: [{ ammoUuid: '', count: 12 }] } };
        const persisted = { class: 'melee', clip: { max: 0, value: 0, magazine: [] } };
        expect(buildHydratedSystem(canonical, persisted, defaults)).toEqual({ class: 'pistol', clip: { max: 12, value: 0, magazine: [] } });
    });

    it('a stored null XP cost takes the printed cost; a stored number, 0 included, keeps its own', () => {
        const canonical = { cost: 400, prCost: 4 };
        expect(buildHydratedSystem(canonical, { cost: null, prCost: 1 }, defaults)).toMatchObject({ cost: 400 });
        expect(buildHydratedSystem(canonical, { cost: 0 }, defaults)).toMatchObject({ cost: 0 });
        expect(buildHydratedSystem(canonical, { cost: 250 }, defaults)).toMatchObject({ cost: 250 });
    });

    it('keeps runtime state at its default even where the canonical differs', () => {
        const canonical = { jammed: true, state: { equipped: true, identified: false }, uses: { value: 3, max: 3 }, quantity: 5 };
        const persisted = { jammed: false, state: { equipped: false, identified: true }, uses: { value: null, max: null }, quantity: 1 };
        expect(buildHydratedSystem(canonical, persisted, defaults)).toEqual({
            jammed: false,
            state: { equipped: false, identified: true },
            uses: { value: null, max: 3 },
            quantity: 1,
        });
    });

    it('a talent joined through a RECOVERED link still keeps its stored XP cost (#484)', async () => {
        installPacks([indexPack('dh2-talents', 'dh2', [indexEntry('Compendium.dh2.ic', 'Iron Cost', 'ironCost')])]);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue({ img: null, type: 'talent', system: { identifier: 'ironCost', cost: 0, benefit: 'x' } }));
        const item = { id: 't1', name: 'Iron Cost', img: null, type: 'talent', system: { identifier: 'ironCost', cost: 300 } };
        const patches = await buildHydrationPatches({ type: 'dh2-character', items: { contents: [item] } });
        expect(patches[0]).toMatchObject({ system: { cost: 300, benefit: 'x' }, compendiumSource: 'Compendium.dh2.ic' });
        vi.unstubAllGlobals();
    });
});

/* -------------------------------------------------------------------------- */
/*  #484 — owned items stored with NO compendium link                          */
/* -------------------------------------------------------------------------- */

interface IndexEntryStub {
    _id: string;
    name: string;
    type: string;
    uuid: string;
    system: { identifier: string };
}
interface IndexPackStub {
    metadata: ReturnType<typeof packMetadata> & { system: string };
    documentName: string;
    getIndex: () => Promise<IndexEntryStub[]>;
}

function indexEntry(uuid: string, name: string, identifier: string, type = 'talent'): IndexEntryStub {
    return { _id: uuid, name, type, uuid, system: { identifier } };
}
/** One of `line`'s talent packs, named `name`, holding `entries`. */
function indexPack(name: string, line: string, entries: IndexEntryStub[]): IndexPackStub {
    return { metadata: { ...packMetadata(name, line, 'talents'), system: 'wh40k-rpg' }, documentName: 'Item', getIndex: vi.fn().mockResolvedValue(entries) };
}
/** `game.packs` as `queryItemIndex` reads it, plus the system debug channel; returns the `game.wh40k.log` spy. */
function installPacks(packs: IndexPackStub[]): ReturnType<typeof vi.fn> {
    const log = vi.fn();
    vi.stubGlobal('game', { packs: { filter: (predicate: (pack: IndexPackStub) => boolean) => packs.filter(predicate) }, wh40k: { log } });
    return log;
}

/**
 * The live shape behind #484: a Superior Chirurgeon owned before compendium links
 * were recorded has no `_stats.compendiumSource`, so the join never enriched it and
 * the +20 Medicae authored on the canonical never reached the actor. The join now
 * recovers the canonical from the OWNER's line packs and records the link.
 */
describe('buildHydrationPatches — recovers the link of an unlinked owned item (#484)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const canonicalSc = (identifier: string): { img: null; type: string; system: { identifier: string; modifiers: { skills: Record<string, number> } } } => ({
        img: null,
        type: 'talent',
        system: { identifier, modifiers: { skills: { medicae: 20 } } },
    });

    it("joins the unique match on the owner's line and records the recovered link", async () => {
        installPacks([
            indexPack('dh1-talents', 'dh1', [indexEntry('Compendium.dh1.sc', 'Superior Chirurgeon', 'scRecover')]),
            indexPack('dh2-talents', 'dh2', [indexEntry('Compendium.dh2.sc', 'Superior Chirurgeon', 'scRecover')]),
        ]);
        const fromUuidSpy = vi.fn().mockResolvedValue(canonicalSc('scRecover'));
        vi.stubGlobal('fromUuid', fromUuidSpy);
        const item = { id: 't1', name: 'Superior Chirurgeon', img: null, type: 'talent', system: { identifier: 'scRecover' } };
        const patches = await buildHydrationPatches({ type: 'dh2-character', items: { contents: [item] } });
        expect(fromUuidSpy).toHaveBeenCalledWith('Compendium.dh2.sc');
        expect(patches).toEqual([
            { _id: 't1', system: { identifier: 'scRecover', modifiers: { skills: { medicae: 20 } } }, compendiumSource: 'Compendium.dh2.sc' },
        ]);
    });

    it('falls back to an exact name match when the item has no identifier', async () => {
        installPacks([indexPack('dh2-talents', 'dh2', [indexEntry('Compendium.dh2.byName', 'Superior Chirurgeon (by name)', 'whatever')])]);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue(canonicalSc('whatever')));
        const item = { id: 't1', name: 'Superior Chirurgeon (by name)', img: null, type: 'talent', system: { identifier: '' } };
        const patches = await buildHydrationPatches({ type: 'dh2-character', items: { contents: [item] } });
        expect(patches[0]).toMatchObject({ compendiumSource: 'Compendium.dh2.byName', system: { modifiers: { skills: { medicae: 20 } } } });
    });

    it('leaves an ambiguous item untouched — never guesses — and says so on the debug channel', async () => {
        const log = installPacks([
            indexPack('dh2-talents', 'dh2', [indexEntry('Compendium.dh2.a', 'Superior Chirurgeon', 'scAmbiguous')]),
            indexPack('dh2-more-talents', 'dh2', [indexEntry('Compendium.dh2.b', 'Superior Chirurgeon', 'scAmbiguous')]),
        ]);
        const fromUuidSpy = vi.fn();
        vi.stubGlobal('fromUuid', fromUuidSpy);
        const item = { id: 't1', name: 'Superior Chirurgeon', img: null, type: 'talent', system: { identifier: 'scAmbiguous' } };
        await expect(buildHydrationPatches({ type: 'dh2-character', items: { contents: [item] } })).resolves.toEqual([]);
        expect(fromUuidSpy).not.toHaveBeenCalled();
        expect(log).toHaveBeenCalledWith(expect.stringContaining('no unique dh2 match'));
    });

    it("does not reach into another line's packs", async () => {
        installPacks([indexPack('dh1-talents', 'dh1', [indexEntry('Compendium.dh1.sc', 'Superior Chirurgeon', 'scOtherLine')])]);
        const fromUuidSpy = vi.fn();
        vi.stubGlobal('fromUuid', fromUuidSpy);
        const item = { id: 't1', name: 'Superior Chirurgeon', img: null, type: 'talent', system: { identifier: 'scOtherLine' } };
        await expect(buildHydrationPatches({ type: 'dh2-character', items: { contents: [item] } })).resolves.toEqual([]);
        expect(fromUuidSpy).not.toHaveBeenCalled();
    });

    it('commits the recovered link into _stats without replacing the other document stats', async () => {
        installPacks([indexPack('dh2-talents', 'dh2', [indexEntry('Compendium.dh2.commit', 'Superior Chirurgeon', 'scCommit')])]);
        vi.stubGlobal('fromUuid', vi.fn().mockResolvedValue(canonicalSc('scCommit')));
        const updateSource = vi.fn();
        const item = { id: 't1', name: 'Superior Chirurgeon', img: null, type: 'talent', system: { identifier: 'scCommit' }, updateSource };
        const actor = { type: 'dh2-character', items: { contents: [item] }, reset: vi.fn() };
        await expect(hydrateActorInMemory(actor)).resolves.toBe(1);
        expect(updateSource).toHaveBeenCalledWith({ system: { identifier: 'scCommit', modifiers: { skills: { medicae: 20 } } } }, { recursive: false });
        // Recursive (no options): merges compendiumSource into the existing _stats.
        expect(updateSource).toHaveBeenCalledWith({ _stats: { compendiumSource: 'Compendium.dh2.commit' } });
        expect(actor.reset).toHaveBeenCalledOnce();
    });
});
