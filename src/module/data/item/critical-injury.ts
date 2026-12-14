import { CRIT_MOVEMENT_DIRECTIONS } from '../../rules/crit-movement.ts';
import { editableSeverities } from '../../rules/critical-injury-severity.ts';
import type { HitTestData } from '../../rules/hit-test.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import { hitTestSchemaFields } from '../shared/hit-test-field.ts';
import ModifiersTemplate from '../shared/modifiers-template.ts';

/** One severity of a Critical Damage row: its text, whether it is permanent, and the tests it demands (#769). */
interface CriticalInjuryEffect {
    text: string | null;
    permanent: boolean;
    tests: HitTestData[];
    /** How the row moves the struck creature (#767): '' formula and direction when it moves nothing. */
    movement: { formula: string; direction: string };
}

/**
 * Data model for Critical Injury items.
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 * @mixes ModifiersTemplate
 */
export default class CriticalInjuryData extends ItemDataModel.mixin(DescriptionTemplate, ModifiersTemplate) {
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    declare damageType: string;
    declare bodyPart: string;
    declare severity: number;
    declare effects: Record<string, CriticalInjuryEffect | undefined>;
    declare notes: string;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: true, blank: true }),

            // Damage type that caused this
            damageType: new fields.StringField({
                required: true,
                initial: 'impact',
                choices: ['impact', 'rending', 'explosive', 'energy'],
            }),

            // Body part affected
            bodyPart: new fields.StringField({
                required: true,
                initial: 'body',
                choices: ['head', 'arm', 'body', 'leg'],
            }),

            // Current severity level (1-10+)
            severity: new fields.NumberField({ required: true, initial: 1, min: 1, integer: true }),

            // Every severity level, keyed by its number: { "1": { text, permanent, tests, movement }, … }.
            // `tests` are the "test or …" clauses the row demands of the struck creature (#769),
            // rolled when the Critical Damage lands (rules/hit-test.ts).
            effects: new fields.TypedObjectField(
                new fields.SchemaField({
                    text: new fields.StringField({ required: false, blank: true, nullable: true, initial: '' }),
                    permanent: new fields.BooleanField({ required: false, initial: false }),
                    tests: new fields.ArrayField(new fields.SchemaField(hitTestSchemaFields())),
                    // "Flung 1d5 metres …" (#767): the distance dice, and straight away from the
                    // attack or along a scatter roll (rules/crit-movement.ts).
                    movement: new fields.SchemaField({
                        formula: new fields.StringField({ required: true, blank: true, initial: '' }),
                        direction: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', ...CRIT_MOVEMENT_DIRECTIONS] }),
                    }),
                }),
                { required: false, initial: {} },
            ),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),
        };
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Get the current effect text for the active severity level.
     * @type {string}
     */
    get currentEffect(): string {
        return this.effects[this.severity]?.text ?? '';
    }

    /**
     * Check if current severity is permanent.
     * @type {boolean}
     */
    get isPermanent(): boolean {
        return this.effects[this.severity]?.permanent ?? false;
    }

    /** The levels the sheet edits: every stored level, then the next one to add (#734). */
    get editableSeverities(): number[] {
        return editableSeverities(this.availableSeverities);
    }

    /**
     * Get all severity levels available (1-10 or custom).
     * Returns array of numbers.
     * @type {number[]}
     */
    get availableSeverities(): number[] {
        return Object.keys(this.effects)
            .map((k) => parseInt(k, 10))
            .sort((a, b) => a - b);
    }

    /**
     * Get the damage type label.
     * @type {string}
     */
    get damageTypeLabel(): string {
        const key = `WH40K.DamageType.${this.damageType.capitalize()}`;
        return game.i18n.has(key) ? game.i18n.localize(key) : this.damageType.capitalize();
    }

    /**
     * Get the body part label.
     * @type {string}
     */
    get bodyPartLabel(): string {
        const key = `WH40K.BodyPart.${this.bodyPart.capitalize()}`;
        return game.i18n.has(key) ? game.i18n.localize(key) : this.bodyPart.capitalize();
    }

    /**
     * Get the severity label.
     * @type {string}
     */
    get severityLabel(): string {
        const key = 'WH40K.CriticalInjury.Severity';
        const label = game.i18n.has(key) ? game.i18n.localize(key) : 'Severity';
        return `${label}: ${this.severity}`;
    }

    /**
     * Get icon for damage type.
     * @type {string}
     */
    get damageTypeIcon(): string {
        const icons: Record<string, string> = {
            impact: 'fa-hammer',
            rending: 'fa-cut',
            explosive: 'fa-bomb',
            energy: 'fa-bolt',
        };
        return icons[this.damageType] ?? 'fa-band-aid';
    }

    /**
     * Get icon for body part.
     * @type {string}
     */
    get bodyPartIcon(): string {
        const icons: Record<string, string> = {
            head: 'fa-head-side-brain',
            arm: 'fa-hand-paper',
            body: 'fa-user',
            leg: 'fa-shoe-prints',
        };
        return icons[this.bodyPart] ?? 'fa-user';
    }

    /**
     * Get CSS class for severity level.
     * @type {string}
     */
    get severityClass(): string {
        if (this.severity <= 3) return 'severity-minor';
        if (this.severity <= 6) return 'severity-moderate';
        if (this.severity <= 9) return 'severity-severe';
        return 'severity-fatal';
    }

    /**
     * Get full injury description (combines effect + notes).
     * @type {string}
     */
    get fullDescription(): string {
        let desc = this.currentEffect;
        if (this.notes !== '') {
            desc += desc !== '' ? `\n\n<strong>${game.i18n.localize('WH40K.Chat.Label.Notes')}</strong> ${this.notes}` : this.notes;
        }
        return desc;
    }
}
