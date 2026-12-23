import type { WH40KItem } from '../../documents/item.ts';
import { adjustPactDisposition, type PactRecord } from '../../rules/dark-pact.ts';
import { divinationMaxim } from '../../rules/divination.ts';
import { eliteCharge, grantedEliteSources, isEliteStep, originSource } from '../../rules/elite-advances.ts';
import { parseImperialDate } from '../../rules/imperial-date.ts';
import { originStepLabel } from '../../rules/origin-steps.ts';
import { psyRatingTotalCost, psychicPowerCharge } from '../../rules/xp-costs.ts';
import { WH40KSettings } from '../../wh40k-rpg-settings.ts';
import { type AptitudeDerivation, type AptitudeGrantSource, collectGrantedAptitudes, deriveAptitudes, extractLegacyElectives } from '../item/origin-path.ts';
import { type BiographyData, biographyField } from '../shared/biography-field.ts';
import { parseCharacteristicBonusTerm } from '../shared/characteristic-formula.ts';
import { experienceBalance } from '../shared/experience-math.ts';
import { bcDaemonPrinceSchemaFields, type BcDaemonPrinceDeclarations } from './mixins/bc-daemon-prince-template.ts';
import { bcPsychicSchemaFields, type BcPsychicDeclarations } from './mixins/bc-psychic-template.ts';
import { bcRitualSchemaFields, type BcRitualDeclarations } from './mixins/bc-ritual-template.ts';
import { bcSupplementsSchemaFields, type BcSupplementsDeclarations } from './mixins/bc-supplements-template.ts';
import { dwAmmoSchemaFields, type DwAmmoDeclarations } from './mixins/dw-ammo-template.ts';
import { dwAstartesSchemaFields, type DwAstartesDeclarations } from './mixins/dw-astartes-template.ts';
import { dwCohesionSchemaFields, type DwCohesionDeclarations } from './mixins/dw-cohesion-template.ts';
import { dwMissionSchemaFields, type DwMissionDeclarations } from './mixins/dw-mission-template.ts';
import { dwModeSchemaFields, type DwModeDeclarations } from './mixins/dw-mode-template.ts';
import { dwOathSchemaFields, type DwOathDeclarations } from './mixins/dw-oath-template.ts';
import { dwRenownSchemaFields, type DwRenownDeclarations } from './mixins/dw-renown-template.ts';
import { dwRequisitionSchemaFields, type DwRequisitionDeclarations } from './mixins/dw-requisition-template.ts';
import { owBattlefieldSchemaFields, type OwBattlefieldDeclarations } from './mixins/ow-battlefield-template.ts';
import { owComradeHealingSchemaFields, type OwComradeHealingDeclarations } from './mixins/ow-comrade-healing-template.ts';
import { owComradeSchemaFields, type OwComradeDeclarations } from './mixins/ow-comrade-template.ts';
import { owDrawbackSchemaFields, type OwDrawbackDeclarations } from './mixins/ow-drawback-template.ts';
import { owLogisticsSchemaFields, type OwLogisticsDeclarations } from './mixins/ow-logistics-template.ts';
import { owMissionGearSchemaFields, type OwMissionGearDeclarations } from './mixins/ow-mission-gear-template.ts';
import { owMountSchemaFields, type OwMountDeclarations } from './mixins/ow-mount-template.ts';
import { owOrdersSchemaFields, type OwOrdersDeclarations } from './mixins/ow-orders-template.ts';
import { owRegimentSchemaFields, type OwRegimentDeclarations } from './mixins/ow-regiment-template.ts';
import { owVehicleMovementSchemaFields, type OwVehicleMovementDeclarations } from './mixins/ow-vehicle-movement-template.ts';
import { ORIGIN_STEP_KEYS, mapOriginStepNames, preserveFreeTextStepNames } from './origin-step-names.ts';
import CreatureTemplate from './templates/creature.ts';

/** Minimal shape of an actor parent that character data methods depend on. */
interface ActorParent {
    items: {
        filter: (fn: (item: WH40KItem) => boolean) => WH40KItem[];
        get: (id: string) => WH40KItem | undefined;
        [Symbol.iterator]: () => Iterator<WH40KItem>;
    };
}

/** Shape of origin-path grants data object (the slice `_computeWoundsMax` reads). */
interface OriginPathGrants {
    woundsFormula?: string;
}

/** Shape of a stored roll result. */
interface RollResult {
    rolled?: number;
    breakdown?: string;
}

/**
 * List of characteristic keys used for character generation.
 * @type {string[]}
 */
const GENERATION_CHARACTERISTICS = [
    'weaponSkill',
    'ballisticSkill',
    'strength',
    'toughness',
    'agility',
    'intelligence',
    'perception',
    'willpower',
    'fellowship',
];

/**
 * Data model for Character (Acolyte) actors.
 * Extends CreatureTemplate with character-specific fields like bio, experience, origin path.
 * @extends {CreatureTemplate}
 */
/**
 * Shape of a single acquisition entry in rogueTrader.acquisitions.
 *
 * `uuid` is what turns a row from a hand-typed note into a record of a real
 * acquisition (#496): when set, the row was written by an actual acquisition
 * test and points at the item that changed hands, so the name and availability
 * are read from that item rather than retyped. Blank on legacy and hand-entered
 * rows, which keep working — this adds the link the list was standing in for
 * rather than deleting authored data out from under live worlds.
 */
interface AcquisitionEntry {
    name: string;
    availability: string;
    modifier: number;
    notes: string;
    acquired: boolean;
    uuid: string;
}

/** Shape of a background ability entry. */
interface BackgroundAbility {
    source: string;
    name: string;
    benefit: string;
}

/**
 * One itemised advancement purchase on the derived XP display list.
 *
 * `category` is a stable key (`characteristic` | `skill` | `talent` |
 * `psychicPower` | `psyRating` | `elite`) the template localises; `name` is the entity's
 * display name; `cost` is the same value summed into the spent totals, so the
 * list always reconciles with `calculatedTotal`.
 */
interface XpPurchase {
    name: string;
    cost: number;
    category: string;
}

/** Shape of a character generation assignments object. */
type CharacterGenerationAssignments = Record<string, number | null>;

/** Shape of custom base values for non-human races. */
type CharacterGenerationCustomBases = Record<string, number | boolean>;

// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- intentional: declaration-merge with the trailing interface to apply all mixin Declarations to the class type without per-field `declare` repetition
export default class CharacterData extends CreatureTemplate {
    // Typed property declarations matching defineSchema()
    declare rank: number;
    declare rankOverride: number | null;
    declare careerBranches: string[];
    declare alternativeCareers: Array<{ identifier: string; rank: number }>;
    declare mutations: string;
    declare gameSystem: 'rt' | 'dh1' | 'dh2' | 'bc' | 'ow' | 'dw' | 'im';
    declare bio: BiographyData;
    declare originPath: {
        homeWorld: string;
        birthright: string;
        lureOfTheVoid: string;
        trialsAndTravails: string;
        motivation: string;
        career: string;
        background: string;
        role: string;
        elite: string;
        divination: string;
        race: string;
        archetype: string;
        pride: string;
        disgrace: string;
        regiment: string;
        speciality: string;
        chapter: string;
        // Parallel UUID slots — the per-step compendium-source reference for
        // each origin selection. When populated, downstream code (advancement
        // registry, sheet lookups) should prefer this over the display-name
        // string so renaming a compendium item doesn't sever the reference.
        // The display name is computed at render time via
        // `uuidNameCache.getName(uuid)` once Phase D's cutover reaches the
        // origin sheet.
        homeWorldUuid: string;
        birthrightUuid: string;
        lureOfTheVoidUuid: string;
        trialsAndTravailsUuid: string;
        motivationUuid: string;
        careerUuid: string;
        backgroundUuid: string;
        roleUuid: string;
        eliteUuid: string;
        divinationUuid: string;
        raceUuid: string;
        archetypeUuid: string;
        prideUuid: string;
        disgraceUuid: string;
        regimentUuid: string;
        specialityUuid: string;
        chapterUuid: string;
    };
    declare experience: {
        /**
         * XP spent. DERIVED — `_computeExperienceSpent` is its only writer (#509).
         * Do not write it from anywhere else: the derive runs on every prepare and
         * discards whatever you wrote, so the write is a silent no-op.
         */
        used: number;
        total: number;
        /** Derived, floored at 0. A deficit appears in {@link overspent}, not here. */
        available: number;
        /** Derived: XP spent beyond `total`, or 0. Non-zero means the ledger is in deficit. */
        overspent: number;
        /** Set during _computeExperienceSpent */
        spentCharacteristics?: number;
        spentSkills?: number;
        spentTalents?: number;
        spentPsychicPowers?: number;
        spentInfamy?: number;
        /** XP spent on Elite Advances (each owned elite's `xpCost`, 0 where an origin grants it). */
        spentElites?: number;
        calculatedTotal?: number;
        /**
         * Itemised advancement purchases — a derived display list (NOT persisted)
         * built by _computeExperienceSpent so the sheet can show where spent XP
         * went. Each entry's `cost` is the same value summed into the totals above,
         * so the list always reconciles with `calculatedTotal`. `category` is a
         * stable key (`characteristic` | `skill` | `talent` | `psychicPower` |
         * `psyRating` | `elite`) the template localises; `name` is the entity's display name.
         */
        purchases?: XpPurchase[];
    };
    declare rogueTrader: {
        profitFactor: {
            current: number;
            starting: number;
            modifier: number;
            misfortunes: string;
        };
        endeavour: {
            name: string;
            achievementCurrent: number;
            achievementRequired: number;
            reward: number;
            notes: string;
        };
        acquisitions: AcquisitionEntry[];
        /**
         * Colony state owned by the Rogue Trader Dynasty
         * (#195). The engine in `src/module/rules/rt-colony.ts` operates
         * on the five characteristics; type/name/lastTick are persisted
         * for sheet display and chat-card re-emission. RT-gated — the
         * Dynasty tab where this surfaces is only visible to RT actors.
         */
        colony: {
            name: string;
            type: 'research-mission' | 'mining-industry' | 'ecclesiastical' | 'agricultural' | '';
            characteristics: {
                size: number;
                complacency: number;
                order: number;
                productivity: number;
                piety: number;
            };
            lastTick: {
                date: string;
                modifier: number;
                outcome: '' | 'decrease' | 'noChange' | 'increase';
            };
        };
    };
    declare influence: number;
    declare requisition: number;
    declare throneGelt: number;
    /**
     * Subtlety pool ("Influence And Subtlety"). DH2-only
     * concept tracking how covert the warband is. Adjusted by mission
     * events; tested against on certain triggers. Max defaults to 100;
     * starting value is set by the GM at campaign start.
     */
    declare subtlety: { value: number; max: number };
    declare insanity: number;
    declare corruption: number;
    /**
     * Malignancy Tests queued by Corruption gains and not yet rolled (one per
     * 10 CP crossed, on lines with a Corruption Track). Queued by
     * `WH40KAcolyte._preUpdate`; consumed by `rollMalignancyTest`.
     */
    declare malignancyTestsPending: number;
    /**
     * Aptitude set used for XP-cost matching. DERIVED at prep time from the
     * origin path (home world / background / role / elite / divination grants +
     * resolved choices) unioned with the validated {@link electiveAptitudes}.
     * The schema slot persists, but `_computeOriginPathEffects` overwrites it on
     * every prepare — editing or clearing the stored array has no lasting effect
     * (#381). The universal General aptitude is injected by consumers
     * (`AptitudeBasedSystemConfig`), not stored here.
     */
    declare aptitudes: string[];
    /**
     * The ONLY persisted aptitude state: the player's elective double-up picks
     * (DH2 rules). When the origin path would grant the same aptitude twice,
     * the player instead picks a Characteristic aptitude they do not already
     * have; that genuine choice cannot be derived, so it lives here. Validated
     * by {@link aptitudeValidation}: exactly one Characteristic elective per
     * double-up, none already granted.
     */
    declare electiveAptitudes: string[];
    /**
     * Derived aptitude validation summary (#381/#205/#216). Populated by
     * `_computeOriginPathEffects`; NOT persisted. The builder/sheet read this to
     * surface a single-source-of-truth double-up warning instead of ad-hoc UI
     * logic.
     */
    declare aptitudeValidation: AptitudeDerivation;
    declare chaosAlignment: 'unaligned' | 'khorne' | 'nurgle' | 'slaanesh' | 'tzeentch';
    /**
     * Per-advance log used by BC's Alignment derivation (see
     * `src/module/rules/bc-alignment-derivation.ts`). Each entry records
     * the advance's category, key (charKey/skillKey/talent UUID/etc.),
     * paid xp cost, the alignment of the advance, and whether it came
     * from the Archetype (excluded from the tally per the BC rules). Empty for
     * non-BC actors.
     */
    declare chaosAdvancements: Array<{
        category: 'characteristic' | 'skill' | 'talent' | 'psychic-power' | 'infamy';
        key: string;
        xpCost: number;
        alignment: 'unaligned' | 'khorne' | 'nurgle' | 'slaanesh' | 'tzeentch';
        fromArchetype: boolean;
    }>;
    /**
     * Last Corruption-Point threshold at which BC Alignment was
     * re-evaluated (BC rules). Used to gate the 10-CP
     * re-check so we only flip Alignment once per threshold crossed.
     * Always a non-negative multiple of 10 (or 0 if never checked).
     */
    declare alignmentCheckpoint: number;
    declare infamy: number;
    /**
     * Dark Pacts struck with Daemons (a DH2 supplement). `pactUuid`
     * resolves to the compendium `darkPact` item; `boons` / `banes` name the
     * entries this bargain carries; `disposition` is the Daemon's Disposition
     * (0–100); `discovered` and `paymentCurrent` are the GM's bookkeeping.
     */
    declare pacts: PactRecord[];
    declare backgroundEffects: {
        abilities: BackgroundAbility[];
        // eslint-disable-next-line no-restricted-syntax -- boundary: originPath is a dynamic map keyed by step names (homeWorld, career, etc.) storing WH40KItem references; no fixed schema
        originPath: Record<string, unknown>;
    };
    declare characterGeneration: {
        rolls: number[];
        assignments: CharacterGenerationAssignments;
        customBases: CharacterGenerationCustomBases;
        /** Whether each characteristic's base already includes its origins' modifiers (#793). */
        originModifiersInBase: boolean;
        /** Whether the sheet already carries everything its origins grant; its origins are provenance only (#793). */
        originGrantsApplied: boolean;
    };

    /** Computed during _updateWoundsFateModifiers */
    declare totalWoundsModifier: number;
    declare totalFateModifier: number;

    /* -------------------------------------------- */
    /*  Model Configuration                         */
    /* -------------------------------------------- */

    /** @inheritDoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            // ===== ENGINE MIXIN SCHEMA SLOTS =====
            // Each `*SchemaFields()` returns the persisted slot(s) for one
            // engine. The matching `*Declarations` interface is merged
            // into CharacterData below the class so the compiler narrows
            // `system.<slot>` without per-field repetition.
            ...bcPsychicSchemaFields(),
            ...dwAstartesSchemaFields(),
            ...dwCohesionSchemaFields(),
            ...dwModeSchemaFields(),
            ...dwRenownSchemaFields(),
            ...dwRequisitionSchemaFields(),
            ...owComradeSchemaFields(),
            ...owLogisticsSchemaFields(),
            ...owOrdersSchemaFields(),
            ...owRegimentSchemaFields(),

            // Batch-2 engine slots (BC #179-#182, DW #168-#172, OW #155).
            ...bcDaemonPrinceSchemaFields(),
            ...bcRitualSchemaFields(),
            ...bcSupplementsSchemaFields(),
            ...dwAmmoSchemaFields(),
            ...dwMissionSchemaFields(),
            ...dwOathSchemaFields(),
            ...owMissionGearSchemaFields(),

            // Batch-3 engine slots (OW #156, #157).
            ...owVehicleMovementSchemaFields(),
            ...owComradeHealingSchemaFields(),
            // Batch-4 engine slots (OW #159, #160, #161).
            ...owMountSchemaFields(),
            ...owDrawbackSchemaFields(),
            ...owBattlefieldSchemaFields(),

            rank: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),
            // The GM's career rank, overriding the one a career line derives from experience
            // (operator ruling 2026-11-16); null (the default) leaves the line's own.
            rankOverride: new fields.NumberField({ required: false, nullable: true, initial: null, min: 1, integer: true }),
            // The career paths the character took where its career branches (a DH1 Guardsman's
            // "scout" at rank 6), by the career table's branch ids; chosen in Advancement.
            careerBranches: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: true, initial: [] }),
            // The alternative careers the character took (DH1 Templar Calix and the like), by
            // the alternative's identifier, with the rank it took each at: from that rank on,
            // the alternative's advances replace its career's.
            alternativeCareers: new fields.ArrayField(
                new fields.SchemaField({
                    identifier: new fields.StringField({ required: true, blank: false }),
                    rank: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),
                }),
                { required: true, initial: [] },
            ),
            mutations: new fields.StringField({ required: false, blank: true }),

            // ===== GAME SYSTEM =====
            gameSystem: new fields.StringField({
                required: true,
                initial: 'rt',
                choices: ['rt', 'dh1', 'dh2', 'bc', 'ow', 'dw', 'im'],
            }),

            // ===== CHARACTER BIOGRAPHY =====
            // Age is derived from birthdate + campaign clock in prepareDerivedData.
            bio: biographyField(),

            // ===== ORIGIN PATH =====
            originPath: new fields.SchemaField({
                // Step identities (homeWorld, birthright, lureOfTheVoid,
                // trialsAndTravails, motivation, career, background, role, elite,
                // race, archetype, pride, disgrace, regiment, speciality, chapter)
                // are NOT stored — they are derived at data-prep time from the
                // owned `originPath` items (the single source of truth) by
                // `_computeOriginPathEffects` → `mapOriginStepNames`, so a stored
                // label can no longer diverge from the item it names. Consumers
                // keep reading `system.originPath.<step>` (now derived-only).
                // `divination` is the sole stored step: free text (the Emperor's
                // Tarot quote) with no backing origin item (see
                // FREE_TEXT_ORIGIN_STEPS). The `…Uuid` slots below remain as the
                // structured per-step compendium references.
                divination: new fields.StringField({ required: false, blank: true }),
                // Parallel UUID slots (Phase F). Populated when an origin
                // step is applied from a compendium item; blank for legacy
                // PCs until the runtime backfill at world `ready` resolves
                // names against the uuid-name cache. Display names continue
                // to come from the matched fields above for backwards
                // compatibility; downstream lookups should prefer these.
                homeWorldUuid: new fields.StringField({ required: false, blank: true }),
                birthrightUuid: new fields.StringField({ required: false, blank: true }),
                lureOfTheVoidUuid: new fields.StringField({ required: false, blank: true }),
                trialsAndTravailsUuid: new fields.StringField({ required: false, blank: true }),
                motivationUuid: new fields.StringField({ required: false, blank: true }),
                careerUuid: new fields.StringField({ required: false, blank: true }),
                backgroundUuid: new fields.StringField({ required: false, blank: true }),
                roleUuid: new fields.StringField({ required: false, blank: true }),
                eliteUuid: new fields.StringField({ required: false, blank: true }),
                divinationUuid: new fields.StringField({ required: false, blank: true }),
                raceUuid: new fields.StringField({ required: false, blank: true }),
                archetypeUuid: new fields.StringField({ required: false, blank: true }),
                prideUuid: new fields.StringField({ required: false, blank: true }),
                disgraceUuid: new fields.StringField({ required: false, blank: true }),
                regimentUuid: new fields.StringField({ required: false, blank: true }),
                specialityUuid: new fields.StringField({ required: false, blank: true }),
                chapterUuid: new fields.StringField({ required: false, blank: true }),
            }),

            // ===== EXPERIENCE =====
            // Defaults are 0/0: actual starting XP is applied by the origin path
            // builder's _resetExperienceAndAdvancements using the system's
            // startingXP config (1000 for DH2e, etc.).
            experience: new fields.SchemaField({
                used: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                total: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                available: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }), // Derived; floored (#509)
                // Derived: XP spent BEYOND the total earned, or 0. `available` is
                // floored at 0, so a deficit lives here where the sheet can render
                // it as a fault rather than as a negative number (#509).
                overspent: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            }),

            // ===== ROGUE TRADER / WH40K FIELDS =====
            rogueTrader: new fields.SchemaField({
                profitFactor: new fields.SchemaField({
                    current: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    starting: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    modifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
                    misfortunes: new fields.StringField({ required: false, blank: true }),
                }),
                endeavour: new fields.SchemaField({
                    name: new fields.StringField({ required: false, blank: true }),
                    achievementCurrent: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    achievementRequired: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    reward: new fields.NumberField({ required: true, initial: 0, integer: true }),
                    notes: new fields.StringField({ required: false, blank: true }),
                }),
                acquisitions: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: false, blank: true }),
                        availability: new fields.StringField({ required: false, blank: true }),
                        modifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        notes: new fields.StringField({ required: false, blank: true }),
                        acquired: new fields.BooleanField({ required: true, initial: false }),
                        // Set when the row records a REAL acquisition (#496) —
                        // the item that changed hands. Blank on hand-entered rows.
                        uuid: new fields.StringField({ required: false, blank: true }),
                    }),
                    { required: true, initial: [] },
                ),
                // Colony (Rogue Trader, #195). Founding defaults match
                // COLONY_CHARACTERISTICS[*].default in `src/module/rules/rt-colony.ts`.
                // The Type field is blank until the Dynasty founds a Colony —
                // when set, it picks one of the four canonical Colony Type
                // seeds (research-mission / mining-industry / ecclesiastical /
                // agricultural).
                colony: new fields.SchemaField({
                    name: new fields.StringField({ required: false, blank: true }),
                    type: new fields.StringField({
                        required: true,
                        blank: true,
                        initial: '',
                        choices: ['', 'research-mission', 'mining-industry', 'ecclesiastical', 'agricultural'],
                    }),
                    characteristics: new fields.SchemaField({
                        size: new fields.NumberField({ required: true, initial: 1, min: 0, max: 10, integer: true }),
                        complacency: new fields.NumberField({ required: true, initial: 1, min: 0, max: 99, integer: true }),
                        order: new fields.NumberField({ required: true, initial: 1, min: 0, max: 99, integer: true }),
                        productivity: new fields.NumberField({ required: true, initial: 1, min: 0, max: 99, integer: true }),
                        piety: new fields.NumberField({ required: true, initial: 1, min: 0, max: 99, integer: true }),
                    }),
                    lastTick: new fields.SchemaField({
                        date: new fields.StringField({ required: false, blank: true }),
                        modifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        outcome: new fields.StringField({
                            required: true,
                            blank: true,
                            initial: '',
                            choices: ['', 'decrease', 'noChange', 'increase'],
                        }),
                    }),
                }),
            }),

            // ===== DH2e RESOURCES =====
            // Influence is a 0-100 characteristic per DH2 RAW. In Homebrew
            // mode it presents as an economy resource, but the cap still applies — Influence
            // never exceeds a percentile characteristic ceiling.
            influence: new fields.NumberField({ required: true, initial: 0, min: 0, max: 100, integer: true }),

            // Subtlety pool — DH2-only per "Influence And Subtlety".
            // RAW: 0–100. Adjusted by mission events; consulted by Subtlety
            // tests. Per-system gate: the character sheet hides this field
            // on non-DH2 systems.
            subtlety: new fields.SchemaField({
                value: new fields.NumberField({ required: true, initial: 60, min: 0, max: 100, integer: true }),
                max: new fields.NumberField({ required: true, initial: 100, min: 0, max: 100, integer: true }),
            }),
            requisition: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            throneGelt: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // ===== MENTAL STATE =====
            insanity: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            // insanityBonus: new NumberField({ required: true, initial: 0, min: 0, integer: true }), // Derived
            corruption: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            malignancyTestsPending: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            // corruptionBonus: new NumberField({ required: true, initial: 0, min: 0, integer: true }), // Derived

            // ===== APTITUDES (DH2e/BC/OW) =====
            // DERIVED at runtime from origin path items during prepareEmbeddedData
            // (`_computeOriginPathEffects`), then unioned with electiveAptitudes.
            // The slot persists for back-compat / NPC reuse but is overwritten on
            // every prepare — stored values do not survive (#381). Used by
            // aptitude-based systems for XP cost calculation.
            aptitudes: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),

            // Player's elective double-up picks (DH2 rules) — the ONLY
            // persisted aptitude state. Each entry resolves one origin-path
            // double-up by choosing a Characteristic aptitude the player does not
            // already have. Validated in _computeOriginPathEffects; see #381.
            electiveAptitudes: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),

            // ===== BLACK CRUSADE =====
            chaosAlignment: new fields.StringField({
                required: true,
                initial: 'unaligned',
                choices: ['unaligned', 'khorne', 'nurgle', 'slaanesh', 'tzeentch'],
            }),
            // Per-advance log driving Alignment derivation. Empty for non-BC actors.
            // Per the BC rules, alignment is computed from this tally,
            // re-checked at 10-CP thresholds.
            chaosAdvancements: new fields.ArrayField(
                new fields.SchemaField({
                    category: new fields.StringField({
                        required: true,
                        initial: 'characteristic',
                        choices: ['characteristic', 'skill', 'talent', 'psychic-power', 'infamy'],
                    }),
                    key: new fields.StringField({ required: true, blank: false }),
                    xpCost: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                    alignment: new fields.StringField({
                        required: true,
                        initial: 'unaligned',
                        choices: ['unaligned', 'khorne', 'nurgle', 'slaanesh', 'tzeentch'],
                    }),
                    fromArchetype: new fields.BooleanField({ required: true, initial: false }),
                }),
                { required: true, initial: [] },
            ),
            // BC Alignment re-check checkpoint (highest 10-CP threshold last evaluated).
            // 0 = never checked; rounds up to 10/20/30/... as Corruption accrues.
            alignmentCheckpoint: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            // BC Infamy stat (BC rules). Flat 500xp/+5 advance, blocked at >=40.
            // Sibling issue tracks Infamy's RAW role outside advancement; this slot is
            // the canonical persistence so `BCSystemConfig.getInfamyAdvanceCost` works.
            infamy: new fields.NumberField({ required: true, initial: 0, min: 0, max: 100, integer: true }),

            // ===== DARK PACTS (a DH2 supplement) =====
            // Pacts struck with Daemons. `pactUuid` is the compendium `darkPact`
            // item; `boons` / `banes` are the identifiers of the entries this
            // bargain carries; `disposition` is the Daemon's Disposition on the
            // core 0–100 scale. See src/module/rules/dark-pact.ts.
            pacts: new fields.ArrayField(
                new fields.SchemaField({
                    pactUuid: new fields.StringField({ required: true, blank: false }),
                    discovered: new fields.BooleanField({ required: true, initial: false }),
                    disposition: new fields.NumberField({ required: true, initial: 0, min: 0, max: 100, integer: true }),
                    paymentCurrent: new fields.BooleanField({ required: true, initial: true }),
                    boons: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: true, initial: [] }),
                    banes: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: true, initial: [] }),
                }),
                { required: true, initial: [] },
            ),

            // Effects computed from origin path items - populated during prepareEmbeddedData
            backgroundEffects: new fields.SchemaField({
                abilities: new fields.ArrayField(
                    new fields.SchemaField({
                        source: new fields.StringField({ required: false }),
                        name: new fields.StringField({ required: false }),
                        benefit: new fields.StringField({ required: false }),
                    }),
                    { required: true, initial: [] },
                ),
                originPath: new fields.ObjectField({ required: true, initial: {} }),
            }),

            // ===== CHARACTER GENERATION =====
            characterGeneration: new fields.SchemaField({
                // Track raw dice rolls (2D20 summed for each characteristic)
                rolls: new fields.ArrayField(new fields.NumberField({ required: true, initial: 0, integer: true, min: 0, max: 40 }), { initial: [] }),
                // Maps characteristic key to roll index (0-8), or null if unassigned
                assignments: new fields.SchemaField(
                    Object.fromEntries(
                        GENERATION_CHARACTERISTICS.map((key) => [
                            key,
                            new fields.NumberField({ required: false, nullable: true, initial: null, integer: true, min: 0, max: 8 }),
                        ]),
                    ),
                ),
                // Custom base values (for non-human races)
                customBases: new fields.SchemaField({
                    enabled: new fields.BooleanField({ initial: false }),
                    ...Object.fromEntries(
                        GENERATION_CHARACTERISTICS.map((key) => [key, new fields.NumberField({ required: true, initial: 25, integer: true, min: 0 })]),
                    ),
                }),
                // Which generation mode the builder last used for this actor.
                // 'roll-pool-hb' = homebrew shared dice pool; 'roll' = roll a
                // value per characteristic in order; 'point-buy' = spend a
                // fixed point pool above base. Persisted so re-opening the
                // builder restores the player's chosen mode.
                mode: new fields.StringField({
                    required: false,
                    blank: false,
                    initial: 'roll-pool-hb',
                    choices: ['point-buy', 'roll', 'roll-pool-hb'],
                }),
                // Per-characteristic points spent above base in point-buy mode.
                // Kept separate from customBases (race baseline) and rolls
                // (dice) so the three modes never clobber each other's state.
                pointBuy: new fields.SchemaField(
                    Object.fromEntries(
                        GENERATION_CHARACTERISTICS.map((key) => [key, new fields.NumberField({ required: true, initial: 0, integer: true, min: 0 })]),
                    ),
                ),
                // Whether each characteristic's `base` already includes the
                // origins' + / − (#793). The Origin Path Builder writes it on
                // commit; a base written any other way (an import, a hand-made
                // sheet) does not, and its origin correction is still owed.
                originModifiersInBase: new fields.BooleanField({ initial: false }),
                // Whether the sheet already carries everything its origins grant
                // (#793): skills, wounds, Fate and characteristics written from an
                // imported build. Its origins are then provenance only. The
                // kanka-foundry importer sets it when it embeds a build's origins.
                originGrantsApplied: new fields.BooleanField({ initial: false }),
            }),
        };
    }

    /** @inheritDoc */
    protected override _originGrantsApplied(): boolean {
        return this.characterGeneration.originGrantsApplied;
    }

    /* -------------------------------------------- */
    /*  Data Migration                              */
    /* -------------------------------------------- */

    /** @inheritDoc */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _migrateData is a Foundry framework override; parameter type is dictated by SystemDataModel base class
    static override _migrateData(source: Record<string, unknown>, options?: DataModelV14.CleaningOptions): void {
        super._migrateData(source, options);
        CharacterData.#migratePacts(source);
        CharacterData.#migrateDivination(source);
    }

    /**
     * The origin-path builder once stored the whole Divination table result — its HTML,
     * the bold maxim and the effect — so the sheet showed the tags. A character keeps
     * the maxim alone, as plain text (`divinationMaxim`).
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: source is raw Foundry DataModel source data at the migration boundary
    static #migrateDivination(source: Record<string, unknown>): void {
        const originPath = source['originPath'];
        if (typeof originPath !== 'object' || originPath === null || !('divination' in originPath) || typeof originPath.divination !== 'string') return;
        originPath.divination = divinationMaxim(originPath.divination);
    }

    /**
     * A pact's Daemon Disposition was once a −3..+3 step; it is now the core
     * 0–100 characteristic (#84), so a stored value is clamped onto that scale
     * instead of failing validation.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: source is raw Foundry DataModel source data at the migration boundary
    static #migratePacts(source: Record<string, unknown>): void {
        const pacts = source['pacts'];
        if (!Array.isArray(pacts)) return;
        for (const pact of pacts) {
            if (typeof pact !== 'object' || pact === null || !('disposition' in pact) || typeof pact.disposition !== 'number') continue;
            pact.disposition = adjustPactDisposition(pact.disposition, 0);
        }
    }

    /** @inheritDoc */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _cleanData is a Foundry framework override; parameter types are dictated by SystemDataModel base class
    static override _cleanData(source: Record<string, unknown> | undefined, options: Record<string, unknown> = {}): void {
        super._cleanData(source, options);
        CharacterData.#cleanExperience(source);
        CharacterData.#cleanMentalState(source);
        CharacterData.#cleanRogueTrader(source);
    }

    /**
     * Clean experience fields.
     * @param {Record<string, unknown>} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: source is raw Foundry DataModel source object; Record<string,unknown> is the only safe type at this migration boundary
    static #cleanExperience(source: Record<string, unknown> | undefined): void {
        if (typeof source?.['experience'] !== 'object' || source['experience'] === null) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: experience sub-object is untyped source data; cast required to mutate numeric fields
        const experience = source['experience'] as Record<string, unknown>;

        const fields = ['used', 'total', 'available', 'spentCharacteristics', 'spentSkills', 'spentTalents', 'spentPsychicPowers', 'calculatedTotal'];
        for (const field of fields) {
            if (typeof experience[field] === 'string') {
                experience[field] = Number(experience[field]);
            }
        }

        // Clamp `used` to never exceed `total`. DH2 has no "XP debt" — used > total
        // is always corruption (e.g. an external builder import that wrote the full
        // build cost as `used` while leaving `total` at the out-of-box value).
        // Without this guard the sheet renders a negative `available` (issue #214)
        // and downstream "can I afford X?" math is undefined. Mirrors the Origin
        // Path Builder's defensive clamp so the invariant holds on every load,
        // not only when the builder runs.
        const used = experience['used'];
        const total = experience['total'];
        if (typeof used === 'number' && typeof total === 'number' && used > total) {
            experience['used'] = total;
        }
    }

    /**
     * Clean mental state fields.
     * @param {Record<string, unknown>} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: source is raw Foundry DataModel source object; Record<string,unknown> is the only safe type at this migration boundary
    static #cleanMentalState(source: Record<string, unknown> | undefined): void {
        if (!source) return;
        const fields = ['insanity', 'corruption', 'insanityBonus', 'corruptionBonus'];
        for (const field of fields) {
            if (typeof source[field] === 'string') {
                source[field] = Number(source[field]);
            }
        }
    }

    /**
     * Clean Rogue Trader / WH40K fields.
     * @param {Record<string, unknown>} source - The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: source is raw Foundry DataModel source object; Record<string,unknown> is the only safe type at this migration boundary
    static #cleanRogueTrader(source: Record<string, unknown> | undefined): void {
        // eslint-disable-next-line no-restricted-syntax -- boundary: rogueTrader sub-object is untyped source data; cast required to mutate numeric fields
        const rt = source?.['rogueTrader'] as Record<string, unknown> | undefined;
        if (rt === undefined) return;

        // eslint-disable-next-line no-restricted-syntax -- boundary: profitFactor sub-object is untyped source data
        const pf = rt['profitFactor'] as Record<string, unknown> | undefined;
        if (pf !== undefined) {
            for (const field of ['current', 'starting', 'modifier']) {
                if (typeof pf[field] === 'string') pf[field] = Number(pf[field]);
            }
        }

        // eslint-disable-next-line no-restricted-syntax -- boundary: endeavour sub-object is untyped source data
        const endeavour = rt['endeavour'] as Record<string, unknown> | undefined;
        if (endeavour !== undefined) {
            for (const field of ['achievementCurrent', 'achievementRequired', 'reward']) {
                if (typeof endeavour[field] === 'string') endeavour[field] = Number(endeavour[field]);
            }
        }

        if (Array.isArray(rt['acquisitions'])) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: acquisitions array entries are untyped source data
            for (const acquisition of rt['acquisitions'] as Array<Record<string, unknown>>) {
                if (typeof acquisition['modifier'] === 'string') acquisition['modifier'] = Number(acquisition['modifier']);
            }
        }
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** @inheritDoc */
    override prepareDerivedData(): void {
        super.prepareDerivedData();
        this._prepareExperience();
        this._deriveStandardAge();
    }

    _deriveStandardAge(): void {
        const current = WH40KSettings.getCampaignInceptionDate();
        if (this.bio.ageMode === 'birthdate') {
            const bd = this.bio.birthdate;
            if (typeof bd !== 'string' || bd.trim() === '') return;
            const birthParsed = parseImperialDate(bd);
            if (birthParsed === null) return;
            const diff = current.year - birthParsed.year;
            if (diff >= 0) this.bio.age = String(diff);
        } else {
            const age = parseInt(this.bio.age, 10);
            if (Number.isFinite(age) && age >= 0) {
                const birthYear = current.year - age;
                if (birthYear >= 0) {
                    this.bio.birthdate = `${current.check}.${String(current.fraction).padStart(3, '0')}.${String(birthYear).padStart(3, '0')}.M${
                        current.millennium
                    }`;
                }
            }
        }
    }

    /** @inheritDoc */
    override prepareEmbeddedData(): void {
        this._computeOriginPathEffects(); // Must run before super to set gameSystem before _prepareSkills
        super.prepareEmbeddedData();
        this._computeExperienceSpent();
        this._updateWoundsFateModifiers();
        this._computeWoundsMax();
        this._syncWarbandSubtlety();
    }

    /**
     * Mirror the world-scoped warband Subtlety pool (#64) into this character's
     * display-only `system.subtlety.value`. Subtlety is a single warband-wide
     * value shared by every DH2 acolyte, stored in the `warbandSubtlety` world
     * setting; mirroring it here at prep time gives the sheet, the adjuster
     * aggregation, and `applySubtlety` one source of truth. DH2-only — a no-op
     * on the other six systems (whose `subtlety` field is hidden anyway). Runs
     * after `_computeOriginPathEffects` has resolved `gameSystem`.
     * @protected
     */
    _syncWarbandSubtlety(): void {
        if (this.gameSystem !== 'dh2') return;
        this.subtlety.value = WH40KSettings.getWarbandSubtlety();
    }

    /**
     * Prepare experience calculations.
     * @protected
     */
    _prepareExperience(): void {
        // A provisional balance from the persisted `used`; `_computeExperienceSpent`
        // runs later in the same pass and replaces it with the derived truth. Both
        // go through `experienceBalance` so the floor and the deficit reporting
        // cannot differ between the two.
        const balance = experienceBalance(this.experience.total, this.experience.used);
        this.experience.available = balance.available;
        this.experience.overspent = balance.overspent;
    }

    // /**
    //  * Prepare insanity and corruption derived values.
    //  * @protected
    //  */
    // _prepareMentalState() {
    //   this.insanityBonus = Math.floor(this.insanity / 10);
    //   this.corruptionBonus = Math.floor(this.corruption / 10);
    // }

    /**
     * Compute origin path effects from items.
     * @protected
     */
    // eslint-disable-next-line complexity -- processes all 7 game systems' origin path steps in one pass; extraction requires API redesign tracked separately
    _computeOriginPathEffects(): void {
        const actor = this.parent as ActorParent | null | undefined;
        if (actor?.items === undefined) return;

        const originItems = this._originPathItems();

        // Map step keys (camelCase from schema) to items — covers all game systems.
        // Keys are the canonical ORIGIN_STEP_KEYS plus `lineage` (an RT-only step
        // tracked in backgroundEffects but not surfaced in the originPath field) (#272).
        const stepMap: Record<string, WH40KItem | null> = {};
        for (const key of [...ORIGIN_STEP_KEYS, 'lineage']) stepMap[key] = null;

        // Reset background abilities
        this.backgroundEffects.abilities = [];

        for (const item of originItems) {
            // Get step from system data (camelCase like "homeWorld", "career")
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.flags is a Foundry opaque Record; 'rt' key is a legacy namespace
            const rtFlags = item.flags.rt as Record<string, unknown>;
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system.step may be undefined on legacy items without a step field
            const step: string = item.system.step ?? (rtFlags['step'] as string | undefined) ?? '';
            if (Object.hasOwn(stepMap, step)) {
                stepMap[step] = item;
            }

            // Get human-readable step name for display
            const stepLabel = this._getStepLabel(step);
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system is a dynamic Foundry ItemData; accessing legacy fields not in the typed schema
            const sysData = item.system as Record<string, unknown>;
            const sysEffects = typeof sysData['effects'] === 'string' ? sysData['effects'] : '';
            const sysDescText = typeof sysData['descriptionText'] === 'string' ? sysData['descriptionText'] : '';
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system.description may be an object with .value (ProseMirror) or a string on legacy items
            const descValue = typeof item.system.description === 'object' ? (item.system.description as { value?: string }).value ?? '' : '';
            const benefit = sysEffects !== '' ? sysEffects : sysDescText !== '' ? sysDescText : descValue;
            this.backgroundEffects.abilities.push({
                source: stepLabel !== '' ? stepLabel : 'Origin Path',
                name: item.name,
                benefit,
            });
        }

        // Store origin path selections
        this.backgroundEffects.originPath = stepMap;

        // Update the originPath step names. mapOriginStepNames seeds every step
        // ('' when unfilled); the stepMap loop then writes the resolved names —
        // stepMap was built in the abilities loop above using the legacy
        // `flags.rt.step` fallback, so older items without a typed step are
        // preserved without re-reading flags here (#272).
        const stepNames = mapOriginStepNames(originItems);
        for (const key of ORIGIN_STEP_KEYS) {
            const item = stepMap[key];
            if (item != null) stepNames[key] = item.name;
        }
        // Divination is free text (Emperor's Tarot quote) with no backing
        // origin-path item, so mapOriginStepNames seeds it to '' — restore the
        // stored value before the assign so it isn't clobbered (#272 regression:
        // the italic divination line under the portrait vanished).
        preserveFreeTextStepNames(stepNames, this.originPath);
        Object.assign(this.originPath, stepNames);

        // Collect aptitudes from the origin path (DH2e/BC/OW use aptitudes for XP
        // costs). Aptitudes are 1:1 with origin (#381): every origin item carries
        // fixed grants.aptitudes + resolved grants.choices[type=aptitude]. Per DH2
        // core the characteristic-named aptitudes are NOT auto-granted, and
        // General (universal) is injected by consumers — neither is stored here.
        //
        // Per-item grants are deduped within the item, then concatenated so a
        // cross-origin duplicate ("double-up") survives to be counted. The only
        // non-derivable state is the player's elective pick for each double-up —
        // persisted in `electiveAptitudes`. Legacy actors that hand-stored their
        // full aptitude array have those electives recovered on first prepare
        // (the stored value is still in `this.aptitudes` here, pre-overwrite).
        // A sheet that already carries its origins' grants (#793, an imported build)
        // keeps its own aptitudes: its origins name the steps but grant nothing.
        const grantedAptitudes: string[] = [];
        for (const item of this._grantingOriginPathItems()) {
            const grants = item.system.grants as AptitudeGrantSource | undefined;
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system.selectedChoices is a dynamic field not in the typed schema; keyed by choice label
            const selectedChoices = (item.system['selectedChoices'] ?? {}) as Record<string, string[]>;
            grantedAptitudes.push(...collectGrantedAptitudes(grants, selectedChoices));
        }

        // Establish the computed set first, then resolve the electives: prefer the
        // persisted picks; fall back to recovering them from the legacy stored
        // array when none are persisted yet (migration).
        const computed = deriveAptitudes(grantedAptitudes, []).computed;
        const persistedElectives = this.electiveAptitudes.filter((apt) => apt.trim() !== '');
        const electives = persistedElectives.length > 0 ? persistedElectives : extractLegacyElectives(this.aptitudes, computed);

        const derivation = deriveAptitudes(grantedAptitudes, electives);
        this.aptitudeValidation = derivation;
        this.aptitudes = derivation.aptitudes;

        // Derive gameSystem: prefer the concrete DataModel's static identifier
        // (set per actor type, e.g. dh2-character → 'dh2') and fall back to
        // the first origin-path item's gameSystem. This prevents a fresh
        // dh2-character from being treated as Rogue Trader just because the
        // schema's neutral default is 'rt'.
        const staticGameSystem = (this.constructor as { gameSystem?: string }).gameSystem;
        if (typeof staticGameSystem === 'string' && staticGameSystem !== '' && this.gameSystem !== staticGameSystem) {
            this.gameSystem = staticGameSystem as CharacterData['gameSystem'];
        } else if (originItems.length > 0 && this.gameSystem === 'rt') {
            const firstSystem = originItems[0]?.system?.['gameSystem'];
            if (typeof firstSystem === 'string' && firstSystem !== this.gameSystem) {
                this.gameSystem = firstSystem as CharacterData['gameSystem'];
            }
        }
    }

    /**
     * Get human-readable label for an origin path step.
     * @param {string} step - The step key (camelCase)
     * @returns {string} Human-readable label
     * @private
     */
    _getStepLabel(step: string): string {
        return originStepLabel(step);
    }

    /**
     * XP spent on Psy Rating, and the purchase row describing it.
     *
     * Psy Rating has no per-rank stored cost field, so its spend is derived from
     * the current rating via the shared DH2 formula (#240). Owned powers add to
     * the same bucket in {@link #itemSpend}.
     * @param {XpPurchase[]} purchases  Display list to append the rating row to.
     * @returns {number}  XP spent on rating above the granted floor.
     */
    #psyRatingSpend(purchases: XpPurchase[]): number {
        // eslint-disable-next-line no-restricted-syntax -- boundary: psy field is added by CreatureTemplate mixin at runtime; not in CharacterData's own declare list
        const psySelf = this as unknown as { psy?: { rating?: number } };
        const psyRating = Number(psySelf.psy?.rating ?? 0);
        // A sanctioned psyker is GRANTED a free starting Psy Rating by an origin step
        // (the Psyker elite advance: grants.psyRating). Only ratings bought ABOVE the
        // granted floor cost XP. The granted amount is read from the origin grant
        // (content-driven, never hardcoded), so non-psykers / other lines are unaffected.
        let grantedPsyRating = 0;
        for (const origin of this._originPathItems()) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: _originPathItems yields generic WH40KItem; .system is the OriginPath payload, grants.psyRating optional
            const originSystem = origin.system as { grants?: { psyRating?: number } };
            const granted = Number(originSystem.grants?.psyRating ?? 0);
            if (granted > grantedPsyRating) grantedPsyRating = granted;
        }
        const ratingSpend = Math.max(0, psyRatingTotalCost(psyRating) - psyRatingTotalCost(grantedPsyRating));
        if (psyRating > grantedPsyRating) {
            purchases.push({ name: `${grantedPsyRating} → ${psyRating}`, cost: ratingSpend, category: 'psyRating' });
        }
        return ratingSpend;
    }

    /**
     * XP spent on characteristic advances.
     * @param {XpPurchase[]} purchases  Display list to append each advance to.
     * @returns {number}  Summed characteristic cost.
     */
    #characteristicSpend(purchases: XpPurchase[]): number {
        let spent = 0;
        for (const characteristic of Object.values(this.characteristics) as Array<{ label?: string; advance?: number; cost: number | string }>) {
            const cost = parseInt(String(characteristic.cost), 10) || 0;
            spent += cost;
            const advance = Number(characteristic.advance ?? 0);
            if (advance > 0 || cost > 0) {
                purchases.push({ name: `${characteristic.label ?? ''} (+${advance * 5})`.trim(), cost, category: 'characteristic' });
            }
        }
        return spent;
    }

    /**
     * XP spent on skills, counting each specialisation entry separately.
     * @param {XpPurchase[]} purchases  Display list to append each skill/speciality to.
     * @returns {number}  Summed skill cost.
     */
    #skillSpend(purchases: XpPurchase[]): number {
        let spent = 0;
        for (const skill of Object.values(this.skills) as Array<{
            label?: string;
            advance?: number;
            cost: number | string;
            entries?: Array<{ specialization?: string; name?: string; advance?: number; cost?: number | string }>;
        }>) {
            if (Array.isArray(skill.entries)) {
                for (const speciality of skill.entries) {
                    const specialityCost = parseInt(String(speciality.cost ?? 0), 10) || 0;
                    spent += specialityCost;
                    if (Number(speciality.advance ?? 0) > 0 || specialityCost > 0) {
                        const spec = speciality.specialization ?? speciality.name ?? '';
                        purchases.push({ name: `${skill.label ?? ''}${spec === '' ? '' : ` (${spec})`}`.trim(), cost: specialityCost, category: 'skill' });
                    }
                }
                continue;
            }
            const cost = parseInt(String(skill.cost), 10) || 0;
            spent += cost;
            if (Number(skill.advance ?? 0) > 0 || cost > 0) {
                purchases.push({ name: skill.label ?? '', cost, category: 'skill' });
            }
        }
        return spent;
    }

    /**
     * XP spent on owned talents and psychic powers.
     *
     * Iterates `_ownedItems()` — NEVER `for…of actor.items`, whose Collection
     * iterator yields `[id, doc]` entries and silently dropped every talent and
     * power from spent XP. See CreatureTemplate._ownedItems.
     * @param {XpPurchase[]} purchases  Display list to append each item to.
     * @returns {{talents: number, psychicPowers: number}}  Per-bucket totals.
     */
    #itemSpend(purchases: XpPurchase[]): { talents: number; psychicPowers: number } {
        let talents = 0;
        let psychicPowers = 0;
        for (const item of this._ownedItems()) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system cost/prCost are absent on items without those fields; coerced with defaults
            const sys = item.system as { cost?: number | string; prCost?: number | string };
            if (item.isTalent) {
                const cost = parseInt(String(sys.cost ?? '0'), 10) || 0;
                talents += cost;
                purchases.push({ name: item.name, cost, category: 'talent' });
            } else if (item.isPsychicPower) {
                // The power's printed XP cost when authored, else the PR heuristic — the
                // same charge the Advancement Dialog makes (#642).
                const cost = psychicPowerCharge(parseInt(String(sys.cost ?? '0'), 10), Number(sys.prCost ?? 1));
                psychicPowers += cost;
                purchases.push({ name: item.name, cost, category: 'psychicPower' });
            }
        }
        return { talents, psychicPowers };
    }

    /**
     * XP spent on owned Elite Advances: each elite's authored `xpCost`, except one
     * another owned origin grants (`grants.elites`, e.g. DH2's Mystic role and the
     * Psyker elite), which is free. An elite carries its cost on its own document, so
     * it counts here whichever path added it — the origin-path builder or the
     * advancement dialog.
     * @param {XpPurchase[]} purchases  Display list to append each elite to.
     * @returns {number}  Summed elite cost.
     */
    #eliteSpend(purchases: XpPurchase[]): number {
        const origins = this._originPathItems();
        const granted = grantedEliteSources(origins);
        let spent = 0;
        for (const item of origins) {
            if (!isEliteStep(item.system)) continue;
            const cost = eliteCharge(item.system, originSource(item), granted);
            spent += cost;
            purchases.push({ name: item.name, cost, category: 'elite' });
        }
        return spent;
    }

    /**
     * XP spent on BC Infamy advances.
     *
     * These are recorded only in the chaosAdvancements ledger, not in the
     * per-advance `.cost` fields, so they are summed here. The ledger's other
     * categories (characteristic / skill / talent / psychic-power) are already
     * counted via `.cost`, so only `infamy` is added — counting the rest would
     * double-charge them.
     * @returns {number}  Summed infamy cost.
     */
    #infamySpend(): number {
        let spent = 0;
        for (const adv of this.chaosAdvancements) {
            if (adv.category === 'infamy') spent += adv.xpCost;
        }
        return spent;
    }

    /**
     * Compute experience spent from items and stats.
     * @protected
     */
    _computeExperienceSpent(): void {
        const actor = this.parent as ActorParent | null | undefined;
        if (actor?.items === undefined) return;

        // Itemised purchase list, built alongside the sums so it always reconciles
        // with calculatedTotal. Display-only; consumed by the experience panel.
        const purchases: XpPurchase[] = [];

        const ratingSpend = this.#psyRatingSpend(purchases);
        this.experience.spentCharacteristics = this.#characteristicSpend(purchases);
        this.experience.spentSkills = this.#skillSpend(purchases);
        const items = this.#itemSpend(purchases);
        this.experience.spentTalents = items.talents;
        this.experience.spentPsychicPowers = ratingSpend + items.psychicPowers;
        this.experience.spentInfamy = this.#infamySpend();
        this.experience.spentElites = this.#eliteSpend(purchases);

        this.experience.calculatedTotal =
            this.experience.spentCharacteristics +
            this.experience.spentSkills +
            this.experience.spentTalents +
            this.experience.spentPsychicPowers +
            this.experience.spentInfamy +
            this.experience.spentElites;

        // Experience spent is fully derived from purchased advancements (#240): mirror it
        // onto `used` (the field the sheet and affordability checks read) and recompute
        // the balance, so a stale or externally-imported `used` can no longer drift from
        // reality (fixes the "1000/1000 with no advancements" report, #224).
        //
        // THIS IS THE ONLY WRITER of `used` (#509). It used to be one of five, and the
        // other four wrote a value this line then discarded — which is why the
        // affordability guard could approve a purchase against a balance that had not
        // absorbed an earlier one.
        this.experience.used = this.experience.calculatedTotal;
        const balance = experienceBalance(this.experience.total, this.experience.calculatedTotal);
        this.experience.available = balance.available;
        this.experience.overspent = balance.overspent;

        // Sort so the priciest advances surface first, then expose the reconciled list.
        purchases.sort((a, b) => b.cost - a.cost);
        this.experience.purchases = purchases;
    }

    /**
     * Update wounds and fate modifier totals for display.
     * @protected
     */
    _updateWoundsFateModifiers(): void {
        type ModifierSrc = { value?: number };
        interface ModifierSources {
            wounds?: ModifierSrc[];
            fate?: ModifierSrc[];
        }
        interface ExtendedData {
            modifierSources?: ModifierSources;
            _getOriginPathWoundsModifier?: () => number;
            _getOriginPathFateModifier?: () => number;
            totalWoundsModifier: number;
            totalFateModifier: number;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: modifierSources/_getOriginPath* are added by CreatureTemplate mixin at runtime; not in CharacterData's own declare list
        const extSelf = this as unknown as ExtendedData;
        const itemWounds = extSelf.modifierSources?.wounds?.reduce((total, src) => total + (src.value ?? 0), 0) ?? 0;
        const itemFate = extSelf.modifierSources?.fate?.reduce((total, src) => total + (src.value ?? 0), 0) ?? 0;

        extSelf.totalWoundsModifier = itemWounds + (extSelf._getOriginPathWoundsModifier?.() ?? 0);
        extSelf.totalFateModifier = itemFate + (extSelf._getOriginPathFateModifier?.() ?? 0);
    }

    /**
     * Compute wounds.max at runtime from origin path wound formulas.
     * For formulas containing TB (e.g. RT's "2xTB+1d5+1"), the TB component is
     * recalculated using current Toughness Bonus so wounds react to TB changes.
     * The die roll component uses the stored roll result from character creation.
     * @protected
     */
    _computeWoundsMax(): void {
        const actor = this.parent as ActorParent | null | undefined;
        if (actor?.items === undefined) return;

        // A sheet that already carries its origins' grants keeps its own wounds.max (#793).
        const originItems = this._grantingOriginPathItems();

        let computedMax = 0;
        let hasWoundFormula = false;

        for (const item of originItems) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: item.system is a dynamic Foundry ItemData; accessing rollResults/grants not in the typed schema
            const itemSys = item.system as Record<string, unknown>;
            const grants = itemSys['grants'] as OriginPathGrants | undefined;
            const formula: string | undefined = grants?.woundsFormula;
            const rollResults = itemSys['rollResults'] as Record<string, RollResult> | undefined;
            const rollResult: RollResult | undefined = rollResults?.['wounds'];
            if (formula === undefined || formula === '' || rollResult?.rolled === undefined) continue;

            hasWoundFormula = true;

            // Check if the formula references a characteristic bonus (TB/SB/WPB/…) — RT pattern.
            const charTerm = parseCharacteristicBonusTerm(formula);

            if (charTerm !== null) {
                // Formula scales with a characteristic — recompute with the current bonus.
                // Parse: "2xTB+1d5+1" → multiplier=2 × current toughness bonus, remainder needs die result.
                const currentBonus = this.getCharacteristic(charTerm.charKey)?.bonus ?? 0;
                const charComponent = charTerm.multiplier * currentBonus;

                // Strip the characteristic term and any dice terms to get the flat bonus
                const withoutChar = formula.replace(charTerm.match, '0');
                const withoutDice = withoutChar.replace(/\d*d\d+/gi, '0');
                let flatBonus = 0;
                try {
                    // Evaluate the remaining flat terms (e.g., "0+0+1" → 1)
                    // Parse simple arithmetic (+/-) without eval
                    flatBonus = withoutDice
                        .split(/(?=[+-])/)
                        .map((t: string) => t.trim())
                        .filter((t: string) => t.length > 0)
                        .reduce((sum: number, t: string) => sum + (parseInt(t, 10) || 0), 0);
                } catch {
                    flatBonus = 0;
                }

                // Die result = stored total - (old TB component + flat bonus)
                // We don't know old TB, so extract die from breakdown or re-derive
                // Simpler: stored rolled = oldTB*mult + dieRoll + flat
                // dieRoll = stored - flat (since we don't have old TB, use the
                // breakdown if available, or assume the non-TB non-flat remainder)
                //
                // Actually: re-evaluate from components.
                // The stored `rolled` value was evaluated at commit time with old TB.
                // We can parse the breakdown string if available, or:
                // Just subtract what we can compute to isolate the die result.
                //
                // Best approach: the rolled value minus (old evaluated non-die, non-TB) gives the die.
                // But we don't have old TB. Use the breakdown.
                const breakdown = rollResult.breakdown ?? '';
                const dieMatch = breakdown.match(/\b(\d+)\s*\[.*?d/i);
                let dieValue = 0;
                const rolledValue = rollResult.rolled;
                if (dieMatch !== null) {
                    dieValue = parseInt(dieMatch.at(1) ?? '', 10) || 0;
                } else {
                    // Fallback: assume die portion = rolled - (flat bonus)
                    // This works for "N+1d5" style (no TB in formula, but we're in TB branch...)
                    // For TB formulas without breakdown, store the full value and accept
                    // it won't be perfectly separated. Use: rolled - flat as approximation.
                    dieValue = rolledValue - flatBonus;
                }

                computedMax += charComponent + dieValue + flatBonus;
            } else {
                // No TB reference — flat formula (DH2e/BC/OW style: "9+1d5")
                // Use stored rolled value as-is
                computedMax += rollResult.rolled;
            }
        }

        // Only override wounds.max when origin path formulas yielded a usable total. If
        // computedMax is 0 (every contributing item had a missing rollResult or a degenerate
        // formula), fall back to the source value the user/sheet stored — otherwise a partial
        // origin-path migration would silently zero out a manually-entered max. See issue #8.
        if (hasWoundFormula && computedMax > 0) {
            // Add item/modifier bonuses
            const modifierBonus = this.totalWoundsModifier;
            this.wounds.max = computedMax + modifierBonus;
        }
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get corruption level.
     * @type {string}
     */
    get corruptionLevel(): string {
        const cp = this.corruption;
        if (cp < 30) return 'none';
        if (cp < 60) return 'tainted';
        if (cp < 90) return 'corrupted';
        return 'lost';
    }

    /**
     * Get insanity degrees.
     * @type {number}
     */
    get insanityDegrees(): number {
        return Math.floor(this.insanity / 10);
    }

    /* -------------------------------------------- */
    /*  Roll Data                                   */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line no-restricted-syntax -- boundary: getRollData() return type is dictated by the Foundry DataModel base class; cannot be narrowed without breaking the override contract
    override getRollData(): Record<string, unknown> {
        return super.getRollData();
    }
}

/**
 * Engine-mixin schema declarations spliced onto {@link CharacterData}
 * via TypeScript interface merging. Each `*Declarations` interface
 * mirrors the schema-field bundle of the matching mixin in
 * `./mixins/*-template.ts` — keeping the runtime schema (spread into
 * `defineSchema()`) and the compile-time type (declared on the class)
 * in lock-step without per-field repetition.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type, @typescript-eslint/no-unsafe-declaration-merging -- declaration-merging target: all members come from the extends list; intentional merge with the class above
export default interface CharacterData
    extends BcPsychicDeclarations,
        DwAstartesDeclarations,
        DwCohesionDeclarations,
        DwModeDeclarations,
        DwRenownDeclarations,
        DwRequisitionDeclarations,
        OwComradeDeclarations,
        OwLogisticsDeclarations,
        OwOrdersDeclarations,
        OwRegimentDeclarations,
        BcDaemonPrinceDeclarations,
        BcRitualDeclarations,
        BcSupplementsDeclarations,
        DwAmmoDeclarations,
        DwMissionDeclarations,
        DwOathDeclarations,
        OwMissionGearDeclarations,
        OwVehicleMovementDeclarations,
        OwComradeHealingDeclarations,
        OwMountDeclarations,
        OwDrawbackDeclarations,
        OwBattlefieldDeclarations {}
