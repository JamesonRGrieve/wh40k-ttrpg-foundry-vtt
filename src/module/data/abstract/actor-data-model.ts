import { flattenSourceLineVariants } from '../../utils/item-variant-utils.ts';
import SystemDataModel from './system-data-model.ts';

/**
 * Base data model for all Actor types in WH40K RPG.
 * Provides shared functionality and schema patterns for actors.
 *
 * Key features:
 * - metadata for actor type configuration
 * - prepareEmbeddedData() hook for item-dependent calculations
 * - getRollData() base for dice roll commands
 */
export default class ActorDataModel extends SystemDataModel {
    /**
     * Actor-specific metadata.
     * @type {ActorDataModelMetadata}
     */
    static override metadata = Object.freeze(
        foundry.utils.mergeObject(
            super.metadata,
            {
                supportsAdvancement: false,
            },
            { inplace: false },
        ),
    );

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /** @override */
    override get embeddedDescriptionKeyPath(): string {
        return 'bio.notes';
    }

    /* -------------------------------------------- */
    /*  Schema Definition                           */
    /* -------------------------------------------- */

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),
            // Variant linkage, the actor mirror of PhysicalItemTemplate's field
            // (see docs/pack-authoring.md "Actor atomization"): the Foundry UUID of
            // the unnamed class this named individual is a specific instance of
            // — '' when this actor IS that base class. Declared here rather than
            // per actor type so npc, vehicle, voidcraft and character share one
            // shape (Direction #3).
            //
            // Content already used this convention before the schema had a slot
            // for it, so `SchemaField.clean` was silently dropping it on every
            // affected document. Declaring the field stops the drop; it records
            // the relationship but does NOT yet inherit stats from the base —
            // resolution is unimplemented, so a variant still carries its own
            // values. Tracked in PROBLEMS.md P76.
            variantOf: new fields.StringField({ required: false, blank: true, initial: '' }),
            // Portrait pool (#567): extra portrait variants beyond the actor's
            // default `img`. Authored in the compendium _source; on spawn one is
            // chosen (at random, or the `pinned` one) and stamped onto the created
            // actor's img + token-bust frame. Each variant carries its own
            // tokenFrame because the circular bust is cropped per-image. Declared
            // HERE (the universal actor base), not on CommonTemplate — NPCData
            // extends HordeTemplate(ActorDataModel) and does NOT go through
            // CommonTemplate, so an NPC (the bestiary/reinforcement mobs this pool
            // exists for) would otherwise have `SchemaField.clean` silently drop
            // the field, exactly like variantOf above. Shared by all 7 systems.
            portraits: new fields.SchemaField({
                variants: new fields.ArrayField(
                    new fields.SchemaField({
                        img: new fields.StringField({ required: true, blank: false }),
                        tokenFrame: new fields.SchemaField({
                            cx: new fields.NumberField({ required: false, nullable: true, min: 0, max: 1, initial: null }),
                            cy: new fields.NumberField({ required: false, nullable: true, min: 0, max: 1, initial: null }),
                            zoom: new fields.NumberField({ required: false, nullable: true, min: 0, initial: null }),
                        }),
                    }),
                    { required: false, initial: [] },
                ),
                // Pin a specific index in the effective pool (0 = the default img);
                // null pins nothing, so spawn picks at random.
                pinned: new fields.NumberField({ required: false, nullable: true, integer: true, min: 0, initial: null }),
            }),
            // Physical footprint in metres (#582), authored in the compendium _source
            // for things that aren't a square (vehicles). A token of this actor is
            // sized W×H grid cells from it and the scene's grid distance; null falls
            // back to the square size-ladder footprint. Universal, like `portraits`.
            // (Not `dimensions`: voidcraft already use that name for prose size.)
            footprint: new fields.SchemaField({
                length: new fields.NumberField({ required: false, nullable: true, min: 0, initial: null }),
                width: new fields.NumberField({ required: false, nullable: true, min: 0, initial: null }),
            }),
        };
    }

    /** Physical footprint in metres; null dimensions fall back to the size ladder. */
    declare footprint: { length: number | null; width: number | null };

    /**
     * The UUID of the class actor this one is a named instance of, or `''`.
     */
    declare variantOf: string;

    /* -------------------------------------------- */
    /*  Migration                                   */
    /* -------------------------------------------- */

    /** @inheritdoc */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _migrateData receives untyped Foundry source before schema validation
    static override _migrateData(source: Record<string, unknown>, options?: DataModelV14.CleaningOptions): void {
        super._migrateData(source, options);
        // The actor mirror of ItemDataModel's flatten step: a homologated canonical
        // carrying per-line variant containers (e.g. `characteristics: { dw: {...},
        // dh2: {...} }`) must resolve to the world's active line, or Foundry strips
        // the unknown line keys and falls back to schema initials (the "all zeros"
        // blank). On-disk JSON is untouched — only the in-memory source is flattened.
        flattenSourceLineVariants(source);
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /**
     * Data preparation steps to perform after item data has been prepared,
     * but before active effects are applied.
     *
     * Override in subclasses to prepare data that depends on embedded items.
     */
    prepareEmbeddedData(): void {}

    /* -------------------------------------------- */
    /*  Roll Data                                   */
    /* -------------------------------------------- */

    /**
     * Prepare a data object which defines the data schema used by dice roll commands against this Actor.
     * @param {object} [options]
     * @param {boolean} [options.deterministic]  Whether to force deterministic values for data properties
     *                                           that could be either a die term or a flat term.
     * @returns {object}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: getRollData must spread `this` (TypeDataModel instance) into a plain object; no DataModel schema to narrow
    getRollData({ deterministic: _deterministic = false } = {}): Record<string, unknown> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: spreading TypeDataModel instance into plain object for dice roll formula resolution
        const data: Record<string, unknown> = { ...(this as unknown as Record<string, unknown>) };
        return data;
    }
}
