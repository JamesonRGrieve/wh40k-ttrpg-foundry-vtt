import { originStepLabel } from '../../rules/origin-steps.ts';
import { iterateResolvedChoices } from '../../utils/origin-choices.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import ModifiersTemplate from '../shared/modifiers-template.ts';
import { ORIGIN_SKILL_LEVEL_CHOICES } from '../shared/origin-skill-level.ts';
import SubtletyAdjusterTemplate from '../shared/subtlety-adjuster-template.ts';
import type { SubtletyAdjusterKind } from '../shared/subtlety-adjuster.ts';

/**
 * Grants an individual choice option can confer when selected. Mirrors the
 * `grants.*` array shapes the player picks resolve into.
 */
interface OriginChoiceOptionGrants {
    characteristics?: Record<string, number>;
    skills?: Array<{ name: string }>;
    talents?: Array<{ name: string; uuid?: string }>;
    traits?: Array<{ name: string; level?: number; uuid?: string }>;
    equipment?: Array<{ name: string; quantity?: number; uuid?: string }>;
}

/**
 * A single selectable option inside a `grants.choices[].options` array. Stored
 * as a free-form `ObjectField` in the schema; this is the structured shape the
 * runtime reads. RT packs key on `value`, DH2e/BC/OW on `name`.
 */
interface OriginChoiceOption {
    value?: string;
    name?: string;
    uuid?: string;
    grants?: OriginChoiceOptionGrants;
}

/**
 * Aptitude-derivation surface (#381). The pure logic lives in the Foundry-free
 * sibling `aptitude-derivation.ts` (directly unit-testable, importable by the
 * character actor DataModel without dragging in this heavy class cascade);
 * re-exported here so the origin path stays the discoverable home for "how the
 * origin path's aptitudes are derived".
 */
export { type AptitudeDerivation, type AptitudeGrantSource, collectGrantedAptitudes, deriveAptitudes, extractLegacyElectives } from './aptitude-derivation.ts';

/**
 * A single prerequisite gating a career Rank-1 advance. `type` is one of
 * `characteristic` / `skill` / `talent` / `trait`; `value` is present for
 * characteristic thresholds.
 */
interface CareerAdvancePrerequisite {
    type: string;
    key: string;
    value?: number;
}

/** One skill or talent advance a career rank offers. */
interface CareerAdvanceEntry {
    name: string;
    cost: number;
    type: string;
    specialization?: string;
    multiplier?: number;
    /** The player picks the specialisation on purchase; `specialization` is the printed prompt. */
    chooseSpecialization?: boolean;
    prerequisites: CareerAdvancePrerequisite[];
}

/** The schema of one career advance, shared by `rank1Advances` and each rank's `advances`. */
function careerAdvanceField(fields: typeof foundry.data.fields): foundry.data.fields.SchemaField.Any {
    return new fields.SchemaField({
        name: new fields.StringField({ required: true }),
        cost: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
        // Initial 'skill': an advance added from the sheet must validate before its type is picked.
        type: new fields.StringField({ required: true, initial: 'skill', choices: ['skill', 'talent'] }),
        specialization: new fields.StringField({ required: false, blank: true }),
        // How many times it may be taken ("may be taken up to N times"); once when unset.
        multiplier: new fields.NumberField({ required: false, initial: null, min: 1, integer: true }),
        // The player picks the specialisation when buying it ("Trade (Any One)"): `specialization` holds the printed prompt.
        chooseSpecialization: new fields.BooleanField({ required: false, initial: false }),
        // A skill advance's rank: 1 trained, 2 +10, 3 +20, 4 +30. The book prints a
        // +10 advance as its own entry ("Carouse +10"); the name stays the bare skill.
        level: new fields.NumberField({ required: false, nullable: true, initial: null, min: 1, max: 4, integer: true }),
        prerequisites: new fields.ArrayField(new fields.ObjectField({ required: true }), { required: false, initial: [] }),
    });
}

/**
 * Data model for Origin Path items (homeworld, birthright, career, etc).
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 * @mixes ModifiersTemplate
 * @mixes SubtletyAdjusterTemplate
 */
export default class OriginPathData extends ItemDataModel.mixin(DescriptionTemplate, ModifiersTemplate, SubtletyAdjusterTemplate) {
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    // From SubtletyAdjusterTemplate (mixin static type does not surface it).
    declare subtletyAdjuster?: { kind: SubtletyAdjusterKind; delta: number; minAbsoluteDelta: number; requiresEquipped: boolean };
    declare step: string;
    declare stepIndex: number;
    declare regimentPoints: number | null;
    declare positions: number[];
    declare gameSystem: string;
    declare xpCost: number;
    /** Owning this origin unlocks psychic-power purchases (#681). */
    declare grantsPsychicPowers: boolean;
    /** Character-creation values this origin sets; null keeps the line's default (#727). */
    declare characterCreation: { characteristicBase: number | null; startingXP: number | null };
    declare prerequisites: Array<{ type: string; key: string; value?: number }>;
    declare source: { book: string; page: string; custom: string };
    declare isAdvancedOrigin: boolean;
    declare replacesOrigins: string[];
    declare requirements: { text: string; previousSteps: string[]; excludedSteps: string[] };
    declare grants: {
        woundsFormula: string;
        fateFormula: string;
        fateThreshold: number;
        blessedByEmperor: boolean;
        psyRating: number;
        startingMutationFormula: string;
        skills: Array<{ name: string; specialization: string; level: string }>;
        talents: Array<{ name: string; specialization: string; uuid: string }>;
        traits: Array<{ name: string; level: number | null; specialization?: string; uuid: string }>;
        aptitudes: string[];
        equipment: Array<{ name: string; quantity: number; uuid: string }>;
        specialAbilities: Array<{ name: string; description: string }>;
        /** Compendium UUIDs of the Elite Advances this origin grants at no XP cost. */
        elites: string[];
        choices: Array<{ type: string; label: string; name?: string; options: OriginChoiceOption[]; count: number; xpCost: number }>;
    };
    // Career advancement tables (career-based lines; null on every other origin step).
    // Content lives here on the compendium doc, indexed at `ready` by the career
    // advancement boot cache — see `config/advancements/career-advancement-cache.ts`.
    declare careerAdvancement: {
        characteristicCosts: Record<string, { simple: number; intermediate: number; trained: number; expert: number }>;
        rank1Advances: CareerAdvanceEntry[];
        ranks: Array<{ rank: number; title: string; minXp: number | null; advances: CareerAdvanceEntry[] }>;
        /** Set on an alternative career: the careers it can replace, and from which rank. Null on a normal career. */
        alternativeTo: {
            hosts: string[];
            hostNames: string[];
            excludedHostNames: string[];
            fromRank: number;
            /** 'rank': an Alternate Rank, swapped for the one rank it is taken at. 'career': an Alternative Career, replacing the career from that rank on. */
            span: 'rank' | 'career';
            /** An Alternate Starting Rank: chosen only at creation in the host's place, never taken later in play. */
            startingOnly: boolean;
            /** How long its cost table applies: 'alongside' the host's (cheaper wins), in its place for the whole 'career', or only at its 'rank'. */
            costsScope: 'alongside' | 'career' | 'rank';
            requirements: Array<{ type: string; key: string; value?: number; max?: number }>;
            requirementsText: string;
        } | null;
    } | null;
    declare effectText: string;
    declare notes: string;
    declare selectedChoices: Record<string, string[]>;
    declare activeModifiers: Array<{ source: string; type: string; key: string; value: number | null; itemUuid: string | null; specialization?: string }>;
    declare homebrew: { throneGelt: string; thrones: string };
    declare rollResults: {
        wounds: { formula: string; rolled: number; breakdown: string; timestamp: number };
        fate: { formula: string; rolled: number; breakdown: string; timestamp: number };
        thrones: { formula: string; rolled: number; breakdown: string; timestamp: number };
    };

    // Properties from ModifiersTemplate
    declare modifiers: {
        characteristics: Record<string, number>;
        skills: Record<string, number>;
        combat: { attack: number; damage: number; penetration: number; defense: number; initiative: number; speed: number };
        resources: { wounds: number; fate: number; insanity: number; corruption: number };
        other: Array<{ key: string; label: string; value: number; mode: string }>;
        situational: {
            characteristics: Array<{ key: string; value: number; condition: string; icon: string }>;
            skills: Array<{ key: string; value: number; condition: string; icon: string }>;
            combat: Array<{ key: string; value: number; condition: string; icon: string }>;
        };
    };

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: true, blank: true }),

            // Origin path step
            step: new fields.StringField({
                required: true,
                initial: 'homeWorld',
                choices: [
                    // Rogue Trader steps
                    'homeWorld',
                    'birthright',
                    'lureOfTheVoid',
                    'trialsAndTravails',
                    'motivation',
                    'career',
                    'lineage', // Optional step for dynasty lineage
                    'eliteAdvance',
                    // Dark Heresy 2e steps
                    'background',
                    'role',
                    'elite',
                    'divination',
                    // Black Crusade steps
                    'race',
                    'archetype',
                    'pride',
                    'disgrace',
                    // Only War / Deathwatch steps
                    'regiment',
                    'speciality',
                    'chapter',
                    // Only War Regiment Creation (OW rules and supplements)
                    'regimentType',
                    'commandingOfficer',
                    'trainingDoctrine',
                    'specialEquipmentDoctrine',
                    'regimentalDrawback',
                    // Dark Heresy 1e
                    'careerPath',
                ],
            }),

            // Step order (for display). Uncapped: each line has its own step count
            // (a DH1 career-path origin sits at 9, #688).
            stepIndex: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // Position(s) in the step's row (0-8)
            // Array of positions this origin occupies in the flowchart
            // Most origins have a single position [4], multi-position origins have multiple [1, 5]
            // Connectivity is automatically calculated as ±1 from each position
            positions: new fields.ArrayField(new fields.NumberField({ required: true, min: 0, max: 8 }), { required: true, initial: [] }),

            // Which game system this origin path belongs to
            gameSystem: new fields.StringField({
                required: true,
                initial: 'rt',
                choices: ['rt', 'dh2', 'dh1', 'bc', 'ow', 'dw'],
            }),

            // XP cost (for RT supplement advanced origins)
            xpCost: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // This origin is the one that makes its owner a psyker who may buy psychic
            // powers (#681): DH2's Psyker elite advance, OW's Sanctioned Psyker
            // speciality, BC's Psyker archetype. Authored on the compendium document,
            // so the unlock is discovered from data rather than by name.
            grantsPsychicPowers: new fields.BooleanField({ required: true, initial: false }),

            // Character-creation values this origin sets (#727), null where the line's
            // default applies: BC's Chaos Space Marine race adds 30 to each 2d10
            // characteristic roll (humans 25) and starts with 500 XP (humans 1,000).
            // Content data, read by the Origin Path Builder; never a name match.
            characterCreation: new fields.SchemaField({
                characteristicBase: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0, integer: true }),
                startingXP: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0, integer: true }),
            }),

            // Only War Regiment Creation Points this option carries (OW rules):
            // what a regiment choice costs from the 12-point budget, or what a Regimental
            // Drawback returns to it. The book prints both as positive numbers. Null when
            // the content has not recorded it, which the drawback panel shows as unknown.
            regimentPoints: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0, integer: true }),

            /**
             * Structured gates a character must meet to take this step, in the shape
             * `utils/prerequisite-validator.ts` consumes: `{type, key, value}` where
             * `type` is `characteristic` | `skill` | `talent` | `influence` | `origin`
             * | `notOrigin` (the last two name another origin document by UUID).
             *
             * Elite Advances are the motivating case (#514): RAW gates each behind
             * characteristic / skill / talent minimums, the definitions lived in a
             * table in `src/` that nothing imported, and the dialog offered every
             * elite to every character on affordability alone. Authoring them here
             * is what lets the live validator do the checking.
             */
            prerequisites: new fields.ArrayField(new fields.ObjectField({ required: true }), { required: false, initial: [] }),

            // Source book information
            source: new fields.SchemaField({
                book: new fields.StringField({ required: false, blank: true }),
                page: new fields.StringField({ required: false, blank: true }),
                custom: new fields.StringField({ required: false, blank: true }),
            }),

            // Flags for alternate origins
            isAdvancedOrigin: new fields.BooleanField({ required: true, initial: false }),
            replacesOrigins: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),

            // Requirements to select this origin
            requirements: new fields.SchemaField({
                text: new fields.StringField({ required: false, blank: true }),
                previousSteps: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),
                excludedSteps: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),
            }),

            // What this origin grants
            grants: new fields.SchemaField({
                // Characteristic modifiers (already in ModifiersTemplate)

                // Wound formula - supports dice notation like "2xTB+1d5+2"
                woundsFormula: new fields.StringField({ required: false, blank: true, initial: '' }),

                // Fate formula - supports conditional notation like "(1-5|=2),(6-10|=3)"
                fateFormula: new fields.StringField({ required: false, blank: true, initial: '' }),

                // The origin's Fate threshold — its contribution to the Fate total (`fate.max`,
                // which IS the threshold). A rolled `fateFormula` supersedes it; see
                // `rules/fate.ts` `originFateContribution`.
                fateThreshold: new fields.NumberField({ required: false, initial: 0, min: 0, integer: true }),

                // Blessed by Emperor (fate points on critical success)
                blessedByEmperor: new fields.BooleanField({ required: true, initial: false }),

                // Psy Rating granted for free by this step (e.g. the Psyker elite advance
                // sanctions a psyker at PR 1). XP-spend computation subtracts the cost of
                // this granted rating so the free starting rating isn't counted as bought.
                psyRating: new fields.NumberField({ required: false, initial: 0, min: 0, integer: true }),

                // Starting-mutation roll on the line's Mutations table, made at creation in
                // place of the Malignancy Test this origin's starting Corruption would owe
                // (DH2 Mutant: "5d10"). See `rules/chaos-backgrounds.ts`.
                startingMutationFormula: new fields.StringField({ required: false, blank: true, initial: '' }),

                // Skills granted (with training level)
                skills: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        specialization: new fields.StringField({ required: false, blank: true }),
                        level: new fields.StringField({
                            required: true,
                            initial: 'trained',
                            choices: [...ORIGIN_SKILL_LEVEL_CHOICES],
                        }),
                    }),
                    { required: true, initial: [] },
                ),

                // Talents granted
                talents: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        specialization: new fields.StringField({ required: false, blank: true }),
                        uuid: new fields.StringField({ required: false, blank: true }),
                    }),
                    { required: true, initial: [] },
                ),

                // Talents this step makes AVAILABLE TO PURCHASE (at their XP cost), not
                // grants — e.g. the Sister of Battle elite advance unlocks its nine
                // talents (a DH2 supplement). Never added to the actor.
                unlockedTalents: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        uuid: new fields.StringField({ required: false, blank: true }),
                    }),
                    { required: true, initial: [] },
                ),

                // Traits granted
                traits: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        level: new fields.NumberField({ required: false, initial: null }),
                        // The SPEC carrier (#261): "Strength" for Unnatural Characteristic (X).
                        specialization: new fields.StringField({ required: false, blank: true }),
                        uuid: new fields.StringField({ required: false, blank: true }),
                    }),
                    { required: true, initial: [] },
                ),

                // Aptitudes granted
                aptitudes: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),

                // Starting equipment
                equipment: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        quantity: new fields.NumberField({ required: true, initial: 1 }),
                        uuid: new fields.StringField({ required: false, blank: true }),
                    }),
                    { required: true, initial: [] },
                ),

                // Special abilities (text descriptions)
                specialAbilities: new fields.ArrayField(
                    new fields.SchemaField({
                        name: new fields.StringField({ required: true }),
                        description: new fields.HTMLField({ required: true }),
                    }),
                    { required: true, initial: [] },
                ),

                // Elite Advances this origin grants at no XP cost, by the compendium UUID
                // of the elite's origin-path document (DH2's Mystic role starts with the
                // Psyker elite advance). The character still takes the elite at its step;
                // owning this origin makes that elite free in the builder and in spent XP.
                elites: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: true, initial: [] }),

                // Choices the player must make
                choices: new fields.ArrayField(
                    new fields.SchemaField({
                        type: new fields.StringField({ required: true }),
                        label: new fields.StringField({ required: true }),
                        options: new fields.ArrayField(new fields.ObjectField({ required: true }), { required: true }),
                        count: new fields.NumberField({ required: true, initial: 1, min: 1 }),
                        xpCost: new fields.NumberField({ required: false, initial: 0, min: 0 }),
                    }),
                    { required: true, initial: [] },
                ),
            }),

            // Career advancement tables (the career-based lines: RT, DH1, DW). Content
            // authored on the compendium doc; the career advancement boot cache reads
            // it at `ready`. Null on every non-career origin step.
            careerAdvancement: new fields.SchemaField(
                {
                    // characteristic key → { simple, intermediate, trained, expert } cost tiers.
                    characteristicCosts: new fields.ObjectField({ required: false, initial: {} }),
                    // Rank 1 skill/talent advance options (the original RT shape).
                    rank1Advances: new fields.ArrayField(careerAdvanceField(fields), { required: false, initial: [] }),
                    // Every rank's table (operator ruling 2026-11-14): its number, printed
                    // title, starting XP and advance options. A rank-1 entry adds to rank1Advances.
                    ranks: new fields.ArrayField(
                        new fields.SchemaField({
                            rank: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),
                            // The path a branched rank belongs to, shared by every rank on it
                            // ("lieutenant": Lieutenant, Captain, Commander); blank when the rank doesn't branch.
                            branch: new fields.StringField({ required: false, blank: true }),
                            title: new fields.StringField({ required: false, blank: true }),
                            minXp: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0, integer: true }),
                            advances: new fields.ArrayField(careerAdvanceField(fields), { required: false, initial: [] }),
                        }),
                        { required: false, initial: [] },
                    ),
                    // An alternate rank or alternative career (DH1) a character can take
                    // from a host career's rank on. An Alternate Rank (`span: 'rank'`) is
                    // swapped for the one rank it is taken at, and the career then goes
                    // on as normal; an Alternative Career (`span: 'career'`) replaces the
                    // career's advances for every rank from there, its own `ranks`
                    // numbered on the host's scale. Null on every normal career.
                    alternativeTo: new fields.SchemaField(
                        {
                            // Host careers by compendium UUID (hand-authored packs).
                            hosts: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: false, initial: [] }),
                            // Host careers by printed name or identifier (converted modules,
                            // which cannot know another book's ids). '*' is any career.
                            hostNames: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), { required: false, initial: [] }),
                            // With '*': the careers it is not open to.
                            excludedHostNames: new fields.ArrayField(new fields.StringField({ required: true, blank: false }), {
                                required: false,
                                initial: [],
                            }),
                            // The first host rank a character can take it at.
                            fromRank: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),
                            // How much of the career it replaces: one rank, or every rank from the one it is taken at.
                            span: new fields.StringField({ required: true, initial: 'rank', choices: ['rank', 'career'] }),
                            // An Alternate Starting Rank ("Starting Rank: Rank 1 (Replaces …)"):
                            // chosen only at creation, in its host's place, never from the
                            // Advancement dialog later.
                            startingOnly: new fields.BooleanField({ required: false, initial: false }),
                            // How long its characteristic-cost table applies (operator ruling #132: an
                            // Alternate Starting Rank's own table stands in for the host's all career).
                            costsScope: new fields.StringField({ required: false, initial: 'alongside', choices: ['alongside', 'career', 'rank'] }),
                            // Entry requirements, in the advance prerequisite shape.
                            requirements: new fields.ArrayField(new fields.ObjectField({ required: true }), { required: false, initial: [] }),
                            // The requirements as printed, for any the structured list can't hold.
                            requirementsText: new fields.StringField({ required: false, blank: true }),
                        },
                        { required: false, nullable: true, initial: null },
                    ),
                },
                { required: false, nullable: true, initial: null },
            ),

            // Effect/flavor text
            effectText: new fields.HTMLField({ required: false, blank: true }),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),

            // Choice tracking - records player's selections for grants.choices
            selectedChoices: new fields.ObjectField({
                required: true,
                initial: {},
                // Structure: { "choiceLabel": ["selected option 1", "selected option 2"] }
            }),

            // Active modifiers from choices (calculated in prepareDerivedData)
            activeModifiers: new fields.ArrayField(
                new fields.SchemaField({
                    source: new fields.StringField({ required: true }), // Which choice this came from
                    type: new fields.StringField({ required: true }), // characteristic/skill/talent/equipment
                    key: new fields.StringField({ required: true }),
                    value: new fields.NumberField({ required: false }),
                    itemUuid: new fields.StringField({ required: false, blank: true }), // For fetching item details
                    specialization: new fields.StringField({ required: false, blank: true }), // For talents with composite specs e.g. "Weapon Training (Chain)"
                }),
                { required: true, initial: [] },
            ),

            // Homebrew extensions (campaign-specific fields not in RAW)
            homebrew: new fields.SchemaField({
                throneGelt: new fields.StringField({ required: false, blank: true, initial: '' }),
                thrones: new fields.StringField({ required: false, blank: true, initial: '' }),
            }),

            // Roll results storage for interactive rolling
            rollResults: new fields.SchemaField({
                wounds: new fields.SchemaField({
                    formula: new fields.StringField({ required: false, blank: true }),
                    rolled: new fields.NumberField({ required: false, initial: null }),
                    breakdown: new fields.StringField({ required: false, blank: true }),
                    timestamp: new fields.NumberField({ required: false, initial: null }),
                }),
                fate: new fields.SchemaField({
                    formula: new fields.StringField({ required: false, blank: true }),
                    rolled: new fields.NumberField({ required: false, initial: null }),
                    breakdown: new fields.StringField({ required: false, blank: true }),
                    timestamp: new fields.NumberField({ required: false, initial: null }),
                }),
                thrones: new fields.SchemaField({
                    formula: new fields.StringField({ required: false, blank: true }),
                    rolled: new fields.NumberField({ required: false, initial: null }),
                    breakdown: new fields.StringField({ required: false, blank: true }),
                    timestamp: new fields.NumberField({ required: false, initial: null }),
                }),
            }),
        };
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get all positions this origin occupies (for multi-parent support).
     * Returns array of positions where this origin appears in the chart.
     * @type {number[]}
     */
    get allPositions(): number[] {
        return this.positions.length > 0 ? [...this.positions].sort((a, b) => a - b) : [4]; // Default to center position if not set
    }

    /**
     * Get the primary (first) position for this origin.
     * Used for card placement in the chart.
     * @type {number}
     */
    get primaryPosition(): number {
        return this.allPositions[0] || 4;
    }

    /**
     * Get the step label.
     * @type {string}
     */
    get stepLabel(): string {
        return originStepLabel(this.step);
    }

    /**
     * Is this an advanced (XP-costed) origin from an RT supplement?
     * @type {boolean}
     */
    get isAdvanced(): boolean {
        return this.isAdvancedOrigin || this.xpCost > 0;
    }

    /**
     * Get display string for XP cost.
     * @type {string}
     */
    get xpCostLabel(): string {
        return this.xpCost > 0 ? `${this.xpCost} XP` : '—';
    }

    /**
     * Does this origin have requirements?
     * @type {boolean}
     */
    get hasRequirements(): boolean {
        const reqs = this.requirements;
        return Boolean(reqs.text) || reqs.previousSteps.length > 0 || reqs.excludedSteps.length > 0;
    }

    /**
     * Does this origin have choices?
     * @type {boolean}
     */
    get hasChoices(): boolean {
        return this.grants.choices.length > 0;
    }

    /**
     * Get choices that still need selection.
     * @type {object[]}
     */
    get pendingChoices(): typeof this.grants.choices {
        return this.grants.choices.filter((choice) => {
            const selected = this.selectedChoices[choice.label];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: indexed access is `string[] | undefined` under main tsconfig, `string[]` under tsconfig.test.json (flag off); the guard satisfies both
            return (selected?.length ?? 0) < choice.count;
        });
    }

    /**
     * Check if all choices have been made.
     * @type {boolean}
     */
    get choicesComplete(): boolean {
        return this.pendingChoices.length === 0;
    }

    /**
     * Get the active modifiers derived from selected choices.
     * @type {object[]}
     */
    get derivedModifiers(): typeof this.activeModifiers {
        return this.activeModifiers;
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** @override */
    override prepareDerivedData(): void {
        super.prepareDerivedData();
        this._calculateActiveModifiers();
    }

    /**
     * Calculate active modifiers from selected choices.
     * This populates the activeModifiers array based on what the player has chosen.
     * @private
     */
    // eslint-disable-next-line complexity -- choice resolution spans fixed grants, generic choice synthesis, and specialization splitting; refactoring it is larger than this lint-focused change
    _calculateActiveModifiers(): void {
        const activeModifiers: Array<{ source: string; type: string; key: string; value: number | null; itemUuid: string | null; specialization?: string }> =
            [];

        /**
         * Composite picks land in selectedChoices as e.g. "Weapon Training (Chain)".
         * Split into base name + specialization so the granted talent on the actor
         * carries the player's chosen variant rather than the generic "(any)" item.
         */
        const splitComposite = (raw: string): { base: string; specialization?: string } => {
            const match = raw.match(/^(.+?)\s*\((.+)\)\s*$/);
            if (match === null) return { base: raw };
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: capture-group access is `string | undefined` under strict tsconfig, `string` under regular tsconfig; the fallback satisfies both
            const base = match[1] ?? raw;
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: see above
            const specialization = match[2] ?? '';
            return { base: base.trim(), specialization: specialization.trim() };
        };

        // Label disambiguation + scoped/legacy pick lookup is shared (#305); the
        // narrow `value ?? name` matcher stays inline here so the synthesized
        // active-modifier path is byte-identical.
        for (const { choice, choiceKey, selectedValues } of iterateResolvedChoices(this.grants.choices, this.selectedChoices)) {
            for (const selectedStr of selectedValues) {
                const option = choice.options.find((opt) => (opt.value ?? opt.name) === selectedStr);
                // When the option carries no explicit grants, synthesize an
                // activeModifier from the choice's declared type so picks like
                // "Sleight of Hand" on a generic skill choice or
                // "Weapon Training (Chain)" on a talent choice still attach to
                // the actor. The composite "(specialization)" suffix is
                // preserved in the key so downstream consumers can stamp the
                // specialization onto the granted item.
                if (option?.grants === undefined) {
                    const choiceType = typeof choice.type === 'string' ? choice.type : '';
                    if (choiceType === '') continue;
                    const parts = splitComposite(selectedStr);
                    const optionUuid = typeof option?.uuid === 'string' ? option.uuid : null;
                    const base = { source: choiceKey, type: choiceType, key: parts.base, value: null, itemUuid: optionUuid };
                    activeModifiers.push(parts.specialization === undefined ? base : { ...base, specialization: parts.specialization });
                    continue;
                }
                const grants = option.grants;

                // Extract characteristic modifiers
                if (grants.characteristics !== undefined) {
                    for (const [char, value] of Object.entries(grants.characteristics)) {
                        if (value !== 0) {
                            activeModifiers.push({
                                source: choiceKey,
                                type: 'characteristic',
                                key: char,
                                value,
                                itemUuid: null,
                            });
                        }
                    }
                }

                // Extract skill grants
                if (grants.skills !== undefined) {
                    for (const skill of grants.skills) {
                        activeModifiers.push({
                            source: choiceKey,
                            type: 'skill',
                            key: skill.name,
                            value: null,
                            itemUuid: null,
                        });
                    }
                }

                // Extract talent grants — split composite picks like
                // "Weapon Training (Chain)" so the spec lands on the actor item.
                if (grants.talents !== undefined) {
                    for (const talent of grants.talents) {
                        const parts = splitComposite(talent.name);
                        // If the talent name already carries a (spec), prefer that;
                        // otherwise fall back to splitting the option's selected
                        // value so picks like "Weapon Training" → "Weapon Training (Chain)"
                        // promoted via the dialog still record the spec.
                        const composite = parts.specialization !== undefined ? parts : splitComposite(selectedStr);
                        const base = { source: choiceKey, type: 'talent', key: composite.base, value: null, itemUuid: talent.uuid ?? null };
                        activeModifiers.push(composite.specialization === undefined ? base : { ...base, specialization: composite.specialization });
                    }
                }

                // Extract trait grants
                if (grants.traits !== undefined) {
                    for (const trait of grants.traits) {
                        activeModifiers.push({
                            source: choiceKey,
                            type: 'trait',
                            key: trait.name,
                            value: trait.level ?? null,
                            itemUuid: trait.uuid ?? null,
                        });
                    }
                }

                // Extract equipment grants
                if (grants.equipment !== undefined) {
                    for (const equip of grants.equipment) {
                        activeModifiers.push({
                            source: choiceKey,
                            type: 'equipment',
                            key: equip.name,
                            value: equip.quantity ?? null,
                            itemUuid: equip.uuid ?? null,
                        });
                    }
                }
            }
        }

        // Store the calculated modifiers
        // Note: This is safe because prepareDerivedData is called after the item is initialized
        // and we're just updating a derived field, not modifying source data
        if (JSON.stringify(this.activeModifiers) !== JSON.stringify(activeModifiers)) {
            this.activeModifiers = activeModifiers;
        }
    }

    /* -------------------------------------------- */
    /*  Data Migration                              */
    /* -------------------------------------------- */

    /**
     * Normalize origin path data shape.
     * @param {object} source  The source data
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry migration source is untyped legacy data
    static override _migrateData(source: Record<string, unknown>): void {
        super._migrateData(source);
    }

    /* -------------------------------------------- */
    /*  Data Cleaning                               */
    /* -------------------------------------------- */

    /**
     * Clean origin path data.
     * @param {object} source     The source data
     * @param {object} options    Additional options
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry _cleanData receives untyped legacy source
    static override _cleanData(source: Record<string, unknown> | undefined, options: DataModelV14.CleaningOptions): void {
        super._cleanData(source, options);
    }
}
