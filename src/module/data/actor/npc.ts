import { SystemConfigRegistry } from '../../config/game-systems/index.ts';
import type { DispositionModelDef } from '../../config/game-systems/types.ts';
import type { BodyPlan } from '../../rules/body-plan.ts';
import { DISPOSITION_MODELS, migrateDispositionSource, type NpcPersonality, PERSONALITY_SKILLS } from '../../rules/disposition.ts';
import { deriveFatigueTrack, type FatigueTrack } from '../../rules/fatigue.ts';
import {
    CHARACTERISTIC_STEP,
    type AdvancementCostTables,
    type NpcBuild,
    type NpcCharacteristicAdvance,
    type NpcSkillAdvance,
    type NpcPsychicPower,
    type NpcTalentAdvance,
    type SkillRankSource,
    deriveAptitudes,
    deriveNpcXp,
    rankFlags,
    skillRankFrom,
    splitCharacteristic,
} from '../../rules/npc-advancement.ts';
import { actorEnvironmentContext, environmentAgilityBonus, environmentNpcMovementRates } from '../../rules/scene-environment.ts';
import { untrainedSkillBase } from '../../rules/untrained-skill.ts';
import { splitNpcType } from '../../utils/npc-type-axes.ts';
import { tierBandFor } from '../../utils/threat-bands.ts';
import { WH40KSettings } from '../../wh40k-rpg-settings.ts';
import ActorDataModel from '../abstract/actor-data-model.ts';
import { type BiographyData, biographyField } from '../shared/biography-field.ts';
import { bodyPlanSchema } from '../shared/body-locations.ts';
import { applyCharacteristicRollData, applyEffectiveCharacteristicFields, computeCharacteristicTotals } from '../shared/characteristic-math.ts';
import { buildCharacteristicFields } from '../shared/characteristics.ts';
import { descriptionField, migrateDescriptionAndSource, provenanceField } from '../shared/description-template.ts';
import { fatigueModelForLine } from '../shared/fatigue-model.ts';
import { clampSize, coerceIntFields } from '../shared/field-coercion.ts';
import { type LiftingCapacity, liftingCapacity } from '../shared/movement-math.ts';
import {
    resolveSkillCharacteristic,
    skillLabel,
    specialistSkillsForSystem,
    standardSkillsForSystem,
    type StandardSkillEntry,
} from '../shared/skill-definitions.ts';
import { computeSkillTarget } from '../shared/skill-math.ts';
import { characteristicField, fatigueField, initiativeField, movementField, sizeField, woundsField } from '../shared/stat-fields.ts';
import HordeTemplate, { type HordeData } from './mixins/horde-template.ts';
import { owVehicleMovementSchemaFields, type OwVehicleMovementDeclarations } from './mixins/ow-vehicle-movement-template.ts';
import { deriveNpcArmour } from './npc-armour-derive.ts';
import type { NpcArmour } from './npc-armour-edit.ts';
import {
    CHARACTERISTIC_SHORT_TO_FULL,
    type Json,
    type JsonObject,
    migrateArmour,
    migrateArmourPoints,
    migrateCharacteristics,
    migrateMove,
    migrateSkills,
    migrateWeapons,
    toInt,
} from './npc-import-migration.ts';
import { hasSpecialisation, rankAfterClick, withSkillRank } from './npc-skill-edit.ts';
import { mapOriginStepNames, type OriginItemLike } from './origin-step-names.ts';

const { NumberField, SchemaField, StringField, BooleanField, ArrayField, ObjectField, HTMLField } = foundry.data.fields;

/** Skill catalog for a model class registered without a line (DH2 is the canonical default). */
const DEFAULT_SKILL_CATALOG_SYSTEM = 'dh2';

/**
 * Data model for NPC V2 actors.
 * Independent model architecture - does NOT extend CreatureTemplate.
 *
 * Designed for GM-centric workflow with:
 * - Minimal complexity (no XP, origin paths, acquisitions)
 * - Horde mechanics via mixin
 * - Manual stat overrides
 * - Simple weapon/armour modes
 *
 * @extends {ActorDataModel}
 */
/** Shape of a single characteristic in NPCData (no advance field). */
interface NPCCharacteristicData {
    label: string;
    short: string;
    base: number;
    modifier: number;
    unnatural: number;
    /** Purchased +5 advances (#503). 0 on an unsplit legacy stat block. */
    advance: number;
    /** XP paid for {@link advance}; derived by the NPC-advancement pass. */
    cost: number;
    /** Recoverable characteristic damage, subtracted from the total. */
    damage: number;
    total: number;
    bonus: number;
    /** Effective (post-modifier) value — alias of `total` (#415). */
    effectiveValue: number;
    /** Sum of bonus-only modifiers; 0 for NPCs (no bonus-only channel) (#415). */
    bonusModifier: number;
    /** Effective bonus = base bonus + bonusModifier (#415). */
    effectiveBonus: number;
}

/** Shape of a simple weapon entry for NPC V2. */
interface NPCV2SimpleWeapon {
    name: string;
    damage: string;
    pen: number;
    range: string;
    rof: string;
    clip: number;
    reload: string;
    special: string;
    class: 'melee' | 'pistol' | 'basic' | 'heavy' | 'thrown' | 'launcher';
}

/** One rendered row in {@link NPCData.trainedSkillsList} — a base skill or a specialization. */
interface NPCTrainedSkillRow {
    /** Base skill key, or `<key>:<spec-slug>` for a specialization row. */
    key: string;
    name: string;
    characteristic: string;
    /** Effective rank 0–4. */
    rank: number;
    trained: boolean;
    plus10: boolean;
    plus20: boolean;
    plus30: boolean;
    bonus: number;
    target: number;
}

/** What {@link NPCData.skillEntryTest} resolves for one specialisation entry. */
interface NPCSkillEntryTest {
    name: string;
    /** The entry's target number. */
    current: number;
    /** Its rank, 0–4. */
    rank: number;
    /** The characteristic key the target is on. */
    characteristic: string;
}

/** One row of {@link NPCData.specialistSkillGroups}: a specialisation entry, or the skill's own stored row. */
interface NPCSpecialistSkillRow {
    /** Position in the skill's stored `entries`, or `null` for the skill's own row. */
    index: number | null;
    name: string;
    /** Short code of the characteristic the row rolls against. */
    characteristic: string;
    /** Effective rank 0–4. */
    rank: number;
    trained: boolean;
    plus10: boolean;
    plus20: boolean;
    plus30: boolean;
    bonus: number;
    target: number;
}

/** One stored skill the basic-skill grid does not list, with its rows (#725). */
interface NPCSpecialistSkillGroup {
    key: string;
    label: string;
    /** Short code of the characteristic the skill itself rolls against. */
    characteristic: string;
    rows: NPCSpecialistSkillRow[];
}

/** A trailing bracket on a stored skill name: `Common Lore (Imperium)` → ` (Imperium)`. */
const TRAILING_BRACKET = /\s*\(([^)]*)\)\s*$/;

/**
 * The advancement-pricing capability {@link NPCData._prepareAdvancement} needs.
 *
 * Declared structurally rather than importing `AptitudeBasedSystemConfig` as a
 * value: that class reaches into the documents/applications layers, so a direct
 * import pulls a cycle back into the DataModel layer (`no-circular`). The model
 * depends on the capability, not the class — career-based lines (RT/DH1) simply do
 * not provide it and are skipped.
 */
interface AptitudeCostSource {
    getSkillCostTable: () => Record<number, number[]>;
    getCharacteristicCostTable: () => Record<number, number[]>;
    getTalentCostTable: () => Record<number, Record<number, number>>;
    getSkillAptitudes: (skillKey: string) => [string, string];
    getCharacteristicAptitudes: (charKey: string) => [string, string];
}

/** Whatever the registry hands back for a game system, including its null miss. */
type SystemConfigLike = ReturnType<typeof SystemConfigRegistry.getOrNull>;

/**
 * True when the active line prices advances against aptitudes (DH2/BC/DW/OW/IM).
 * Narrowed with `in` rather than a cast, so no `unknown` crosses the boundary.
 */
function isAptitudeCostSource(config: SystemConfigLike): config is SystemConfigLike & AptitudeCostSource {
    return (
        config !== null &&
        'getSkillCostTable' in config &&
        'getCharacteristicCostTable' in config &&
        'getTalentCostTable' in config &&
        'getSkillAptitudes' in config &&
        'getCharacteristicAptitudes' in config
    );
}

/** The owned-item surface {@link NPCData._buildAdvancementLedger} reads when pricing a build. */
interface AdvancementItemLike {
    type: string;
    system?: { tier?: number; aptitudes?: string[]; prCost?: number; cost?: number | null };
}

/** One specialization row on a specialist skill — mirrors the PC `SkillField` entry shape. */
interface NPCV2SkillEntry {
    name: string;
    specialization?: string;
    characteristic?: string;
    /** Purchased rank 0–4; the source of truth for this specialization. */
    advance: number;
    bonus?: number;
    /** Derived at prepare time. */
    trained?: boolean;
    plus10?: boolean;
    plus20?: boolean;
    plus30?: boolean;
    current?: number;
}

/**
 * Shape of a trained skill entry in the sparse trainedSkills object.
 *
 * `advance` (#503) is the authored rank and the source of truth; the boolean
 * flags are derived mirrors retained for template compatibility. Legacy entries
 * carry only the flags — {@link NPCData.skillRankOf} falls back to reading them.
 */
interface NPCV2TrainedSkill {
    name: string;
    characteristic: string;
    /** Purchased rank: 0 untrained, 1 known, 2 (+10), 3 (+20), 4 (+30). */
    advance?: number;
    trained: boolean;
    plus10: boolean;
    plus20: boolean;
    plus30?: boolean;
    bonus: number;
    /** Per-specialization rows for specialist skills (Common Lore, Trade, …). */
    entries?: NPCV2SkillEntry[];
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: declaration-merge with the trailing interface to apply engine mixin Declarations to the class type without per-field `declare` repetition
export default class NPCData extends HordeTemplate(ActorDataModel) {
    // Typed property declarations matching defineSchema()
    declare faction: string;
    declare subfaction: string;
    declare allegiance: string;
    declare primaryUse: 'npc' | 'vehicle' | 'ship';
    // #257: `type` was overloaded with two orthogonal axes — RAW tier and
    // creature nature. Split into `tier` (RAW) and `nature`. The legacy combined
    // `type` / dropped `role` are exposed as read-only getters for back-compat.
    declare tier: 'troop' | 'elite' | 'master' | 'horde';
    declare nature: 'none' | 'swarm' | 'creature' | 'daemon' | 'xenos';
    declare threatLevel: number;
    declare fate: { value: number; max: number };
    declare characteristics: {
        weaponSkill: NPCCharacteristicData;
        ballisticSkill: NPCCharacteristicData;
        strength: NPCCharacteristicData;
        toughness: NPCCharacteristicData;
        agility: NPCCharacteristicData;
        intelligence: NPCCharacteristicData;
        perception: NPCCharacteristicData;
        willpower: NPCCharacteristicData;
        fellowship: NPCCharacteristicData;
        influence: NPCCharacteristicData;
        [key: string]: NPCCharacteristicData;
    };
    declare wounds: {
        max: number;
        value: number;
        critical: number;
    };
    /** Fatigue (#420): NPCs suffer it as PCs do in every line; threshold and test modifier derived each prep. */
    declare fatigue: FatigueTrack;
    declare movement: {
        half: number;
        full: number;
        charge: number;
        run: number;
    };
    declare movementManual: boolean;
    /** Carrying capacity, derived each prep from the Strength Bonus (not stored; #699). */
    declare lifting: LiftingCapacity;
    declare size: number;
    declare initiative: {
        characteristic: string;
        base: string;
        bonus: number;
    };
    declare trainedSkills: Partial<Record<string, NPCV2TrainedSkill>>;
    /** Aptitudes derived from the stat block (#503); drives every advancement cost. */
    declare aptitudes: string[];
    /** Psy rating (#503); 0 for a non-psyker. */
    declare psy: { rating: number };
    /** Homologated with `CharacterData.experience`; `total` at spawn is the exact build cost. */
    declare experience: {
        used: number;
        total: number;
        available: number;
        /** Derived per-class breakdown, set by the NPC-advancement pass (not persisted). */
        spentSkills?: number;
        spentTalents?: number;
        spentCharacteristics?: number;
        spentPsychicPowers?: number;
    };
    declare weapons: {
        mode: 'simple' | 'embedded';
        simple: NPCV2SimpleWeapon[];
    };
    declare armour: NpcArmour;
    /** Optional homebrew body plan: renamed or lacking hit locations (#791). */
    declare bodyPlan: BodyPlan;
    declare specialAbilities: string;
    declare customStats: {
        enabled: boolean;
        /** Per-characteristic overrides; null (an emptied sheet input) means no override. */
        characteristics: Record<string, number | null>;
        /** Per-skill overrides; null (an emptied sheet input) means no override. */
        skills: Record<string, number | null>;
        combat: {
            initiative: number | null;
            dodge: number | null;
            parry: number | null;
        };
        wounds: number | null;
        movement: number | null;
    };
    declare pinnedAbilities: string[];
    declare template: string;
    declare quickNotes: string;
    declare tags: string[];
    declare equipment: Array<{ name: string; quantity: number }>;
    declare personality: {
        demeanor: string;
        goals: string;
        fears: string;
        quirks: string;
    };
    declare description: { value: string; chat: string; summary: string };
    declare tactics: string;
    declare source: { provenance: string; book: string; page: string; url: string; derivedFrom: string; errata: boolean };
    /**
     * Disposition toward the player characters (#73), on the line's scale
     * (`dispositionModel`): DH2's 0–100 characteristic, the other FFG lines'
     * −3..+3 ladder. `scale` records which model the value was stored under.
     * `personality` is the DH2 Personality (core): per Interaction
     * skill, the test modifier and the Disposition effect per degree.
     */
    declare disposition: { value: number; scale: string; personality: NpcPersonality };
    /**
     * Flag marking this NPC as available as a Reinforcement Character
     * ("Reinforcement Characters"). Shows the GM's
     * "Call in" panel on the NPC sheet (#77).
     */
    declare isReinforcement: boolean;
    /** The RC's printed call terms (core, #77). */
    declare reinforcement: {
        influenceMinimum: number | null;
        influenceCost: number | null;
        peerDiscount: { peer: string; amount: string };
        caller: { skill: string; specialization: string; rank: number | null; corruption: string };
    };

    // From HordeTemplate mixin
    declare horde: HordeData;

    /**
     * Identity and appearance, edited on the Biography tab the NPC shares with
     * characters (its other narrative lives in `description`, `tactics` and
     * `quickNotes`). It was once an empty getter, so the tab's inputs dropped every edit.
     */
    declare bio: BiographyData;

    /**
     * NPC origin path, derived from the NPC's owned `originPath` items (#243).
     * NPCs reuse the character sheet's origin-path UI + builder; this getter
     * reflects whatever origins are on the NPC so the bubbles, header rows, and
     * `originPathComplete` flag populate (rather than the old all-blank stub).
     * Computed from items (no schema field) since NPC origins are optional.
     */
    get originPath(): Record<string, string> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: the parent Actor + its items collection are loosely typed on the DataModel base
        const items = (this.parent as { items?: Iterable<OriginItemLike> } | null)?.items ?? [];
        return mapOriginStepNames(items);
    }

    /* -------------------------------------------- */
    /*  Model Configuration                         */
    /* -------------------------------------------- */

    /**
     * Characteristic schema factory.
     * @param {string} label - Display label
     * @param {string} short - Short name (e.g., "WS")
     * @returns {SchemaField}
     * @private
     */
    static _CharacteristicField(label: string, short: string): foundry.data.fields.DataField.Any {
        // NPCs carry the advancement triplet (#503) so a printed stat block can be
        // expressed as `base + advance × 5` and advanced through the normal dialog.
        // Both fields default to 0, so an unsplit legacy stat block (`base` = the
        // printed value, `advance` = 0) totals exactly as it always did.
        return characteristicField(label, short, { base: 30, total: 30, bonus: 3, advancement: true });
    }

    /** @inheritDoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        return {
            ...super.defineSchema(),

            // ===== ENGINE MIXIN SCHEMA SLOTS (batch-2) =====
            // OW Vehicle Movement (#156) — chase tracker slot, NPC drivers too.
            ...owVehicleMovementSchemaFields(),

            // === CORE IDENTITY ===
            faction: new StringField({ required: false, initial: '', blank: true }),
            subfaction: new StringField({ required: false, initial: '', blank: true }),
            allegiance: new StringField({ required: false, initial: '', blank: true }),

            // Primary use: determines optimal sheet layout
            primaryUse: new StringField({
                required: true,
                initial: 'npc',
                choices: ['npc', 'vehicle', 'ship'],
                label: 'WH40K.NPC.PrimaryUse',
            }),

            // Tier (RAW magnitude) and nature (creature kind) — the two axes the
            // old single `type` overloaded. `role` dropped (#257). Migration in
            // #migrateTypeRole maps a legacy `type` onto whichever axis it belongs to.
            tier: new StringField({
                required: true,
                initial: 'troop',
                choices: ['troop', 'elite', 'master', 'horde'],
            }),

            nature: new StringField({
                required: true,
                initial: 'none',
                choices: ['none', 'swarm', 'creature', 'daemon', 'xenos'],
            }),

            threatLevel: new NumberField({
                required: true,
                initial: 5,
                min: 1,
                // Greater daemons print threat far above the player-facing 1–30 band
                // ladder (e.g. Bloodthirster THREAT 98). The threat-band
                // table's top band is open-ended (Number.POSITIVE_INFINITY), so the
                // ceiling here only guards against OCR misreads, not RAW values.
                max: 100,
                integer: true,
            }),

            // Fate points (#258) — RAW: only elite/master-tier NPCs carry Fate, but
            // the field is always present (initial 0); the sheet surfaces the control
            // only for those tiers. Mirrors the character fate {value,max} shape.
            fate: new SchemaField({
                value: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                max: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
            }),

            // === CHARACTERISTICS ===
            // Mapped from the canonical CHARACTERISTICS table (#464); NPCs carry
            // the full ten including Influence.
            characteristics: new SchemaField(buildCharacteristicFields((label, short) => this._CharacteristicField(label, short))),

            // === WOUNDS ===
            wounds: woundsField({ max: 10, value: 10, critical: 0, nullable: true }),

            // === FATIGUE === (#420) Every line's Fatigue sources — unarmed hits, Critical
            // Effects, Shocking, a grapple's Damage Opponent — strike NPCs as they do PCs.
            fatigue: fatigueField(),

            // === MOVEMENT ===
            movement: movementField({ half: 3, full: 6, charge: 9, run: 18, withLeap: false }),
            // When true, `movement` holds the printed statblock line and is NOT
            // recomputed from Agility bonus + size (many creatures deviate from the
            // AgB formula — fast beasts, flyers, slow constructs).
            movementManual: new BooleanField({ required: true, initial: false }),

            size: sizeField({ nullable: true }),

            // === INITIATIVE ===
            initiative: initiativeField({ nullable: true }),

            // === TRAINED SKILLS (SPARSE) ===
            // Only store skills the NPC actually has, not all 48.
            // Authored shape (#503, see docs/pack-authoring.md → NPC Trained Skills):
            //   { "awareness": { name, characteristic, advance: 0-4, trained, plus10,
            //                    plus20, plus30, bonus, entries?: [...] } }
            // `advance` is the source of truth; the boolean flags are derived mirrors
            // kept for template compatibility. Specialist skills carry `entries[]`, the
            // same per-specialization array the PC SkillField uses, so two
            // specializations of one skill no longer collide on the base key.
            trainedSkills: new ObjectField({
                required: true,
                initial: {},
            }),

            // === APTITUDES (DERIVED, #503) ===
            // RAW never prints aptitudes for an NPC; they are derived from the stat
            // block by the NPC-advancement pass and stored so costs are inspectable.
            aptitudes: new ArrayField(new StringField({ required: true }), { required: true, initial: [] }),

            // === EXPERIENCE (#503) ===
            // Homologated with CharacterData.experience so the Advancement Dialog and
            // sheet partials work identically on an NPC. `total` at spawn is the exact
            // cost of every advancement the stat block already has.
            experience: new SchemaField({
                used: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                total: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                available: new NumberField({ required: true, initial: 0, integer: true }),
            }),

            // === PSY RATING (#503) ===
            // Psyker NPCs print "Psy Rating: N"; 0 for everyone else. Owned
            // psychicPower items supply the per-power side of the XP total.
            psy: new SchemaField({
                rating: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
            }),

            // === WEAPONS (SIMPLE MODE) ===
            // NPCs use simple inline weapons, not full item-based weapons
            weapons: new SchemaField({
                mode: new StringField({
                    required: true,
                    initial: 'simple',
                    choices: ['simple', 'embedded'],
                }),
                simple: new ArrayField(
                    new SchemaField({
                        name: new StringField({ required: true, initial: '' }),
                        damage: new StringField({ required: true, initial: '1d10' }),
                        pen: new NumberField({ required: true, initial: 0, integer: true }),
                        range: new StringField({ required: true, initial: 'Melee' }),
                        rof: new StringField({ required: true, initial: 'S/-/-' }),
                        clip: new NumberField({ required: true, initial: 0, integer: true }),
                        reload: new StringField({ required: true, initial: '-' }),
                        special: new StringField({ required: false, initial: '', blank: true }),
                        class: new StringField({
                            required: true,
                            initial: 'melee',
                            choices: ['melee', 'pistol', 'basic', 'heavy', 'thrown', 'launcher'],
                        }),
                    }),
                    { required: true, initial: [] },
                ),
            }),

            // === ARMOUR ===
            armour: new SchemaField({
                mode: new StringField({
                    required: true,
                    initial: 'simple',
                    choices: ['simple', 'locations'],
                }),
                total: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                // `true` when a raw/source-material AP was authored (via the legacy
                // `armourPoints` line, migrated in). Equipped armour still sets the
                // AP over it (#611); it applies only while nothing is equipped. When
                // `false`, the armour is derived at prepare time from the listed items.
                authored: new BooleanField({ required: true, initial: false }),
                // Location-based (if mode is "locations")
                locations: new SchemaField({
                    head: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    body: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    leftArm: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    rightArm: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    leftLeg: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    rightLeg: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
                }),
            }),

            // === BODY PLAN === (#791) optional homebrew names for, or lack of, hit locations
            bodyPlan: bodyPlanSchema(),

            // === BIOGRAPHY === (identity and appearance; the Biography tab edits it)
            bio: biographyField(),

            // === SPECIAL ABILITIES ===
            specialAbilities: new HTMLField({ required: false, initial: '', blank: true }),

            // === CUSTOM STATS (MANUAL OVERRIDES) ===
            // Allows GM to manually override any calculated value
            customStats: new SchemaField({
                enabled: new BooleanField({ required: true, initial: false }),
                characteristics: new ObjectField({ initial: {} }), // { "strength": 42 }
                skills: new ObjectField({ initial: {} }), // { "awareness": 65 }
                combat: new SchemaField({
                    initiative: new NumberField({ required: false, nullable: true }),
                    dodge: new NumberField({ required: false, nullable: true }),
                    parry: new NumberField({ required: false, nullable: true }),
                }),
                wounds: new NumberField({ required: false, nullable: true }),
                movement: new NumberField({ required: false, nullable: true }),
            }),

            // === PINNED ABILITIES ===
            // Track which abilities are pinned for overview display
            pinnedAbilities: new ArrayField(new StringField({ required: true }), { required: true, initial: [] }),

            // === GM UTILITIES ===
            template: new StringField({ required: false, initial: '', blank: true }), // UUID of source template
            quickNotes: new HTMLField({ required: false, initial: '', blank: true }), // GM-only tactical notes
            tags: new ArrayField(new StringField({ required: true }), { required: true, initial: [] }),
            // Carried equipment from an NPC Template that matched no compendium item (#670);
            // matched entries become owned items instead.
            equipment: new ArrayField(
                new SchemaField({
                    name: new StringField({ required: true, initial: '', blank: true }),
                    quantity: new NumberField({ required: true, initial: 1, min: 1, integer: true }),
                }),
                { required: true, initial: [] },
            ),

            // === ROLEPLAY FIELDS ===
            personality: new SchemaField({
                demeanor: new StringField({ required: false, initial: '', blank: true }),
                goals: new StringField({ required: false, initial: '', blank: true }),
                fears: new StringField({ required: false, initial: '', blank: true }),
                quirks: new StringField({ required: false, initial: '', blank: true }),
            }),

            // === NOTES ===
            description: descriptionField(),
            tactics: new HTMLField({ required: false, initial: '', blank: true }),
            source: provenanceField(),

            // === SOCIAL / DISPOSITION (#73) — the line's model sets the scale ===
            disposition: NPCData.#dispositionSchema(NPCData.dispositionModelFor((this as { gameSystem?: string }).gameSystem)),

            // === REINFORCEMENT ("Reinforcement Characters") ===
            // True when this NPC may be called in via Influence as a Reinforcement.
            isReinforcement: new BooleanField({ required: true, initial: false }),
            // The RC's printed call terms (core): Influence Minimum, Influence
            // Cost, and an optional Peer-talent discount ("Peer (X) talent lowers
            // Influence Cost by N"). Null/blank for an NPC with no printed terms.
            reinforcement: new SchemaField({
                influenceMinimum: new NumberField({ required: true, nullable: true, initial: null, min: 0, integer: true }),
                influenceCost: new NumberField({ required: true, nullable: true, initial: null, min: 0, integer: true }),
                peerDiscount: new SchemaField({
                    /** The Peer talent's group, as printed (e.g. "Adepta Sororitas"). */
                    peer: new StringField({ required: true, initial: '', blank: true }),
                    /** The discount: a number or a dice formula (the Arco-Flagellant's "1d5"). */
                    amount: new StringField({ required: true, initial: '', blank: true }),
                }),
                // Extra terms some RCs print for the Acolyte who calls them, e.g. the
                // Thrice-Bound Daemonhost (a DH2 supplement): "must possess the
                // Forbidden Lore (Daemonology) skill at the Trained level, and gains
                // 1d5 Corruption points". Blank / null when the RC prints none.
                caller: new SchemaField({
                    /** The skill the caller must have: an actor skill key (e.g. "forbiddenLore"). */
                    skill: new StringField({ required: true, initial: '', blank: true }),
                    /** The specialisation of that skill, as the skill pack names it (e.g. "Daemonology"). */
                    specialization: new StringField({ required: true, initial: '', blank: true }),
                    /** The minimum rank (1 Known, 2 Trained, 3 Experienced, 4 Veteran). */
                    rank: new NumberField({ required: true, nullable: true, initial: null, min: 1, max: 4, integer: true }),
                    /** Corruption the caller gains: a number or a dice formula (e.g. "1d5"). */
                    corruption: new StringField({ required: true, initial: '', blank: true }),
                }),
            }),
        };
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Back-compat read-only view of the legacy single `type` field (#257). Returns
     * the creature nature when set, otherwise the tier — the same value the old
     * overloaded field held. Readers that only care about the combined value (token
     * darkvision, threat tooling, exporters) keep working unchanged.
     */
    get type(): 'troop' | 'elite' | 'master' | 'horde' | 'swarm' | 'creature' | 'daemon' | 'xenos' {
        return this.nature !== 'none' ? this.nature : this.tier;
    }

    /** Back-compat: `role` was dropped (#257); always empty now. */
    get role(): string {
        return '';
    }

    /**
     * Get the NPC type label.
     * @type {string}
     */
    get typeLabel(): string {
        const key = `WH40K.NPCType.${this.type.charAt(0).toUpperCase()}${this.type.slice(1)}`;
        return game.i18n.localize(key);
    }

    /**
     * Get threat level description.
     * @type {string}
     */
    get threatDescription(): string {
        return game.i18n.localize(tierBandFor(this.threatLevel).descriptionKey);
    }

    /**
     * Get a threat summary string.
     * @type {string}
     */
    get threatSummary(): string {
        return `${this.typeLabel} (Threat ${this.threatLevel})`;
    }

    /**
     * Is this a horde-type NPC?
     * @type {boolean}
     */
    get isHorde(): boolean {
        return this.type === 'horde' || this.type === 'swarm';
    }

    /**
     * Is this a significant threat (elite or above)?
     * @type {boolean}
     */
    get isElite(): boolean {
        return this.type === 'elite' || this.type === 'master';
    }

    /**
     * Get role label.
     * @type {string}
     */
    get roleLabel(): string {
        // Role was dropped (#257); the getter returns '' so there is no label.
        if (this.role === '') return '';
        const key = `WH40K.NPCRole.${this.role.charAt(0).toUpperCase()}${this.role.slice(1)}`;
        return game.i18n.localize(key);
    }

    /**
     * Get toughness bonus.
     * @type {number}
     */
    get toughnessBonus(): number {
        return this.characteristics.toughness.bonus;
    }

    /**
     * Get threat tier info with color and label.
     * @type {Object}
     */
    get threatTier(): { key: string; label: string; color: string } {
        const band = tierBandFor(this.threatLevel);
        return { key: band.key, label: game.i18n.localize(band.labelKey), color: band.color };
    }

    /**
     * Get effective stats with custom overrides applied.
     * @type {Object}
     */
    get effectiveStats(): {
        characteristics: Record<string, number>;
        skills: Record<string, number>;
        combat: { initiative: number; dodge: number; parry: number };
        wounds: number;
        movement: number;
    } {
        const characteristics: Record<string, number> = {};
        const skills: Record<string, number> = {};
        const stats = {
            characteristics,
            skills,
            combat: {
                initiative: this.initiative.bonus,
                dodge: this.getSkillTarget('dodge'),
                parry: this.getSkillTarget('parry'),
            },
            wounds: this.wounds.max,
            movement: this.movement.half,
        };

        // Copy characteristics
        for (const [key, char] of Object.entries(this.characteristics)) {
            stats.characteristics[key] = char.total;
        }

        // Copy trained skills
        for (const key of Object.keys(this.trainedSkills)) {
            stats.skills[key] = this.getSkillTarget(key);
        }

        // Apply custom overrides if enabled
        if (this.customStats.enabled) {
            // Override characteristics and skills; null (an emptied sheet input) is no override.
            for (const [key, value] of Object.entries(this.customStats.characteristics)) {
                if (value !== null) stats.characteristics[key] = value;
            }
            for (const [key, value] of Object.entries(this.customStats.skills)) {
                if (value !== null) stats.skills[key] = value;
            }
            // Override combat stats (number | null — null means "use derived value")
            if (this.customStats.combat.initiative !== null) {
                stats.combat.initiative = this.customStats.combat.initiative;
            }
            if (this.customStats.combat.dodge !== null) {
                stats.combat.dodge = this.customStats.combat.dodge;
            }
            if (this.customStats.combat.parry !== null) {
                stats.combat.parry = this.customStats.combat.parry;
            }
            // Override wounds
            if (this.customStats.wounds !== null) {
                stats.wounds = this.customStats.wounds;
            }
            // Override movement
            if (this.customStats.movement !== null) {
                stats.movement = this.customStats.movement;
            }
        }

        return stats;
    }

    /**
     * Get the list of trained skills as an array for display.
     * @type {Array<Object>}
     */
    get trainedSkillsList(): NPCTrainedSkillRow[] {
        const list: NPCTrainedSkillRow[] = [];
        for (const [key, skill] of Object.entries(this.trainedSkills)) {
            if (skill === undefined) continue;
            const entries = Array.isArray(skill.entries) ? skill.entries : [];
            const rank = NPCData.skillRankOf(skill);

            // A specialist skill whose ranks all live on its entries has no bare row
            // of its own — emitting one would render an untrained "Common Lore" beside
            // the specializations the NPC actually has.
            if (rank > 0 || entries.length === 0) {
                list.push({
                    key,
                    name: skill.name !== '' ? skill.name : key,
                    characteristic: this.skillRowCharacteristic(key),
                    rank,
                    ...rankFlags(rank),
                    bonus: skill.bonus,
                    target: this.getSkillTarget(key),
                });
            }

            const baseName = skill.name !== '' ? skill.name : key;
            for (const entry of entries) {
                const specialization = NPCData.skillEntryName(entry);
                if (specialization === '') continue;
                const entryRank = NPCData.skillRankOf(entry);
                list.push({
                    key: `${key}:${specialization.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
                    // An entry printed without a specialisation carries the skill's own name.
                    name: specialization.toLowerCase() === baseName.toLowerCase() ? baseName : `${baseName} (${specialization})`,
                    characteristic: this.skillRowCharacteristic(key, entry),
                    rank: entryRank,
                    ...rankFlags(entryRank),
                    bonus: entry.bonus ?? 0,
                    target: this.skillEntryTarget(key, entry),
                });
            }
        }
        return list.sort((a, b) => a.name.localeCompare(b.name));
    }

    /**
     * What a text stat block prints for the NPC's skills (#725): every row of
     * {@link trainedSkillsList}, specialisations included, each followed by what
     * its training and bonus add to the characteristic. A row that adds nothing
     * prints its name alone.
     */
    get statBlockSkills(): string[] {
        return this.trainedSkillsList.map((row) => {
            // The ladder over a characteristic of 0 leaves only what rank and bonus add; an unranked row adds its bonus alone.
            const modifier = computeSkillTarget(0, row.rank, row.bonus, false).current;
            if (modifier === 0) return row.name;
            return `${row.name} ${modifier > 0 ? '+' : '-'}${Math.abs(modifier)}`;
        });
    }

    /**
     * Display state for any catalogue skill, trained or not (#503) — the single
     * source the sheet's basic-skill grid renders from.
     *
     * Exists so the sheet stops re-implementing the rank ladder and the
     * untrained rule inline: that copy silently capped Veteran (+30) at +20 and
     * could drift from {@link getSkillTarget} on every other axis too.
     */
    skillDisplay(skillKey: string): { rank: number; trained: boolean; plus10: boolean; plus20: boolean; plus30: boolean; target: number } {
        const rank = NPCData.skillRankOf(this.trainedSkills[skillKey]);
        return {
            rank,
            ...rankFlags(rank),
            target: this.getSkillTarget(skillKey),
        };
    }

    /**
     * This line's non-specialist skill catalog (DH1/RT list Concealment and Silent
     * Move, DH2-family lines Parry and Stealth, …) — what the sheet's basic-skill
     * grid and its add-skill picker offer.
     */
    get standardSkills(): StandardSkillEntry[] {
        return NPCData.standardSkillsFor((this.constructor as { gameSystem?: string }).gameSystem);
    }

    /** This line's specialist skills (Common Lore, Trade, …): what the sheet's add-specialisation dialog offers. */
    get specialistSkills(): StandardSkillEntry[] {
        return specialistSkillsForSystem((this.constructor as { gameSystem?: string }).gameSystem ?? DEFAULT_SKILL_CATALOG_SYSTEM);
    }

    /** A skill key's display label from the skill catalog (specialist skills included), or the key itself when unknown. */
    skillLabel(skillKey: string): string {
        return skillLabel(skillKey);
    }

    /** The Disposition rule set of a model class's line (#73), DH2 for a class registered without one. */
    static dispositionModelFor(gameSystem: string | undefined): DispositionModelDef {
        return SystemConfigRegistry.getOrNull(gameSystem ?? DEFAULT_SKILL_CATALOG_SYSTEM)?.getDispositionModel() ?? DISPOSITION_MODELS.none;
    }

    /** This NPC's line's Disposition rule set (#73). */
    get dispositionModel(): DispositionModelDef {
        return NPCData.dispositionModelFor((this.constructor as { gameSystem?: string }).gameSystem);
    }

    /**
     * The Disposition field for a line's model: the value on its scale, the model
     * it was stored under, and the DH2 Personality (one row per Interaction skill
     * a Personality table lists). Every row starts empty: the
     * GM enters the NPC's Personality, from the book's examples or their own.
     */
    static #dispositionSchema(model: DispositionModelDef): foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField.Any>> {
        const row = (): foundry.data.fields.SchemaField<Record<string, foundry.data.fields.DataField.Any>> =>
            new SchemaField({
                modifier: new NumberField({ required: true, initial: 0, integer: true }),
                effect: new StringField({ required: true, blank: true, initial: '' }),
                basis: new StringField({ required: true, blank: true, initial: '', choices: ['', 'dos', 'dof'] }),
            });
        return new SchemaField({
            value: new NumberField({ required: true, initial: model.initial, min: model.min, max: model.max, integer: true }),
            scale: new StringField({ required: true, initial: model.model, choices: ['characteristic', 'ladder', 'none'] }),
            personality: new SchemaField({
                name: new StringField({ required: true, blank: true, initial: '' }),
                zeroDisposition: new StringField({ required: true, blank: true, initial: '' }),
                skills: new SchemaField(Object.fromEntries(PERSONALITY_SKILLS.map((skill) => [skill, row()]))),
            }),
        });
    }

    /** The non-specialist skill catalog of a model class's line, DH2 for a class registered without one. */
    static standardSkillsFor(gameSystem: string | undefined): StandardSkillEntry[] {
        return standardSkillsForSystem(gameSystem ?? DEFAULT_SKILL_CATALOG_SYSTEM);
    }

    /**
     * The characteristic one of this NPC's skill rows rolls against (#725): the
     * specialisation entry's own, then its skill's stored one, then the catalog's
     * for the skill key (`dodge` → `agility`). A blank stored value is unset.
     *
     * Every reader goes through here — the row label, the row target and the
     * sheet's rank toggles — so a label and its target cannot disagree.
     */
    skillRowCharacteristic(skillKey: string, entry?: NPCV2SkillEntry): string {
        return resolveSkillCharacteristic(skillKey, entry?.characteristic, this.trainedSkills[skillKey]?.characteristic);
    }

    /**
     * The short code (`Ag`, `WS`) of the characteristic a skill row rolls against —
     * what the sheet prints beside the skill, read off the same characteristic the
     * target is computed on (#725). A stored value naming no characteristic of this
     * NPC is returned as stored, beside the target of 0 it produces.
     */
    skillRowCharacteristicShort(skillKey: string, entry?: NPCV2SkillEntry): string {
        const key = this.skillRowCharacteristic(skillKey, entry);
        const short = this.getCharacteristic(key)?.short;
        return short !== undefined && short !== '' ? short : key;
    }

    /**
     * Target number for one specialization row. Mirrors {@link getSkillTarget} but
     * reads the entry's own rank / bonus, and the characteristic
     * {@link skillRowCharacteristic} resolves for it.
     */
    skillEntryTarget(skillKey: string, entry: NPCV2SkillEntry): number {
        const char = this.getCharacteristic(this.skillRowCharacteristic(skillKey, entry));
        if (char === null) return 0;
        const gameSystem = (this.constructor as { gameSystem?: string }).gameSystem;
        const systemConfig = gameSystem !== undefined ? SystemConfigRegistry.getOrNull(gameSystem) : null;
        const rank = NPCData.skillRankOf(entry);
        return computeSkillTarget(char.total, rank, entry.bonus ?? 0, systemConfig?.usesAptitudes === true).current;
    }

    /**
     * What a specialisation entry is called: its specialisation, or its name when
     * the specialisation is blank (the shape the authoring tool writes for a skill
     * printed once bare and once with a specialisation).
     */
    static skillEntryName(entry: NPCV2SkillEntry): string {
        const specialization = entry.specialization ?? '';
        return specialization !== '' ? specialization : entry.name;
    }

    /**
     * The entry a roll names (#725): its position in the skill's stored `entries`
     * (a number, or the digits the sheet's roll button carries), or its name
     * without regard to case. `undefined` when the skill has no such entry.
     */
    findSkillEntry(skillKey: string, speciality: string | number | undefined): NPCV2SkillEntry | undefined {
        const stored = this.trainedSkills[skillKey]?.entries;
        const entries = Array.isArray(stored) ? stored : [];
        if (speciality === undefined || speciality === '') return undefined;
        if (typeof speciality === 'number') return Number.isInteger(speciality) ? entries[speciality] : undefined;
        if (/^\d+$/.test(speciality)) return entries[Number.parseInt(speciality, 10)];
        const wanted = speciality.toLowerCase();
        return entries.find((entry) => NPCData.skillEntryName(entry).toLowerCase() === wanted);
    }

    /**
     * What rolling a specialisation entry tests (#725): its name, the target and
     * rank its row shows, and the characteristic that target is on. `undefined`
     * when {@link findSkillEntry} finds none, or the entry has no name (it is not
     * a row, so it is not a test).
     */
    skillEntryTest(skillKey: string, speciality: string | number | undefined): NPCSkillEntryTest | undefined {
        const entry = this.findSkillEntry(skillKey, speciality);
        if (entry === undefined) return undefined;
        const name = NPCData.skillEntryName(entry);
        if (name === '') return undefined;
        return {
            name,
            current: this.skillEntryTarget(skillKey, entry),
            rank: NPCData.skillRankOf(entry),
            characteristic: this.skillRowCharacteristic(skillKey, entry),
        };
    }

    /**
     * Every stored skill the basic-skill grid does not list (#725), with its rows:
     * a skill that carries specialisation entries, and a skill this line's standard
     * catalog has no row for (a specialist skill stored flat as `Common Lore
     * (Imperium)`, or a GM's own). The sheet's specialist panel and its roll
     * buttons render from here, so a stored row is never invisible.
     *
     * A row's `index` is its position in the stored `entries`, which is what
     * {@link findSkillEntry} reads back; the skill's own row has `null`.
     */
    get specialistSkillGroups(): NPCSpecialistSkillGroup[] {
        const standard = new Set(this.standardSkills.map((skill) => skill.key));
        const groups: NPCSpecialistSkillGroup[] = [];
        for (const [key, skill] of Object.entries(this.trainedSkills)) {
            if (skill === undefined) continue;
            const entries = Array.isArray(skill.entries) ? skill.entries : [];
            const isStandard = standard.has(key);

            const bracket = TRAILING_BRACKET.exec(skill.name);
            const bareName = skill.name.replace(TRAILING_BRACKET, '').trim();
            const catalogLabel = skillLabel(key);
            const label = catalogLabel !== key ? catalogLabel : bareName !== '' ? bareName : key;
            const rows: NPCSpecialistSkillRow[] = [];

            // The skill's own row: a standard skill's is already in the basic grid, and
            // a skill whose ranks all live on its entries has none (as in trainedSkillsList).
            const rank = NPCData.skillRankOf(skill);
            if (!isStandard && (rank > 0 || entries.length === 0)) {
                const specialisation = bracket?.[1]?.trim() ?? '';
                rows.push({
                    index: null,
                    name: specialisation !== '' ? specialisation : skill.name !== '' ? skill.name : label,
                    characteristic: this.skillRowCharacteristicShort(key),
                    rank,
                    ...rankFlags(rank),
                    bonus: skill.bonus,
                    target: this.getSkillTarget(key),
                });
            }

            entries.forEach((entry, index) => {
                const name = NPCData.skillEntryName(entry);
                if (name === '') return;
                const entryRank = NPCData.skillRankOf(entry);
                rows.push({
                    index,
                    name,
                    characteristic: this.skillRowCharacteristicShort(key, entry),
                    rank: entryRank,
                    ...rankFlags(entryRank),
                    bonus: entry.bonus ?? 0,
                    target: this.skillEntryTarget(key, entry),
                });
            });

            if (rows.length > 0) groups.push({ key, label, characteristic: this.skillRowCharacteristicShort(key), rows });
        }
        return groups.sort((a, b) => a.label.localeCompare(b.label));
    }

    /* -------------------------------------------- */
    /*  Characteristic Mapping                      */
    /* -------------------------------------------- */

    /**
     * Map characteristic short names to full keys.
     * @type {Object<string, string>}
     */
    static CHARACTERISTIC_MAP: Record<string, string> = CHARACTERISTIC_SHORT_TO_FULL;

    /**
     * Get a characteristic by its short name or full key.
     * @param {string} key - Short name (e.g., "Ag") or full key (e.g., "agility")
     * @returns {object|null}
     */
    getCharacteristic(key: string): NPCCharacteristicData | null {
        if (key in this.characteristics) {
            return this.characteristics[key] ?? null;
        }
        const fullKey = NPCData.CHARACTERISTIC_MAP[key];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: Record index access may be undefined at runtime
        if (fullKey === undefined || !(fullKey in this.characteristics)) {
            return null;
        }
        return this.characteristics[fullKey] ?? null;
    }

    /* -------------------------------------------- */
    /*  Skill Methods                               */
    /* -------------------------------------------- */

    /**
     * Effective rank of a trained-skill entry (#503).
     *
     * `advance` is the authored source of truth. Legacy entries (and anything the
     * prose importer produced before the advancement shape existed) carry only the
     * cumulative boolean flags, so fall back to counting those — which keeps every
     * un-migrated NPC rendering exactly as before.
     */
    static skillRankOf(skill: SkillRankSource | undefined): number {
        return skillRankFrom(skill);
    }

    /**
     * Calculate the target number for a skill test.
     *
     * Routes through the shared {@link computeSkillTarget} ladder (#503) rather than
     * re-adding the flags inline, so the NPC path and the PC path can no longer
     * disagree — the +30 Veteran rank in particular was previously capped at +20 on
     * the sheet's own recompute.
     * @param {string} skillName - The skill key (e.g., "awareness", "dodge")
     * @returns {number} The target number for the skill test.
     */
    getSkillTarget(skillName: string): number {
        // A Custom Stat Override (the skill's own, else the combat block's Dodge or Parry)
        // is the target outright, whatever the characteristic behind the skill.
        const override = this.#customSkillOverride(skillName);
        if (override !== null) return override;

        const skill = this.trainedSkills[skillName];
        const char = this.getCharacteristic(this.skillRowCharacteristic(skillName));
        if (char === null) return 0;

        const gameSystem = (this.constructor as { gameSystem?: string }).gameSystem;
        const systemConfig = gameSystem !== undefined ? SystemConfigRegistry.getOrNull(gameSystem) : null;
        const usesAptitudes = systemConfig?.usesAptitudes === true;

        let target: number;
        if (skill !== undefined) {
            target = computeSkillTarget(char.total, NPCData.skillRankOf(skill), skill.bonus !== 0 ? skill.bonus : 0, usesAptitudes).current;
        } else {
            // Untrained: flat -20 in DH2e (Known/Trained/Experienced/Veteran ladder),
            // half characteristic for career-based systems (#423).
            target = untrainedSkillBase(char.total, usesAptitudes);
        }
        return target;
    }

    /** A skill's Custom Stat Override: its own, else the combat block's Dodge or Parry; null when none is set or the overrides are off. */
    #customSkillOverride(skillName: string): number | null {
        if (!this.customStats.enabled) return null;
        const combat = skillName === 'dodge' || skillName === 'parry' ? this.customStats.combat[skillName] : null;
        return this.#customOverride(this.customStats.skills[skillName]) ?? this.#customOverride(combat);
    }

    /**
     * Add a trained skill to this NPC.
     * @param {string} name - The skill key
     * @param {string} characteristic - The characteristic key
     * @param {string} level - Training level: "trained", "plus10", or "plus20"
     * @param {number} bonus - Additional bonus
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    addTrainedSkill(name: string, characteristic: string | null = null, level = 'trained', bonus = 0): unknown {
        const skills = foundry.utils.deepClone(this.trainedSkills);

        skills[name] = {
            name: name,
            characteristic: resolveSkillCharacteristic(name, characteristic),
            trained: true,
            // `level` is a rank key from the line's ladder (trained / plus10 / plus20 / plus30).
            plus10: level === 'plus10' || level === 'plus20' || level === 'plus30',
            plus20: level === 'plus20' || level === 'plus30',
            plus30: level === 'plus30',
            bonus: bonus,
        };

        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.trainedSkills': skills });
    }

    /**
     * Remove a trained skill from this NPC.
     * @param {string} name - The skill key
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    removeSkill(name: string): unknown {
        const skills = foundry.utils.deepClone(this.trainedSkills);
        delete skills[name];
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.trainedSkills': skills });
    }

    /**
     * Apply a click on rank box `clicked` of a skill, or of the specialisation at
     * `entryIndex` in its stored `entries` (#815): the row goes to that rank, or one
     * lower when it is already there. The skill's own row keeps the characteristic it
     * already rolls on (#725).
     */
    async clickSkillRank(skillKey: string, clicked: number, entryIndex: number | null = null): Promise<void> {
        const stored = this.trainedSkills[skillKey];
        if (entryIndex !== null) {
            const entries = stored?.entries ?? [];
            const target = entries.at(entryIndex);
            if (target === undefined) return;
            const edited = withSkillRank(target, rankAfterClick(target, clicked));
            await this.#updateSkillRow(skillKey, { entries: entries.map((entry, index) => (index === entryIndex ? edited : entry)) });
            return;
        }
        await this.#updateSkillRow(
            skillKey,
            withSkillRank(
                { ...stored, name: stored?.name ?? skillLabel(skillKey), characteristic: this.skillRowCharacteristic(skillKey), bonus: stored?.bonus ?? 0 },
                rankAfterClick(stored, clicked),
            ),
        );
    }

    /**
     * Add a specialisation at the first rank (#815): a skill written onto a stat
     * block is one the NPC has. False when the NPC already has it.
     */
    async addSpecialisation(skillKey: string, specialisation: string): Promise<boolean> {
        const stored = this.trainedSkills[skillKey];
        const entries = stored?.entries ?? [];
        if (hasSpecialisation(entries, specialisation)) return false;
        const entry = withSkillRank({ name: specialisation, specialization: specialisation, bonus: 0 }, 1);
        const row = stored ?? withSkillRank({ name: skillLabel(skillKey), characteristic: this.skillRowCharacteristic(skillKey), bonus: 0 }, 0);
        await this.#updateSkillRow(skillKey, { ...row, entries: [...entries, entry] });
        return true;
    }

    /** Merge `row` into the stored skill `skillKey`. */
    async #updateSkillRow(skillKey: string, row: Partial<NPCV2TrainedSkill>): Promise<void> {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        await this.parent.update({ system: { trainedSkills: { [skillKey]: row } } });
    }

    /**
     * Update a trained skill's properties.
     * @param {string} name - The skill key
     * @param {Object} updates - Properties to update
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: updates object contains caller-provided data; Record<string,unknown> is the documented pattern here
    updateSkill(name: string, updates: Record<string, unknown>): unknown {
        const skills = foundry.utils.deepClone(this.trainedSkills);
        if (skills[name] === undefined) return this.parent;

        Object.assign(skills[name], updates);
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.trainedSkills': skills });
    }

    /* -------------------------------------------- */
    /*  Weapon Methods                              */
    /* -------------------------------------------- */

    /**
     * Switch weapon mode between simple and embedded.
     * @param {string} mode - The mode to switch to: "simple" or "embedded"
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    switchWeaponMode(mode: string): unknown {
        if (!['simple', 'embedded'].includes(mode)) return this.parent;
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.weapons.mode': mode });
    }

    /**
     * Add a simple weapon.
     * @param {Object} data - Weapon data
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: data is caller-supplied weapon data; Record<string,unknown> is the documented pattern; return is untyped Foundry Promise
    addSimpleWeapon(data: Record<string, unknown> = {}): unknown {
        const weapons = foundry.utils.deepClone(this.weapons.simple);
        const weaponClass = (data['class'] as NPCV2SimpleWeapon['class'] | undefined) ?? 'melee';
        weapons.push({
            name: (data['name'] as string) || 'New Weapon',
            damage: (data['damage'] as string) || '1d10',
            pen: (data['pen'] as number) || 0,
            range: (data['range'] as string) || 'Melee',
            rof: (data['rof'] as string) || 'S/-/-',
            clip: (data['clip'] as number) || 0,
            reload: (data['reload'] as string) || '-',
            special: (data['special'] as string) || '',
            class: weaponClass,
        });
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.weapons.simple': weapons });
    }

    /**
     * Remove a simple weapon by index.
     * @param {number} index - The weapon index
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    removeSimpleWeapon(index: number): unknown {
        const weapons = foundry.utils.deepClone(this.weapons.simple);
        if (index < 0 || index >= weapons.length) return this.parent;
        weapons.splice(index, 1);
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.weapons.simple': weapons });
    }

    /**
     * Promote a simple weapon to an embedded weapon item.
     * @param {number} index - The simple weapon index to promote
     * @returns {Promise<Item|null>} The created weapon item, or null on failure
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because createEmbeddedDocuments returns an untyped Foundry Document
    async promoteSimpleWeapon(index: number): Promise<unknown> {
        const weapons = this.weapons.simple;
        const weapon = weapons[index];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: array index access may be undefined at runtime
        if (weapon === undefined) return null;

        // Create the weapon item
        const itemData = {
            name: weapon.name,
            type: 'weapon',
            system: {
                damage: weapon.damage,
                penetration: weapon.pen,
                range: weapon.range,
                rateOfFire: weapon.rof,
                clip: weapon.clip,
                reload: weapon.reload,
                special: weapon.special,
                class: weapon.class,
            },
        };

        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, no-restricted-syntax -- boundary: this.parent is any-typed Foundry document; result array holds untyped Document
        const [createdItem] = (await this.parent.createEmbeddedDocuments('Item', [itemData])) as [unknown];

        // Remove from simple weapons
        if (createdItem !== null) {
            await this.removeSimpleWeapon(index);
        }

        return createdItem;
    }

    /* -------------------------------------------- */
    /*  Armour Methods                              */
    /* -------------------------------------------- */

    /**
     * Derive the NPC's fatigue threshold and test modifier (#420), exactly as a
     * PC's: the line's model from its Toughness (and, halving, Willpower) bonus.
     * @protected
     */
    _prepareFatigue(): void {
        deriveFatigueTrack(
            this.fatigue,
            { toughnessBonus: this.characteristics.toughness.effectiveBonus, willpowerBonus: this.characteristics.willpower.effectiveBonus },
            fatigueModelForLine((this.constructor as { gameSystem?: string }).gameSystem),
        );
    }

    /**
     * Set the NPC's armour from what it wears (#611): equipped armour derives
     * AP through the PC computation and sets an authored stat block aside; with
     * nothing equipped an authored stat block stands, else the armour its
     * inventory lists is worn. See {@link deriveNpcArmour} for the precedence.
     * The stored value is the AP portion only — the damage path adds TB.
     * @protected
     */
    _prepareArmour(): void {
        const actor = this.parent as Parameters<typeof deriveNpcArmour>[0] | null | undefined;
        if (actor === null || actor === undefined) return;
        const derived = deriveNpcArmour(actor, this.armour.authored);
        if (derived === null) return;
        Object.assign(this.armour.locations, derived.locations);
        this.armour.mode = derived.mode;
        this.armour.total = derived.total;
    }

    /**
     * Switch armour mode between simple and locations.
     * @param {string} mode - The mode to switch to: "simple" or "locations"
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    switchArmourMode(mode: string): unknown {
        if (!['simple', 'locations'].includes(mode)) return this.parent;
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.update({ 'system.armour.mode': mode });
    }

    /**
     * Get armour value for a specific location.
     * @param {string} location - The location key (head, body, leftArm, etc.)
     * @returns {number} The armour value
     */
    getArmourForLocation(location: string): number {
        if (this.armour.mode === 'simple') {
            return this.armour.total;
        }
        return this.armour.locations[location] ?? 0;
    }

    /* -------------------------------------------- */
    /*  Favorite Skills & Talents                   */
    /* -------------------------------------------- */

    /**
     * Toggle favorite status for a skill.
     * @param {string} skillKey - The skill key to toggle
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.setFlag returns an untyped Foundry Promise
    toggleFavoriteSkill(skillKey: string): unknown {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        const flagValue = this.parent.getFlag('wh40k-rpg', 'favoriteSkills') as string[] | null | undefined;
        const favorites = [...(flagValue ?? [])];
        const index = favorites.indexOf(skillKey);
        if (index >= 0) favorites.splice(index, 1);
        else favorites.push(skillKey);
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.setFlag('wh40k-rpg', 'favoriteSkills', favorites);
    }

    /**
     * Toggle favorite status for a talent.
     * @param {string} itemId - The talent item ID to toggle
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.setFlag returns an untyped Foundry Promise
    toggleFavoriteTalent(itemId: string): unknown {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        const flagValue = this.parent.getFlag('wh40k-rpg', 'favoriteTalents') as string[] | null | undefined;
        const favorites = [...(flagValue ?? [])];
        const index = favorites.indexOf(itemId);
        if (index >= 0) favorites.splice(index, 1);
        else favorites.push(itemId);
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return this.parent.setFlag('wh40k-rpg', 'favoriteTalents', favorites);
    }

    /**
     * Get list of favorite skill keys.
     * @type {Array<string>}
     */
    get favoriteSkills(): string[] {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return (this.parent.getFlag('wh40k-rpg', 'favoriteSkills') as string[] | null | undefined) ?? [];
    }

    /**
     * Get list of favorite talent IDs.
     * @type {Array<string>}
     */
    get favoriteTalents(): string[] {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
        return (this.parent.getFlag('wh40k-rpg', 'favoriteTalents') as string[] | null | undefined) ?? [];
    }

    /* -------------------------------------------- */
    /*  Pinned Abilities                            */
    /* -------------------------------------------- */

    /**
     * Pin an ability (talent/trait) to show on overview.
     * @param {string} itemId - The item ID to pin
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    pinAbility(itemId: string): unknown {
        const pinned = foundry.utils.deepClone(this.pinnedAbilities);
        if (!pinned.includes(itemId)) {
            pinned.push(itemId);
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
            return this.parent.update({ 'system.pinnedAbilities': pinned });
        }
        return this.parent;
    }

    /**
     * Unpin an ability from overview.
     * @param {string} itemId - The item ID to unpin
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because this.parent.update returns an untyped Foundry Promise
    unpinAbility(itemId: string): unknown {
        const pinned = foundry.utils.deepClone(this.pinnedAbilities);
        const idx = pinned.indexOf(itemId);
        if (idx >= 0) {
            pinned.splice(idx, 1);
            // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access -- boundary: this.parent is any-typed Foundry document
            return this.parent.update({ 'system.pinnedAbilities': pinned });
        }
        return this.parent;
    }

    /**
     * Toggle pin state for an ability.
     * @param {string} itemId - The item ID to toggle
     * @returns {Promise<Actor>}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: return type is unknown because pinAbility/unpinAbility return untyped Foundry Promises
    togglePinAbility(itemId: string): unknown {
        const pinned = this.pinnedAbilities;
        if (pinned.includes(itemId)) {
            return this.unpinAbility(itemId);
        }
        return this.pinAbility(itemId);
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** @inheritDoc */
    override prepareBaseData(): void {
        super.prepareBaseData();
    }

    /** @inheritDoc */
    override prepareDerivedData(): void {
        super.prepareDerivedData();
        this._prepareCharacteristics();
        this._prepareFatigue();
        this._prepareArmour();
        this._prepareMovement();
        this._prepareInitiative();
        // A Custom Stat Override of Wounds replaces the authored maximum.
        const customWounds = this.#customOverride(this.customStats.wounds);
        if (customWounds !== null) this.wounds.max = customWounds;
        this._prepareAdvancement();

        // Auto-enable horde mode if NPC type is horde or swarm
        if (this.isHorde && !this.horde.enabled) {
            this.horde.enabled = true;
        }
    }

    /**
     * Reduce this NPC's stat block to the advancement ledger an equivalent PC build
     * would have (#503): derive the aptitude set the block implies (when none is
     * authored) and set `experience.total` to the exact XP those advances cost.
     *
     * Gated on the `npcAdvancement` world setting and on the line being
     * aptitude-based — RT/DH1 are career systems with no aptitude cost model, so
     * they are skipped rather than priced against a table that does not apply.
     * @protected
     */
    _prepareAdvancement(): void {
        if (!WH40KSettings.isNpcAdvancementEnabled()) return;

        const gameSystem = (this.constructor as { gameSystem?: string }).gameSystem;
        const systemConfig = gameSystem !== undefined ? SystemConfigRegistry.getOrNull(gameSystem) : null;
        if (!isAptitudeCostSource(systemConfig)) return;

        const build = this._buildAdvancementLedger(systemConfig);

        // Authored aptitudes win; an unauthored NPC derives its set from its own block.
        if (this.aptitudes.length === 0) this.aptitudes = deriveAptitudes(build);

        const tables: AdvancementCostTables = {
            skill: systemConfig.getSkillCostTable(),
            characteristic: systemConfig.getCharacteristicCostTable(),
            talent: systemConfig.getTalentCostTable(),
        };
        const xp = deriveNpcXp(tables, this.aptitudes, build);

        // `used` is DERIVED — it is the cost of the advances the NPC actually has, so
        // it can never drift from the stat block (same contract as CharacterData's
        // _computeExperienceSpent). `total` is persisted and GM-editable: granting an
        // NPC more XP means raising it.
        this.experience.used = xp.total;
        this.experience.spentSkills = xp.skills;
        this.experience.spentTalents = xp.talents;
        this.experience.spentCharacteristics = xp.characteristics;
        this.experience.spentPsychicPowers = xp.psychic;

        // At spawn an NPC has earned exactly the XP its stat block represents and
        // spent all of it — so an unseeded `total` (0) adopts the build cost, leaving
        // 0 available rather than gifting a second build's worth of XP.
        if (this.experience.total === 0) this.experience.total = xp.total;

        this.experience.available = this.experience.total - this.experience.used;
    }

    /**
     * Collect every advancement this NPC owns into the shape the pricing functions
     * consume: trained skills (base rows plus each specialization), owned talents,
     * advanced characteristics, and the psychic side.
     * @protected
     */
    _buildAdvancementLedger(config: AptitudeCostSource): NpcBuild {
        const skills: NpcSkillAdvance[] = [];
        for (const [key, skill] of Object.entries(this.trainedSkills)) {
            if (skill === undefined) continue;
            const aptitudes = config.getSkillAptitudes(key);
            const rank = NPCData.skillRankOf(skill);
            if (rank > 0) skills.push({ key, aptitudes, steps: rank });
            for (const entry of skill.entries ?? []) {
                const entryRank = NPCData.skillRankOf(entry);
                if (entryRank > 0) skills.push({ key, aptitudes, steps: entryRank });
            }
        }

        const characteristics: NpcCharacteristicAdvance[] = [];
        for (const [key, char] of Object.entries(this.characteristics)) {
            // A stat block stored unsplit (legacy `base` = the printed value, advance 0)
            // still has to be priced, so fall back to splitting the printed total here.
            const advance = char.advance > 0 ? char.advance : splitCharacteristic(char.total).advance;
            if (advance > 0) characteristics.push({ key, aptitudes: config.getCharacteristicAptitudes(key), steps: advance });
        }

        const talents: NpcTalentAdvance[] = [];
        const powers: NpcPsychicPower[] = [];
        // Same narrow-collection idiom as the origin-path read above: Foundry types the
        // owned-item collection loosely, so name the surface this ledger actually reads
        // once rather than casting `.system` per branch.
        const items = (this.parent as { items?: Iterable<AdvancementItemLike> } | null)?.items ?? [];
        for (const item of items) {
            if (item.type === 'talent') {
                talents.push({ aptitudes: item.system?.aptitudes ?? [], tier: item.system?.tier ?? 1 });
            } else if (item.type === 'psychicPower') {
                powers.push({ cost: item.system?.cost ?? null, prCost: item.system?.prCost ?? 1 });
            }
        }

        return { skills, talents, characteristics, psychic: { psyRating: this.psy.rating, powers } };
    }

    /**
     * Prepare characteristic totals and bonuses.
     * @protected
     */
    _prepareCharacteristics(): void {
        for (const [key, char] of Object.entries(this.characteristics)) {
            // total = base + modifier + (advance × 5 − damage); bonus = unnatural-adjusted
            // tens digit. The advance term (#503) lets a printed stat block be stored split
            // as `base + advance × 5`; it is 0 on an unsplit legacy NPC, so totals are
            // unchanged there. Folding it here — not behind the npcAdvancement setting —
            // keeps a split-authored NPC's printed totals correct with the setting off.
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- parser mismatch: tsconfig.test.json (noUncheckedIndexedAccess off) reports these guards as unnecessary; tsc under tsconfig.json requires them for a characteristic read off the schema map
            const extra = (char.advance ?? 0) * CHARACTERISTIC_STEP - (char.damage ?? 0);
            // A Custom Stat Override replaces the total outright, and its bonus follows it,
            // so movement, initiative and every roll read the override.
            const custom = this.#customOverride(this.customStats.characteristics[key]);
            const { total, bonus } =
                custom === null
                    ? computeCharacteristicTotals(char.base, char.modifier, char.unnatural, extra)
                    : computeCharacteristicTotals(custom, 0, char.unnatural, 0);
            char.total = total;
            char.bonus = bonus;
            // Base-vs-effective split (#415): NPCs have no bonus-only channel, so
            // effectiveValue === total and effectiveBonus === bonus.
            applyEffectiveCharacteristicFields(char);
        }
    }

    /**
     * Prepare movement values based on agility bonus and size.
     * @protected
     */
    _prepareMovement(): void {
        // The scene's gravity (#604): AB shift for movement, zero gravity halves.
        const { env, line } = actorEnvironmentContext(this.parent as Parameters<typeof actorEnvironmentContext>[0]);
        // A printed statblock movement line (migrated from the legacy `move` string)
        // is respected and takes the same gravity change as a derived one. Like an
        // Active Effect's change, it lands on the prepared data only (every prepare
        // starts from the stored source after a reset), so the printed line itself
        // is never overwritten.
        // A Custom Stat Override of the Half Move stands in for a printed line: Full, Charge
        // and Run follow it at 2×, 3× and 6×, and the scene's gravity still applies.
        const customHalf = this.#customOverride(this.customStats.movement);
        const printed =
            customHalf !== null
                ? { half: customHalf, full: customHalf * 2, charge: customHalf * 3, run: customHalf * 6 }
                : this.movementManual
                ? this.movement
                : null;
        const { half, full, charge, run } = environmentNpcMovementRates(
            { agilityBonus: this.characteristics.agility.effectiveBonus, size: this.size, printed },
            env,
            line,
        );
        this.movement.half = half;
        this.movement.full = full;
        this.movement.charge = charge;
        this.movement.run = run;
        // Carrying capacity from the Strength Bonus, the rule PCs use (#699).
        this.lifting = liftingCapacity(this.characteristics.strength.effectiveBonus);
    }

    /**
     * Prepare initiative bonus.
     * @protected
     */
    _prepareInitiative(): void {
        const initChar = this.characteristics[this.initiative.characteristic];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: dynamic key access on characteristics may return undefined at runtime
        const bonus = initChar?.effectiveBonus ?? 0;
        // Low/high gravity shifts an Agility-based Initiative where the line says so (#604).
        const { env, line } = actorEnvironmentContext(this.parent as Parameters<typeof actorEnvironmentContext>[0]);
        this.initiative.bonus = this.initiative.characteristic === 'agility' ? environmentAgilityBonus(bonus, env, line, 'initiative') : bonus;
        const custom = this.#customOverride(this.customStats.combat.initiative);
        if (custom !== null) this.initiative.bonus = custom;
    }

    /**
     * A Custom Stat Override's value when the overrides are on and the field is set,
     * else null: an emptied sheet input, or the whole block switched off, is no override.
     */
    #customOverride(value: number | null | undefined): number | null {
        if (!this.customStats.enabled || value == null) return null;
        return value;
    }

    /* -------------------------------------------- */
    /*  Roll Data                                   */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line no-restricted-syntax -- boundary: getRollData must return Record<string,unknown> to match the base class signature
    override getRollData(): Record<string, unknown> {
        const data = super.getRollData();

        // Add characteristic values and bonuses for formulas
        applyCharacteristicRollData(data, this.characteristics);

        // Add common roll data
        data['threatLevel'] = this.threatLevel;
        data['size'] = this.size;

        // Add horde data if enabled
        if (this.horde.enabled) {
            data['magnitude'] = this.horde.magnitude.current;
            data['magnitudeMax'] = this.horde.magnitude.max;
            data['magnitudePercent'] = this.magnitudePercent;
            data['hordeDamageMultiplier'] = this.hordeDamageMultiplier;
        }

        return data;
    }

    /* -------------------------------------------- */
    /*  Data Migration                              */
    /* -------------------------------------------- */

    /**
     * Convert a value to an integer, handling strings and edge cases.
     * @param {*} value - The value to convert
     * @param {number} fallback - Fallback value if conversion fails
     * @returns {number}
     * @private
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: value is untyped pre-validation migration source; unknown is the coercion entry point
    static _toInt(value: unknown, fallback = 0): number {
        return toInt(value as Json, fallback);
    }

    /** @inheritDoc */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _migrateData receives untyped Foundry source data before schema validation
    static override _migrateData(source: Record<string, unknown>, options?: DataModelV14.CleaningOptions): void {
        super._migrateData(source, options);
        // An edit to one field of a skill row carries no name, and a Disposition edit no
        // scale; only a whole stored record without them is an old one to repair.
        const whole = options?.partial !== true;
        // Both were plain text, which turned a pack NPC's structured ones into "[object Object]".
        migrateDescriptionAndSource(source);
        NPCData.#migrateTypeRole(source);
        NPCData.#migrateSize(source);
        NPCData.#migrateWounds(source);
        NPCData.#migrateThreatLevel(source);
        NPCData.#migrateArmourPoints(source);
        NPCData.#migrateArmour(source);
        NPCData.#migrateMove(source);
        NPCData.#migrateCharacteristics(source);
        NPCData.#migrateWeapons(source);
        if (whole) NPCData.#migrateSkills(source);
        // Before #73 every line stored Disposition on −3..+3; a DH2 record is moved to 0–100.
        if (whole) migrateDispositionSource(source['disposition'], NPCData.dispositionModelFor((this as { gameSystem?: string }).gameSystem));
    }

    /**
     * Migrate the legacy flat `armourPoints` string into structured `armour.locations`.
     * Delegates to the pure, happy-dom-importable helper (see npc-import-migration.ts).
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateArmourPoints(source: Record<string, unknown>): void {
        migrateArmourPoints(source as JsonObject);
    }

    /**
     * Migrate an Imperium Maledictum flat scalar `armour` value into the structured
     * `{ mode: 'simple', total }` shape. Delegates to the pure, happy-dom-importable
     * helper (see npc-import-migration.ts).
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateArmour(source: Record<string, unknown>): void {
        migrateArmour(source as JsonObject);
    }

    /**
     * Migrate the legacy flat `move` string into structured `movement` (+ movementManual).
     * Delegates to the pure, happy-dom-importable helper (see npc-import-migration.ts).
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateMove(source: Record<string, unknown>): void {
        migrateMove(source as JsonObject);
    }

    /**
     * Split the legacy overloaded `type` into `tier` + `nature` and drop `role` (#257).
     * Runs on load and on create/import, so dialogs/templates/importers that still
     * write a single `type` keep working — the value is routed onto the right axis.
     * @param {object} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateTypeRole(source: Record<string, unknown>): void {
        if (typeof source['type'] === 'string' && source['tier'] === undefined && source['nature'] === undefined) {
            const { tier, nature } = splitNpcType(source['type']);
            source['tier'] = tier;
            source['nature'] = nature;
        }
        delete source['type'];
        delete source['role'];
    }

    /**
     * Migrate size to integer.
     * @param {object} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateSize(source: Record<string, unknown>): void {
        if (source['size'] !== undefined) {
            source['size'] = clampSize(this._toInt(source['size'], 4));
        }
    }

    /**
     * Migrate wounds values to integers.
     * @param {object} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateWounds(source: Record<string, unknown>): void {
        if (typeof source['wounds'] === 'object' && source['wounds'] !== null) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: source['wounds'] is untyped legacy migration data
            const wounds = source['wounds'] as Record<string, unknown>;
            coerceIntFields(wounds, ['max', 'value', 'critical'], { max: 10, value: 10, critical: 0 });
        }
    }

    /**
     * Migrate threat level to integer.
     * @param {object} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateThreatLevel(source: Record<string, unknown>): void {
        coerceIntFields(source, ['threatLevel'], { threatLevel: 5 });
    }

    /**
     * Migrate legacy characteristics into the structured per-characteristic shape.
     * Legacy bestiary/NPC source data stores characteristics under abbreviated
     * keys (`ws`, `bs`, `s`, …) and/or as flat scalars (`"45"`); neither matches
     * the full-name `{ base, total, bonus, advancement }` schema, so every
     * characteristic silently falls back to the 30 default. This remaps the keys
     * and wraps the scalars. Idempotent — already-structured, full-name data is
     * left untouched.
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateCharacteristics(source: Record<string, unknown>): void {
        migrateCharacteristics(source as JsonObject);
    }

    /**
     * Migrate a legacy NPC `weapons[]` array of stat blocks into the
     * `{ mode: 'simple', simple: [...] }` shape the schema expects. A bare array
     * sits at the wrong path and renders no weapons; this maps each legacy block
     * to the simple-weapon fields (coercing `pen`/`clip` to ints, folding
     * `qualities` into `special`, inferring melee vs ranged class from range).
     * No-op once the field is already in object form.
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateWeapons(source: Record<string, unknown>): void {
        migrateWeapons(source as JsonObject);
    }

    /**
     * Parse the legacy raw `skills` stat-block string into the structured
     * `trainedSkills` map so imported NPCs surface their known skills (#256).
     * @param {object} source - The source system data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: migration helpers receive untyped Foundry source data
    static #migrateSkills(source: Record<string, unknown>): void {
        migrateSkills(source as JsonObject);
    }
}

/**
 * Engine-mixin schema declarations spliced onto {@link NPCData} via
 * TypeScript interface merging. Each `*Declarations` interface mirrors
 * the schema-field bundle of the matching mixin in
 * `./mixins/*-template.ts` — keeping the runtime schema (spread into
 * `defineSchema()`) and the compile-time type (declared on the class)
 * in lock-step without per-field repetition.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging -- declaration-merging target: all members come from the extends list; intentional merge with the class above
export default interface NPCData extends OwVehicleMovementDeclarations {}
