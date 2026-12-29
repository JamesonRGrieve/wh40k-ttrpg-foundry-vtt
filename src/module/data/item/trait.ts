import type { HostingSpec } from '../../rules/hosted-profile.ts';
import { RECOVERY_KINDS, type RecoveryField } from '../../rules/recovery.ts';
import { UNNATURAL_MODES, type UnnaturalMode } from '../../rules/unnatural-characteristic.ts';
import { firstSystemId } from '../../utils/chat-system-id.ts';
import { composeSpecializationName } from '../../utils/specialization-name.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import ModifiersTemplate from '../shared/modifiers-template.ts';
import RerollTemplate from '../shared/reroll-template.ts';

/**
 * Data model for Trait items.
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 * @mixes ModifiersTemplate
 * @mixes RerollTemplate
 */
export default class TraitData extends ItemDataModel.mixin(DescriptionTemplate, ModifiersTemplate, RerollTemplate) {
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    // From RerollTemplate (mixin static type does not surface it).
    declare reroll: {
        enabled: boolean;
        modifier: number;
        condition: 'failed' | 'success' | 'any';
        appliesTo: { mode: 'any' | 'types' | 'keys'; types: string[]; keys: string[] };
        frequency: 'at-will' | 'per-encounter' | 'per-session';
        uses: number;
        label: string;
    };
    declare category: string;
    declare requirements: string;
    declare benefit: string;
    declare level: number;
    declare notes: string;
    /**
     * SPEC philosophy (#261) for parameterized traits: "Unnatural Characteristic (X)"
     * is one base item whose `specialization` carries the characteristic (Strength,
     * Toughness, …). The base name never carries it; the display name composes once.
     * Per-actor instance state — preserved by the compendium resync.
     */
    declare specialization: string;
    /**
     * Fear (X) rating per the "Fear" rules — 0 = no fear test required,
     * 1–4 = test difficulty tiers, 5+ = roll on Shock table with the X
     * value as a modifier. Independent of `level` because some non-Fear
     * traits already use `level` for unrelated tiers.
     */
    declare fearRating: number;
    /**
     * The critical chart its bearer reads Critical damage on, in place of the
     * Critical Effects tables (#678) — a BC Daemon Engine reads the Daemon Engine
     * Critical Hit Chart (`daemon-engine`). Matches the `criticalChart` flag on
     * the line's roll tables. '' = the Critical Effects tables.
     */
    declare criticalChart: string;
    /** Lets its bearer enter a body and fight as it (#763); see `rules/hosted-profile.ts`. */
    declare hosting: HostingSpec;
    /** Raises the bonus of the characteristic its specialization names; see `rules/unnatural-characteristic.ts`. */
    declare unnatural: UnnaturalMode;
    /** Repairs its bearer in combat, by a test each round; see `rules/recovery.ts`. */
    declare recovery: RecoveryField;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: false, blank: true }),

            // Category/type of trait
            category: new fields.StringField({
                required: false,
                initial: 'general',
                blank: true,
            }),

            // Requirements (text description)
            requirements: new fields.StringField({
                required: false,
                initial: '',
                blank: true,
            }),

            // Benefit/effect description (HTML)
            benefit: new fields.HTMLField({
                required: false,
                initial: '',
                blank: true,
            }),

            // Level/rating (matching template.json)
            level: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),

            // Fear (X) — 0 disables, 1..4 triggers Fear test on encounter (RAW Fear 4 is the highest tier).
            fearRating: new fields.NumberField({ required: true, initial: 0, min: 0, max: 4, integer: true }),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),

            // SPEC philosophy carrier (e.g. "Strength" for Unnatural Characteristic (X))
            specialization: new fields.StringField({ required: false, blank: true, initial: '' }),

            // The critical chart its bearer reads Critical damage on instead of the
            // Critical Effects tables (BC Daemon Engine: `daemon-engine`); '' = none.
            criticalChart: new fields.StringField({ required: false, blank: true, initial: '' }),

            // Entering a host's body (#763): the tier taken while inside ('' = its own)
            // and the bearer's own weapons it can still use there.
            hosting: new fields.SchemaField({
                enabled: new fields.BooleanField({ required: true, initial: false }),
                tier: new fields.StringField({ required: true, blank: true, initial: '', choices: ['', 'troop', 'elite', 'master'] }),
                keptItems: new fields.ArrayField(new fields.StringField({ required: true, blank: false })),
            }),

            // Unnatural Characteristic: multiply the bonus (DH1/RT/DW) or add the rating (DH2/BC/OW).
            unnatural: new fields.StringField({ required: true, blank: true, initial: '', choices: [...UNNATURAL_MODES] }),

            // Regeneration (a living creature's turn-start test) or Reanimation (a downed one's each round).
            recovery: new fields.SchemaField({
                kind: new fields.StringField({ required: true, blank: true, initial: '', choices: [...RECOVERY_KINDS] }),
                characteristic: new fields.StringField({ required: true, blank: false, initial: 'toughness' }),
                modifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
                amount: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                hordeDivisor: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                giveUpDegrees: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
            }),
        };
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Does this trait have a level/rating?
     * @type {boolean}
     */
    get hasLevel(): boolean {
        return this.level > 0;
    }

    /**
     * Get the full name including level.
     * @type {string}
     */
    get fullName(): string {
        const parent = this.parent as { name?: string } | undefined;
        // SPEC philosophy: compose base + specialization once (e.g. "Unnatural
        // Characteristic (X)" + "Strength" -> "Unnatural Characteristic (Strength)").
        let name: string = composeSpecializationName(parent?.name ?? '', this.specialization);
        if (this.hasLevel) {
            name += ` (${this.level})`;
        }
        return name;
    }

    /**
     * Get category label.
     * @type {string}
     */
    get categoryLabel(): string {
        if (this.category === '') return game.i18n.localize('WH40K.TraitCategory.General');
        const key = `WH40K.TraitCategory.${this.category.capitalize()}`;
        const localized = game.i18n.localize(key);
        return localized === key ? this.category : localized;
    }

    /**
     * Is this a variable trait (name contains (X))?
     * @type {boolean}
     */
    get isVariable(): boolean {
        const parent = this.parent as { name?: string } | undefined;
        const name: string = parent?.name ?? '';
        return name.includes('(X)') || name.includes('(x)');
    }

    /* -------------------------------------------- */
    /*  Vocalization                                */
    /* -------------------------------------------- */

    /**
     * Post this trait to chat as a rich card.
     * @param {object} [options]  Additional options
     * @returns {Promise<ChatMessage>}
     */
    async toChat(options: { rollMode?: string } = {}): Promise<void> {
        const parent = this.parent as { id?: string; actor?: { system?: { gameSystem?: string } } | null } | undefined;
        // Prepare template data
        const templateData = {
            trait: parent,
            category: this.category,
            categoryLabel: this.categoryLabel,
            level: this.level,
            hasLevel: this.hasLevel,
            requirements: this.requirements,
            benefit: this.benefit,
            notes: this.notes,
            fullName: this.fullName,
            isVariable: this.isVariable,
            timestamp: new Date().toLocaleString(),
            _gameSystemId: firstSystemId(parent?.actor),
        };

        // Render chat template
        const content = await foundry.applications.handlebars.renderTemplate('systems/wh40k-rpg/templates/chat/trait-card.hbs', templateData);

        // Prepare chat message data
        const chatData = {
            user: game.user.id,
            speaker: ChatMessage.getSpeaker(),
            style: CONST.CHAT_MESSAGE_STYLES.OTHER,
            content: content,
            flags: {
                'wh40k-rpg': {
                    itemId: parent?.id,
                    itemType: 'trait',
                },
            },
        };

        // Apply roll mode
        const rollMode = (options.rollMode ?? '') !== '' ? (options.rollMode as string) : (game.settings.get('core', 'rollMode') as string);
        ChatMessage.applyRollMode(chatData, rollMode as Parameters<typeof ChatMessage.applyRollMode>[1]);

        // Create and return chat message
        await ChatMessage.create(chatData);
    }
}
