import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import { normalizeToArray } from '../shared/normalize-to-array.ts';

/** A Weapon Component's firing profile as the ship-weapon chat card shows it. */
export interface ShipWeaponCardProfile {
    typeLabel: string;
    locationLabel: string;
    strength: number;
    damage: string;
    crit: number;
    range: number;
}

/**
 * Data model for Ship Weapon items.
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 */
export default class ShipWeaponData extends ItemDataModel.mixin(DescriptionTemplate) {
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    declare weaponType: string;
    declare location: string;
    declare hullType: Set<string>;
    declare power: number;
    declare space: number;
    declare shipPoints: number;
    declare strength: number;
    declare damage: string;
    declare crit: number;
    declare range: number;
    declare special: Set<string>;
    declare availability: string;
    declare notes: string;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: true, blank: true }),

            // Weapon type
            weaponType: new fields.StringField({
                required: true,
                initial: 'macrobattery',
                choices: ['macrobattery', 'lance', 'nova-cannon', 'torpedo', 'bombardment-cannon', 'landing-bay', 'attack-craft'],
            }),

            // Firing arc/location
            location: new fields.StringField({
                required: true,
                initial: 'dorsal',
                choices: ['prow', 'dorsal', 'port', 'starboard', 'keel'],
            }),

            // Hull type restrictions
            hullType: new fields.SetField(new fields.StringField({ required: true }), { required: true, initial: new Set(['all']) }),

            // Resource requirements
            power: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            space: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            shipPoints: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // Weapon stats
            strength: new fields.NumberField({ required: true, initial: 1, min: 0, integer: true }),
            damage: new fields.StringField({ required: true, initial: '1d10' }),
            crit: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            range: new fields.NumberField({ required: true, initial: 5, min: 0 }),

            // Special qualities
            special: new fields.SetField(new fields.StringField({ required: true }), { required: true, initial: new Set() }),

            // Availability
            availability: new fields.StringField({
                required: true,
                initial: 'common',
            }),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),
        };
    }

    /* -------------------------------------------- */
    /*  Data Cleaning                               */
    /* -------------------------------------------- */

    /**
     * Clean ship weapon data.
     * @param {object} source     The source data
     * @param {object} options    Additional options
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry DataModel._cleanData receives raw source before schema validation; options is a Foundry framework type
    static override _cleanData(source: Record<string, unknown> | undefined, options: Record<string, unknown>): void {
        super._cleanData(source, options);
        // Convert SetFields to arrays before Foundry serializes (see normalize-to-array.ts).
        normalizeToArray(source, 'hullType', { stringMode: 'wrap' });
        normalizeToArray(source, 'special', { stringMode: 'split' });
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /** @override */
    get isRollable(): boolean {
        return true;
    }

    /**
     * Get the weapon type label.
     * @type {string}
     */
    get weaponTypeLabel(): string {
        return game.i18n.localize(
            `WH40K.ShipWeapon.Type.${this.weaponType
                .split('-')
                .map((s) => s.capitalize())
                .join('')}`,
        );
    }

    /**
     * Get the location label.
     * @type {string}
     */
    get locationLabel(): string {
        return game.i18n.localize(`WH40K.ShipLocation.${this.location.capitalize()}`);
    }

    /**
     * Get the damage string.
     * @type {string}
     */
    get damageLabel(): string {
        return this.crit > 0 ? game.i18n.format('WH40K.ShipWeapon.DamageWithCrit', { damage: this.damage, crit: String(this.crit) }) : this.damage;
    }

    /** The range in VUs, labelled. */
    get rangeLabel(): string {
        return game.i18n.format('WH40K.ShipWeapon.RangeVU', { range: String(this.range) });
    }

    /**
     * The weapon's firing profile as the ship-weapon chat card shows it: its
     * localized type and mounting plus the four stats the fire rules read.
     */
    get cardProfile(): ShipWeaponCardProfile {
        return {
            typeLabel: this.weaponTypeLabel,
            locationLabel: this.locationLabel,
            strength: this.strength,
            damage: this.damage,
            crit: this.crit,
            range: this.range,
        };
    }
}
