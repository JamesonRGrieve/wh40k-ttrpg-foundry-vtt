import ActorDataModel from '../abstract/actor-data-model.ts';
import { applyCharacteristicRollData, computeCharacteristicTotals } from '../shared/characteristic-math.ts';
import { buildCharacteristicFields } from '../shared/characteristics.ts';
import { descriptionField, migrateDescriptionAndSource, provenanceField } from '../shared/description-template.ts';
import { type CharacteristicSource, characteristicField } from '../shared/stat-fields.ts';
import type { VehicleHardpoint } from '../shared/vehicle-mounting.ts';
import {
    type AggregatedVehicleTraitEffects,
    aggregateVehicleTraitEffects,
    emptyAggregatedVehicleTraitEffects,
    type NamedVehicleTraitEffects,
    type VehicleTraitEffects,
} from '../shared/vehicle-trait-effects-template.ts';
import { migrateCharacteristics } from './npc-import-migration.ts';

/**
 * A single derived characteristic on a vehicle profile — same shape the NPC /
 * creature models use (see {@link characteristicField}). Present only on
 * animate craft (daemon-engines, walkers, Dreadnoughts) that roll attacks off a
 * creature-style profile; `null` on ordinary crewed vehicles.
 */
interface VehicleCharacteristic {
    label: string;
    short: string;
    base: number;
    modifier: number;
    unnatural: number;
    total: number;
    bonus: number;
    /**
     * How this profile characteristic is sourced: `fixed` (chassis value),
     * `pilot` (uses the crewing character's stat, printed `*`), or `na` (does
     * not apply to a vehicle, printed `—`). Defaults to `fixed`.
     */
    source: CharacteristicSource;
}

/**
 * The nine-characteristic profile carried by animate craft (or `null`). The
 * index signature mirrors {@link NPCData}'s characteristics so the shared
 * roll-data helper (`applyCharacteristicRollData`) accepts it directly.
 */
export interface VehicleCharacteristics {
    weaponSkill: VehicleCharacteristic;
    ballisticSkill: VehicleCharacteristic;
    strength: VehicleCharacteristic;
    toughness: VehicleCharacteristic;
    agility: VehicleCharacteristic;
    intelligence: VehicleCharacteristic;
    perception: VehicleCharacteristic;
    willpower: VehicleCharacteristic;
    fellowship: VehicleCharacteristic;
    [key: string]: VehicleCharacteristic;
}

/**
 * Data models for Vehicle actors.
 *
 * Hierarchy:
 *     VehicleData (abstract base — universally-shared fields + `locomotion` discriminator)
 *     └── ConventionalCraftData (intermediate — conventional-craft block: directional
 *         armour / ground speed / crew / integrity / manoeuverability …)
 *         ├── TerracraftData  (land — adds nothing)
 *         ├── AircraftData    (air — adds altitude + ceiling)
 *         └── WatercraftData  (water — adds draught)
 *     VoidcraftData (ship/void scale — see voidcraft.ts; extends VehicleData directly
 *         and overrides crew / speed / armour with its own ship shapes)
 */

/** Shape of an armour facing (front/side/rear). */
interface VehicleArmourFacing {
    value: number;
    descriptor: string;
}

/**
 * Abstract base for every vehicle actor (conventional craft AND voidcraft).
 *
 * Holds ONLY fields whose shape is universal across both conventional craft
 * and voidcraft: classification metadata, size, weapons / special-rules text,
 * and the `locomotion` discriminator. Any field whose SHAPE differs between
 * conventional craft and voidcraft — crew, speed, armour, integrity — lives
 * below this base (on `ConventionalCraftData` or `VoidcraftData`), never here.
 */
/**
 * Means of locomotion (propulsion adjective). One shared vocabulary across all
 * craft scales; the coarse craft class (land / air / water / void) is the actor
 * `type` (terracraft / aircraft / watercraft / voidcraft), not this field.
 * Grouped by the transit element they suit, but any craft may pick any value.
 */
export const LOCOMOTION_CHOICES = [
    // emplaced — no drive at all. First so it reads as the zero value: a Tarantula
    // sentry gun, a Sabre gun platform and a Scutum bunker all print the Immobile
    // Vehicle Trait, and none of the drives below is true of them.
    'immobile',
    // land
    'wheeled',
    'tracked',
    'walker',
    'hover',
    // air
    'flyer',
    'skimmer',
    'vtol',
    // water
    'hull',
    'submersible',
    'hydrofoil',
    // void
    'voidship',
] as const;

export type Locomotion = (typeof LOCOMOTION_CHOICES)[number];

/**
 * Imperium Maledictum rates vehicle speed as a named band (IM rules: the three
 * creature speeds, plus the vehicle-only `swift`), not as the
 * FFG kph/metres pair. IM craft therefore leave `speed.cruising` / `.tactical`
 * at 0 and author this instead; the six FFG lines leave it blank.
 */
export const SPEED_BAND_CHOICES = ['', 'slow', 'normal', 'fast', 'swift'] as const;

/**
 * Deathwatch gates vehicle access behind the squad's Renown tier rather than a
 * generic availability grade (DW: a supplement prints `Renown:` on every
 * vehicle entry). The other six lines leave this blank and use `availability`.
 */
export const RENOWN_CHOICES = ['', 'initiate', 'respected', 'distinguished', 'famed', 'hero'] as const;

/**
 * Build the shared `locomotion` StringField with a craft-specific default (#272).
 * The choices + label are identical across all craft scales; only the default
 * propulsion differs (wheeled / flyer / hull), so the subtypes pass `initial`.
 */
export function locomotionField(initial: Locomotion): foundry.data.fields.DataField.Any {
    return new foundry.data.fields.StringField({
        required: true,
        initial,
        choices: [...LOCOMOTION_CHOICES],
        label: 'WH40K.Vehicle.Locomotion',
    });
}

export default class VehicleData extends ActorDataModel {
    // Typed property declarations matching defineSchema()
    /**
     * Means of locomotion — the propulsion adjective (wheeled / tracked /
     * walker / flyer / hull / …). See {@link LOCOMOTION_CHOICES}.
     */
    declare locomotion: Locomotion;
    declare size: number;
    declare sizeDescriptor: string;
    declare faction: string;
    declare subfaction: string;
    declare type: 'vehicle' | 'walker' | 'flyer' | 'skimmer' | 'bike' | 'tank';
    declare weapons: string;
    declare specialRules: string;
    declare traitsText: string;
    declare availability: string;
    /** DW-only acquisition gate; blank on the other six lines. */
    declare renown: (typeof RENOWN_CHOICES)[number];
    /** Book flavour + rules prose. Authored per-line, collapsed before validation. */
    declare description: { value: string; chat: string; summary: string };
    /** Structured per-line provenance, collapsed to the active line before validation. */
    declare source: { provenance: string; book: string; page: string; url: string; derivedFrom: string; errata: boolean };
    declare gameSystem: 'rt' | 'dh1' | 'dh2' | 'bc' | 'ow' | 'dw' | 'im';
    /** Lines that publish this craft, driving the compendium browser's line filter. */
    declare gameSystems: string[];
    /**
     * Named weapon hardpoints this vehicle class declares (Dreadnought arms, a
     * turret ring, sponsons). Each accepts one or more content-authored mount
     * categories up to a capacity; a weapon occupies one via its `hardpoint`
     * field. The "what CAN be mounted" definition, held separately from what a
     * given instance has equipped.
     */
    declare hardpoints: VehicleHardpoint[];

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            // === Game system (drives per-system economy gating, e.g. RT crew/morale) ===
            gameSystem: new fields.StringField({
                required: true,
                initial: 'rt',
                choices: ['rt', 'dh1', 'dh2', 'bc', 'ow', 'dw', 'im'],
            }),

            // Lines that publish this craft. Unlike items — whose cross-line
            // reach is a runtime, drag-onto-character behaviour — an actor is
            // never owned by a PC, so its cross-line availability has to be
            // declared. Drives the compendium browser's per-line filter.
            gameSystems: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: false, initial: [] }),

            // === Locomotion (propulsion adjective) ===
            locomotion: locomotionField('wheeled'),

            // === Size ===
            size: new fields.NumberField({
                required: true,
                initial: 4, // Average
                integer: true,
                min: 1,
                max: 10,
                label: 'WH40K.Vehicle.Size',
            }),

            sizeDescriptor: new fields.StringField({
                required: false,
                initial: '',
                blank: true,
                label: 'WH40K.Vehicle.SizeDescriptor',
            }),

            // === Threat Classification ===
            faction: new fields.StringField({ required: false, initial: '', blank: true }),
            subfaction: new fields.StringField({ required: false, initial: '', blank: true }),
            type: new fields.StringField({
                required: true,
                initial: 'vehicle',
                choices: ['vehicle', 'walker', 'flyer', 'skimmer', 'bike', 'tank'],
                label: 'WH40K.Vehicle.Type',
            }),

            // === Weapons (rich text for weapon descriptions) ===
            weapons: new fields.HTMLField({ required: true, blank: true }),

            // === Special Rules (rich text) ===
            specialRules: new fields.HTMLField({ required: true, blank: true }),

            // === Traits (text until items are dragged on) ===
            traitsText: new fields.StringField({ required: false, initial: '', blank: true }),

            // === Availability & Source ===
            availability: new fields.StringField({ required: false, initial: 'common', blank: true }),

            // Deathwatch gates vehicle access on the squad's Renown tier
            // instead of an availability grade (DW: a supplement prints
            // `Renown:` on every vehicle). Blank on the other six lines.
            renown: new fields.StringField({
                required: false,
                initial: '',
                blank: true,
                choices: [...RENOWN_CHOICES],
                label: 'WH40K.Vehicle.Renown',
            }),

            // Book flavour / rules prose. Authored per-line on disk and
            // collapsed by `flattenSourceLineVariants` (ActorDataModel
            // `_migrateData`) before validation. The craft sheet's overview tab
            // binds a ProseMirror editor straight at `system.description`.
            description: descriptionField(),

            // Structured per-line provenance — same shape items carry via
            // DescriptionTemplate, so `sourceReference`-style consumers and the
            // pack validator see one shape across every document class.
            source: provenanceField(),

            // === Weapon hardpoints (named-hardpoint loadout model) ===
            // The vehicle class declares its weapon slots; a weapon's
            // `mountCategory` must be in a hardpoint's `accepts` list to be
            // installed there, up to `capacity`. The `accepts` strings are a
            // content vocabulary authored in the compendium (Direction #7).
            hardpoints: new fields.ArrayField(
                new fields.SchemaField({
                    id: new fields.StringField({ required: true, blank: false }),
                    label: new fields.StringField({ required: false, blank: true, initial: '' }),
                    capacity: new fields.NumberField({ required: true, initial: 1, min: 0, integer: true }),
                    accepts: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: false, initial: [] }),
                }),
                { required: false, initial: [] },
            ),
        };
    }

    /* -------------------------------------------- */
    /*  Migration                                   */
    /* -------------------------------------------- */

    /**
     * Normalize `description` / `source` before validation.
     *
     * `source` was a bare `StringField` until the structured provenance block
     * landed, and the craft sheet's overview tab has always bound a ProseMirror
     * editor straight at `system.description` — a field the schema did not
     * declare — so live worlds hold both as plain strings. Routing through the
     * same helper the item template uses keeps one migration path for both
     * document classes.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _migrateData receives untyped Foundry source data before schema validation
    static override _migrateData(source: Record<string, unknown>): void {
        super._migrateData(source);
        migrateDescriptionAndSource(source);
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get size label from config.
     * @type {string}
     */
    get sizeLabel(): string {
        const wh40kCfg = CONFIG.wh40k as
            | { vehicleSizes?: Record<string, { label: string } | undefined>; sizes?: Record<string, { label: string } | undefined> }
            | undefined;
        const sizeConfig = wh40kCfg?.vehicleSizes ?? wh40kCfg?.sizes ?? {};
        const sizeData = sizeConfig[this.size];
        if (sizeData !== undefined) {
            return game.i18n.localize(sizeData.label);
        }
        return this.sizeDescriptor !== '' ? this.sizeDescriptor : `Size ${this.size}`;
    }

    /**
     * Get vehicle type label from config.
     * @type {string}
     */
    get vehicleTypeLabel(): string {
        const wh40kCfg = CONFIG.wh40k as { vehicleTypes?: Record<string, { label: string } | undefined> } | undefined;
        const types = wh40kCfg?.vehicleTypes ?? {};
        const typeData = types[this.type];
        if (typeData !== undefined) {
            return game.i18n.localize(typeData.label);
        }
        return this.type;
    }
}

/**
 * Intermediate base for conventional (non-void) craft — land, air, and water
 * vehicles. Carries the FFG-era ground-vehicle stat block (directional armour,
 * ground speed, crew, manoeuverability, passengers, carrying capacity,
 * structural integrity, vehicle class, threat level) plus the vehicle-trait
 * modifier engine. The three locomotion subtypes (`TerracraftData`,
 * `AircraftData`, `WatercraftData`) extend this so the shared block is authored
 * exactly once.
 */
export class ConventionalCraftData extends VehicleData {
    declare vehicleClass: 'ground' | 'air' | 'water' | 'space' | 'walker';
    declare threatLevel: number;
    declare armour: {
        front: VehicleArmourFacing;
        side: VehicleArmourFacing;
        rear: VehicleArmourFacing;
    };
    declare speed: {
        cruising: number;
        tactical: number;
        /** IM-only named zone-movement band; blank on the six FFG lines. */
        band: (typeof SPEED_BAND_CHOICES)[number];
        notes: string;
    };
    declare crew: {
        required: number;
        notes: string;
    };
    declare passengers: number;
    /** Manoeuverability bonus; `null` means "not applicable" (printed `—`), e.g. a Dreadnought. */
    declare manoeuverability: number | null;
    /** Carrying capacity; `null` means "none / not applicable" (printed `—`). */
    declare carryingCapacity: number | null;
    declare integrity: {
        max: number;
        value: number;
        critical: number;
    };
    /**
     * Derived (not schema): the resolved, enforceable effects folded from every
     * vehicle-trait this craft owns — crit mitigation, crew exposure, per-test
     * bonuses, terrain/movement/deployment. Computed in {@link prepareDerivedData}
     * by {@link aggregateVehicleTraitEffects}; consumed by damage/test/movement
     * resolution (phased — content issue #28).
     */
    declare traitEffects: AggregatedVehicleTraitEffects;
    /**
     * Optional creature-style characteristics profile. Populated only on animate
     * craft — daemon-engines (Defiler, Soul Grinder), Chaos walkers, Imperial
     * Dreadnoughts / Penitent Engines — which roll attacks (WS claws, BS cannons)
     * off a profile while retaining the vehicle durability model (facing armour +
     * Structural Integrity). `null` on ordinary crewed vehicles, whose crew roll
     * their own characteristics. Its associated talents / traits (Unnatural
     * Strength (X), Swift Attack, Fear (X), …) ride as embedded items.
     */
    declare characteristics: VehicleCharacteristics | null;

    /** A single vehicle-profile characteristic sub-field (base 0; no advancement; carries a `source` marker). */
    static _CharacteristicField(label: string, short: string): foundry.data.fields.DataField.Any {
        return characteristicField(label, short, { base: 0, total: 0, bonus: 0, advancement: false, withSource: true });
    }

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            // === Optional creature-style profile (animate craft only; null otherwise) ===
            // Mapped from the canonical CHARACTERISTICS table (#464); the vehicle
            // profile carries the nine core characteristics — no Influence.
            characteristics: new fields.SchemaField(
                buildCharacteristicFields((label, short) => this._CharacteristicField(label, short), { includeInfluence: false }),
                { required: false, nullable: true, initial: null },
            ),

            // === Vehicle Classification ===
            vehicleClass: new fields.StringField({
                required: true,
                initial: 'ground',
                choices: ['ground', 'air', 'water', 'space', 'walker'],
                label: 'WH40K.Vehicle.Class',
            }),

            // === Threat Level ===
            threatLevel: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // === Armour by Facing (nested for value + descriptor) ===
            armour: new fields.SchemaField({
                front: new fields.SchemaField({
                    value: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    descriptor: new fields.StringField({ required: false, initial: '', blank: true }),
                }),
                side: new fields.SchemaField({
                    value: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    descriptor: new fields.StringField({ required: false, initial: '', blank: true }),
                }),
                rear: new fields.SchemaField({
                    value: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    descriptor: new fields.StringField({ required: false, initial: '', blank: true }),
                }),
            }),

            // === Speed ===
            // The six FFG lines print a kph cruising speed and a metres-per-turn
            // tactical speed. Imperium Maledictum instead rates a craft on the
            // named zone-movement band (`speedBand`), so an IM craft leaves both
            // numbers at 0 and the FFG lines leave the band blank.
            speed: new fields.SchemaField({
                cruising: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                tactical: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                band: new fields.StringField({
                    required: false,
                    initial: '',
                    blank: true,
                    choices: [...SPEED_BAND_CHOICES],
                    label: 'WH40K.Vehicle.SpeedBand',
                }),
                notes: new fields.StringField({ required: false, initial: '', blank: true }),
            }),

            // === Crew & Passengers ===
            crew: new fields.SchemaField({
                required: new fields.NumberField({ required: true, initial: 1, min: 0, integer: true }),
                notes: new fields.StringField({ required: false, initial: '', blank: true }),
            }),

            passengers: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // === Manoeuverability ===
            // Nullable: `null` = "not applicable" (printed `—`). Many walkers
            // (Dreadnoughts) and emplaced guns have no manoeuverability bonus,
            // which is distinct from a real 0. Existing data keeps its 0.
            manoeuverability: new fields.NumberField({ required: true, initial: 0, integer: true, nullable: true }),

            // === Carrying Capacity ===
            // Nullable: `null` = "none / not applicable" (printed `—`).
            carryingCapacity: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true, nullable: true }),

            // === Structural Integrity ===
            integrity: new fields.SchemaField({
                max: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                value: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                critical: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            }),
        };
    }

    /* -------------------------------------------- */
    /*  Migration                                   */
    /* -------------------------------------------- */

    /**
     * Expand a legacy/authoring flat-int characteristics block
     * (`{ ws: 25, bs: 25, … }`) into the rich per-characteristic shape, exactly
     * as {@link NPCData} does. No-op when `characteristics` is absent (ordinary
     * vehicles) — {@link migrateCharacteristics} guards on presence.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _migrateData receives untyped Foundry source data before schema validation
    static override _migrateData(source: Record<string, unknown>): void {
        super._migrateData(source);
        migrateCharacteristics(source as Parameters<typeof migrateCharacteristics>[0]);
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** @override */
    override prepareBaseData(): void {
        super.prepareBaseData();

        // A line-typed craft (`dh1-terracraft`, `rt-voidcraft`) belongs to its line,
        // as a line-typed character does; only a generic craft keeps the line it stores.
        const line = (this.constructor as { gameSystem?: string }).gameSystem;
        if (line !== undefined) this.gameSystem = line as VehicleData['gameSystem'];

        // Ensure integrity.value doesn't exceed max
        if (this.integrity.value > this.integrity.max) {
            this.integrity.value = this.integrity.max;
        }
    }

    /** @override */
    override prepareDerivedData(): void {
        super.prepareDerivedData();
        this._applyVehicleTraitModifiers();
        this._aggregateTraitEffects();
        this._prepareCharacteristics();
    }

    /**
     * Fold every owned vehicle-trait's structured `effects` into the derived
     * `traitEffects` summary (crit mitigation, crew exposure, per-test bonuses,
     * terrain/movement/deployment) via the pure central aggregator. This makes
     * the effects real, typed, computed values on the actor; runtime consumption
     * (damage/crit, test rolls, crew targeting, movement) is phased — content
     * issue #28.
     */
    _aggregateTraitEffects(): void {
        // eslint-disable-next-line no-restricted-syntax -- boundary: parent.items is an EmbeddedCollection; iteration is typed loose
        const parent = (this as unknown as { parent?: { items?: Iterable<{ type: string; name: string; system: unknown }> } }).parent;
        const items = parent?.items;
        if (!items) {
            this.traitEffects = emptyAggregatedVehicleTraitEffects();
            return;
        }
        const traits: NamedVehicleTraitEffects[] = [];
        for (const item of items) {
            if (item.type !== 'vehicleTrait') continue;
            // eslint-disable-next-line no-restricted-syntax -- boundary: per-item system shape narrowed by the type guard above
            const traitEffects = (item.system as { effects?: VehicleTraitEffects }).effects;
            if (traitEffects) traits.push({ name: item.name, effects: traitEffects });
        }
        this.traitEffects = aggregateVehicleTraitEffects(traits);
    }

    /**
     * Derive each characteristic's `total` / `bonus` from its `base` / `modifier`
     * / `unnatural` — identical math to the NPC path (no advancement term).
     * No-op when the craft carries no profile (`characteristics === null`).
     */
    _prepareCharacteristics(): void {
        if (this.characteristics === null) return;
        for (const char of Object.values(this.characteristics)) {
            // total = base + modifier; bonus = unnatural-adjusted tens digit (no advance term).
            const { total, bonus } = computeCharacteristicTotals(char.base, char.modifier, char.unnatural || 0);
            char.total = total;
            char.bonus = bonus;
        }
    }

    /**
     * Walk embedded vehicle-trait items and fold their stat modifiers
     * into the derived stat block ("Vehicle Traits"). Each
     * trait carries `modifiers: { speed, manoeuvrability, armour, integrity }`;
     * non-zero entries adjust the corresponding stat. Armour applies to
     * every facing equally (RAW does not distinguish trait-driven
     * armour by facing; per-facing modifiers come from explicit
     * components, not traits).
     */
    _applyVehicleTraitModifiers(): void {
        // eslint-disable-next-line no-restricted-syntax -- boundary: parent.items is an EmbeddedCollection; iteration is typed loose
        const parent = (this as unknown as { parent?: { items?: Iterable<{ type: string; system: unknown }> } }).parent;
        const items = parent?.items;
        if (!items) return;
        for (const item of items) {
            if (item.type !== 'vehicleTrait') continue;
            // eslint-disable-next-line no-restricted-syntax -- boundary: per-item system shape narrowed by item type guard above
            const mods = (item.system as { modifiers?: { speed?: number; manoeuvrability?: number; armour?: number; integrity?: number } }).modifiers;
            if (!mods) continue;
            if (typeof mods.speed === 'number') {
                this.speed.cruising = Math.max(0, this.speed.cruising + mods.speed);
                this.speed.tactical = Math.max(0, this.speed.tactical + mods.speed);
            }
            // A trait bonus does not conjure a manoeuverability where the chassis
            // has none (null = not applicable); it only adjusts a real value.
            if (typeof mods.manoeuvrability === 'number' && this.manoeuverability !== null) {
                this.manoeuverability += mods.manoeuvrability;
            }
            if (typeof mods.armour === 'number') {
                this.armour.front.value = Math.max(0, this.armour.front.value + mods.armour);
                this.armour.side.value = Math.max(0, this.armour.side.value + mods.armour);
                this.armour.rear.value = Math.max(0, this.armour.rear.value + mods.armour);
            }
            if (typeof mods.integrity === 'number') {
                this.integrity.max = Math.max(0, this.integrity.max + mods.integrity);
                if (this.integrity.value > this.integrity.max) this.integrity.value = this.integrity.max;
            }
        }
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Is the vehicle damaged?
     * @type {boolean}
     */
    get isDamaged(): boolean {
        return this.integrity.value < this.integrity.max;
    }

    /**
     * Is the vehicle critically damaged?
     * @type {boolean}
     */
    get isCritical(): boolean {
        return this.integrity.critical > 0;
    }

    /**
     * Is the vehicle destroyed?
     * @type {boolean}
     */
    get isDestroyed(): boolean {
        return this.integrity.value <= 0 && this.integrity.max > 0;
    }

    /**
     * Get armour summary for display.
     * @type {string}
     */
    get armourSummary(): string {
        const f = this.armour.front.value;
        const s = this.armour.side.value;
        const r = this.armour.rear.value;
        return `F:${f} / S:${s} / R:${r}`;
    }

    /**
     * Get speed summary for display.
     * @type {string}
     */
    get speedSummary(): string {
        return `Cruising: ${this.speed.cruising} kph / Tactical: ${this.speed.tactical}m`;
    }

    /**
     * Manoeuverability for display: the number, or an em-dash when the chassis
     * has none (`null` = not applicable), e.g. a Dreadnought. Distinct from a 0.
     * @type {string}
     */
    get manoeuverabilityLabel(): string {
        return this.manoeuverability === null ? '—' : String(this.manoeuverability);
    }

    /**
     * Carrying capacity for display: the number, or an em-dash when none / not
     * applicable (`null`). Distinct from a real 0.
     * @type {string}
     */
    get carryingCapacityLabel(): string {
        return this.carryingCapacity === null ? '—' : String(this.carryingCapacity);
    }

    /**
     * Get vehicle class label from config.
     * @type {string}
     */
    get vehicleClassLabel(): string {
        const wh40kCfg = CONFIG.wh40k as { vehicleClasses?: Record<string, { label: string } | undefined> } | undefined;
        const classes = wh40kCfg?.vehicleClasses ?? {};
        const classData = classes[this.vehicleClass];
        if (classData !== undefined) {
            return game.i18n.localize(classData.label);
        }
        return this.vehicleClass;
    }

    /**
     * Get integrity percentage.
     * @type {number}
     */
    get integrityPercentage(): number {
        if (this.integrity.max === 0) return 0;
        return Math.round((this.integrity.value / this.integrity.max) * 100);
    }

    /* -------------------------------------------- */
    /*  Roll Data                                   */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry getRollData() returns dynamic shorthand keys
    override getRollData(): Record<string, unknown> {
        const data = super.getRollData();

        // Roll formulas need a number; a not-applicable manoeuverability (null) contributes 0.
        const man = this.manoeuverability;
        data['man'] = man ?? 0;
        data['armF'] = this.armour.front.value;
        data['armS'] = this.armour.side.value;
        data['armR'] = this.armour.rear.value;
        data['size'] = this.size;
        data['integrity'] = this.integrity.value;
        data['integrityMax'] = this.integrity.max;

        // Animate craft (daemon-engines / walkers) expose their profile so claw
        // (WS) and cannon (BS) attacks can roll off it, like any creature.
        if (this.characteristics !== null) {
            applyCharacteristicRollData(data, this.characteristics);
        }

        return data;
    }
}
