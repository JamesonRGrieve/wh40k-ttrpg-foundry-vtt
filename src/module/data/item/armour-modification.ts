import { ARMOUR_MOD_CATEGORIES, ARMOUR_MOD_LOCATIONS, type ArmourModCategory, type ArmourModLocation } from '../../rules/armour-modifications.ts';
import { formatSigned } from '../../utils/format.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import { normalizeNestedToArray, normalizeToArray } from '../shared/normalize-to-array.ts';
import PhysicalItemTemplate from '../shared/physical-item-template.ts';

/**
 * Data model for Armour Modification items.
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 * @mixes PhysicalItemTemplate
 */
export default class ArmourModificationData extends ItemDataModel.mixin(DescriptionTemplate, PhysicalItemTemplate) {
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    declare restrictions: { armourTypes: Set<string> };
    /** Upgrade, power-armour sub-system or customisation (#730; rules/armour-modifications.ts). */
    declare category: ArmourModCategory;
    declare modifiers: {
        armourPoints: number;
        maxAgility: number;
        weight: number;
        /** Sub-system slots this modification adds to the suit (Careful Maintenance: 2). */
        subsystemSlots: number;
        /** Armour points it adds at one location only (Enhanced Ceramite Plating: Body +2). */
        locations: Record<ArmourModLocation, number | null>;
    };
    declare addedProperties: Set<string>;
    declare removedProperties: Set<string>;
    declare effect: string;
    declare notes: string;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: true, blank: true }),

            // What armour types this can be applied to
            restrictions: new fields.SchemaField({
                armourTypes: new fields.SetField(new fields.StringField({ required: true }), { required: true, initial: new Set(['any']) }),
            }),

            // Which slot rule it follows when fitted (#730).
            category: new fields.StringField({ required: true, initial: 'upgrade', choices: [...ARMOUR_MOD_CATEGORIES] }),

            // Stat modifiers — allow null for items whose homologated source
            // data has no modifier set yet (would otherwise fail validation
            // on actor load and invalidate the parent actor).
            modifiers: new fields.SchemaField({
                armourPoints: new fields.NumberField({ required: false, initial: 0, nullable: true, integer: true }),
                maxAgility: new fields.NumberField({ required: false, initial: 0, nullable: true, integer: true }),
                weight: new fields.NumberField({ required: false, initial: 0, nullable: true }),
                subsystemSlots: new fields.NumberField({ required: false, initial: 0, nullable: true, integer: true }),
                locations: new fields.SchemaField(
                    Object.fromEntries(
                        ARMOUR_MOD_LOCATIONS.map((location) => [
                            location,
                            new fields.NumberField({ required: false, initial: null, nullable: true, integer: true }),
                        ]),
                    ),
                ),
            }),

            // Properties added
            addedProperties: new fields.SetField(new fields.StringField({ required: true }), { required: true, initial: new Set() }),

            // Properties removed
            removedProperties: new fields.SetField(new fields.StringField({ required: true }), { required: true, initial: new Set() }),

            // Effect description
            effect: new fields.HTMLField({ required: false }),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),
        };
    }

    /* -------------------------------------------- */
    /*  Data Cleaning                               */
    /* -------------------------------------------- */

    /**
     * Clean armour modification data.
     * @param {object} source     The source data
     * @param {DataModelV14.CleaningOptions} options    Additional options
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _cleanData receives untyped Foundry source data; Record<string,unknown> is the documented DataModel pattern
    static override _cleanData(source: Record<string, unknown> | undefined, options: DataModelV14.CleaningOptions): void {
        super._cleanData(source, options);
        // Convert SetFields to arrays for storage (see normalize-to-array.ts).
        normalizeNestedToArray(source, 'restrictions', 'armourTypes');
        normalizeToArray(source, 'addedProperties');
        normalizeToArray(source, 'removedProperties');
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get formatted restrictions label with localized type names.
     * @type {string}
     */
    get restrictionsLabelEnhanced(): string {
        const types = Array.from(this.restrictions.armourTypes);
        if (types.length === 0) return game.i18n.localize('WH40K.Modification.NoRestrictions');
        if (types.includes('any')) return game.i18n.localize('WH40K.Modification.AnyArmour');

        const labels = types.map((type) => {
            const wh40kConfig = CONFIG.wh40k as { armourTypes?: Record<string, { label: string }> } | undefined;
            const config = wh40kConfig?.armourTypes?.[type];
            return config !== undefined ? game.i18n.localize(config.label) : type;
        });

        return labels.join(', ');
    }

    /**
     * Has any non-zero modifiers?
     * @type {boolean}
     */
    get hasModifiers(): boolean {
        const mods = this.modifiers;
        return mods.armourPoints !== 0 || mods.maxAgility !== 0 || mods.weight !== 0;
    }

    /**
     * Get modifier summary for display.
     * @type {string}
     */
    get modifierSummary(): string {
        const parts: string[] = [];
        const mods = this.modifiers;

        if (mods.armourPoints !== 0) {
            parts.push(`AP ${formatSigned(mods.armourPoints)}`);
        }
        if (mods.maxAgility !== 0) {
            parts.push(`Ag ${formatSigned(mods.maxAgility)}`);
        }
        if (mods.weight !== 0) {
            parts.push(`${formatSigned(mods.weight)}kg`);
        }

        return parts.length ? parts.join(', ') : game.i18n.localize('WH40K.Modification.NoModifiers');
    }

    /**
     * Get properties summary.
     * @type {string}
     */
    get propertiesSummary(): string {
        const added = Array.from(this.addedProperties);
        const removed = Array.from(this.removedProperties);
        const parts: string[] = [];

        if (added.length) {
            parts.push(`+${added.length} ${game.i18n.localize('WH40K.Modification.Properties')}`);
        }
        if (removed.length) {
            parts.push(`-${removed.length} ${game.i18n.localize('WH40K.Modification.Properties')}`);
        }

        return parts.length ? parts.join(', ') : '';
    }

    /**
     * Get icon for modification type based on what it does.
     * @type {string}
     */
    get icon(): string {
        // Determine icon based on what this mod does
        if (this.modifiers.armourPoints > 0) return 'fa-shield-halved';
        if (this.restrictions.armourTypes.has('power')) return 'fa-bolt';
        if (this.addedProperties.has('sealed')) return 'fa-shield-virus';
        if (this.addedProperties.has('hexagrammic')) return 'fa-star-of-david';
        return 'fa-wrench';
    }
}
