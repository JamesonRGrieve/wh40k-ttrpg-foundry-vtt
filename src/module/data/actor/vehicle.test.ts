import { describe, expect, it } from 'vitest';
import { importModelOrSkip } from '../../testing/model-import.ts';

/** One line's structured provenance entry, as authored on disk. */
type ProvenanceEntry = { provenance: string; book: string; page?: string };
/**
 * The raw, pre-validation shape `_migrateData` receives — a legacy flat string,
 * the already-structured block, or the authored per-line variant container.
 */
type LegacyCraftSource = {
    description?: string | { value: string; chat: string; summary: string };
    source?: string | ProvenanceEntry | { dh2: ProvenanceEntry };
};

/** A prepared (derived) characteristic entry with modifier + unnatural inputs. */
interface DerivedChar {
    base: number;
    modifier: number;
    unnatural: number;
    total: number;
    bonus: number;
}

/**
 * Tests for VehicleData.
 * VehicleData extends ActorDataModel (→ TypeDataModel) so instantiation
 * fails in happy-dom. We test exported symbol, static inheritance, and
 * the static-accessible computed property helpers in the class.
 */
describe('VehicleData', () => {
    it('exports a default class symbol', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        expect(mod.default).toBeTruthy();
    });

    it('_migrateData with empty source does not throw', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const VehicleData = mod.default;
        expect(() => VehicleData._migrateData({})).not.toThrow();
    });

    it('isDamaged, isCritical, isDestroyed computed from integrity object', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        // Integrity/armour getters live on ConventionalCraftData, not the
        // abstract VehicleData base.
        const ConventionalCraftData = mod.ConventionalCraftData;

        // Simulate the instance shape without constructing via Foundry
        const fakeInstance = Object.create(ConventionalCraftData.prototype) as {
            integrity: { max: number; value: number; critical: number };
            isDamaged: boolean;
            isCritical: boolean;
            isDestroyed: boolean;
        };
        fakeInstance.integrity = { max: 20, value: 15, critical: 0 };
        expect(fakeInstance.isDamaged).toBe(true);
        expect(fakeInstance.isCritical).toBe(false);
        expect(fakeInstance.isDestroyed).toBe(false);
    });

    it('isDestroyed true when value is 0 and max > 0', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const ConventionalCraftData = mod.ConventionalCraftData;

        const fakeInstance = Object.create(ConventionalCraftData.prototype) as {
            integrity: { max: number; value: number; critical: number };
            isDestroyed: boolean;
        };
        fakeInstance.integrity = { max: 20, value: 0, critical: 0 };
        expect(fakeInstance.isDestroyed).toBe(true);
    });

    it('armourSummary returns F/S/R formatted string', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const ConventionalCraftData = mod.ConventionalCraftData;

        const fakeInstance = Object.create(ConventionalCraftData.prototype) as {
            armour: { front: { value: number }; side: { value: number }; rear: { value: number } };
            armourSummary: string;
        };
        fakeInstance.armour = { front: { value: 12 }, side: { value: 10 }, rear: { value: 8 } };
        expect(fakeInstance.armourSummary).toBe('F:12 / S:10 / R:8');
    });

    it('mergeSchema is available as a static method', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const VehicleData = mod.default;
        expect(typeof VehicleData.mergeSchema).toBe('function');
    });
});

/**
 * Optional creature-style characteristics profile on animate craft
 * (daemon-engines / walkers / Dreadnoughts). Ordinary vehicles carry no
 * profile (`characteristics === null`).
 */
describe('ConventionalCraftData characteristics profile', () => {
    it('_prepareCharacteristics derives total/bonus and applies the Unnatural multiplier', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const inst = Object.create(mod.ConventionalCraftData.prototype) as {
            characteristics: Record<string, DerivedChar> | null;
            _prepareCharacteristics: () => void;
        };
        inst.characteristics = {
            // Unnatural Strength (7): bonus = floor(75/10) * 7 = 49.
            strength: { base: 75, modifier: 0, unnatural: 7, total: 0, bonus: 0 },
            weaponSkill: { base: 25, modifier: 0, unnatural: 0, total: 0, bonus: 0 },
        };
        inst._prepareCharacteristics();
        expect(inst.characteristics['strength']).toMatchObject({ total: 75, bonus: 49 });
        expect(inst.characteristics['weaponSkill']).toMatchObject({ total: 25, bonus: 2 });
    });

    it('_prepareCharacteristics is a no-op when the craft has no profile', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const inst = Object.create(mod.ConventionalCraftData.prototype) as {
            characteristics: null;
            _prepareCharacteristics: () => void;
        };
        inst.characteristics = null;
        expect(() => inst._prepareCharacteristics()).not.toThrow();
    });
});

/**
 * `description` and `source` were, respectively, absent from the schema and
 * declared as a bare `StringField`, while every authored craft carried a
 * per-line description container and a structured provenance object — so
 * SchemaField.clean dropped both. These cover the migration that normalises the
 * legacy string forms live worlds still hold.
 */
describe('VehicleData description / source migration', () => {
    it('promotes a legacy flat description string into the {value, chat, summary} block', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const source: LegacyCraftSource = { description: '<p>A sturdy off-road trike.</p>' };
        mod.default._migrateData(source);
        expect(source.description).toEqual({ value: '<p>A sturdy off-road trike.</p>', chat: '', summary: '' });
    });

    it('promotes a legacy flat source string into structured provenance', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const source: LegacyCraftSource = { source: 'DH2: Sample Book' };
        mod.default._migrateData(source);
        expect(source.source).toMatchObject({ provenance: 'raw', book: 'DH2: Sample Book' });
    });

    it('leaves a per-line variant container alone for the resolver to collapse', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const authored = { dh2: { provenance: 'raw', book: 'DH2: Sample Book', page: '56' } };
        const source: LegacyCraftSource = { source: authored };
        mod.default._migrateData(source);
        expect(source.source).toEqual(authored);
    });
});

/**
 * Manoeuverability and carrying capacity are nullable so a chassis with none
 * (a Dreadnought's `—`, a walker with no manoeuverability bonus) is distinct
 * from a real 0. The label getters print `—` for null and the number otherwise
 * (#572/#27 — the "manoeuverability/carry shows 0" reports).
 */
describe('ConventionalCraftData not-applicable stat labels', () => {
    it('manoeuverabilityLabel is an em-dash for null and the number otherwise', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const inst = Object.create(mod.ConventionalCraftData.prototype) as { manoeuverability: number | null; manoeuverabilityLabel: string };
        inst.manoeuverability = null;
        expect(inst.manoeuverabilityLabel).toBe('—');
        inst.manoeuverability = 0;
        expect(inst.manoeuverabilityLabel).toBe('0');
        inst.manoeuverability = 15;
        expect(inst.manoeuverabilityLabel).toBe('15');
    });

    it('carryingCapacityLabel is an em-dash for null and the number otherwise', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const inst = Object.create(mod.ConventionalCraftData.prototype) as { carryingCapacity: number | null; carryingCapacityLabel: string };
        inst.carryingCapacity = null;
        expect(inst.carryingCapacityLabel).toBe('—');
        inst.carryingCapacity = 12;
        expect(inst.carryingCapacityLabel).toBe('12');
    });

    it('a trait manoeuverability modifier does not conjure a value where the chassis has none', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const inst = Object.create(mod.ConventionalCraftData.prototype) as {
            manoeuverability: number | null;
            speed: { cruising: number; tactical: number };
            armour: { front: { value: number }; side: { value: number }; rear: { value: number } };
            integrity: { max: number; value: number };
            _applyVehicleTraitModifiers: () => void;
            parent: { items: Array<{ type: string; system: { modifiers: { manoeuvrability: number } } }> };
        };
        inst.manoeuverability = null;
        inst.speed = { cruising: 0, tactical: 0 };
        inst.armour = { front: { value: 0 }, side: { value: 0 }, rear: { value: 0 } };
        inst.integrity = { max: 10, value: 10 };
        inst.parent = { items: [{ type: 'vehicleTrait', system: { modifiers: { manoeuvrability: 5 } } }] };
        inst._applyVehicleTraitModifiers();
        expect(inst.manoeuverability).toBeNull();
    });
});

/**
 * The named-hardpoint loadout model (#572/#27): the vehicle CLASS declares its
 * weapon hardpoints, and vehicle-profile characteristics carry a `source` marker
 * so pilot-provided (`*`) and not-applicable (`—`) stats are distinct from 0.
 */
describe('VehicleData hardpoints + characteristic source marker', () => {
    it('declares a hardpoints field in the schema', async () => {
        const mod = await importModelOrSkip(import('./vehicle.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        expect(Object.keys(mod.default.defineSchema())).toContain('hardpoints');
    });
});
