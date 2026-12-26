/**
 * @file TalentEditorDialog - Dialog for editing complex talent fields
 *
 * Provides tabbed interface for editing:
 * - Prerequisites (text, characteristics, skills, talents)
 * - Modifiers (characteristics, skills, combat, resources, other)
 * - Situational modifiers (with conditions)
 * - Grants (skills, talents, traits, special abilities)
 */

import { characteristicAbbrev, characteristicLabel, combatLabel, resourceLabel } from '../../helpers/characteristic-labels.ts';
import type { ApplicationV2Ctor, FoundryApplicationApiLike } from '../api/application-types.ts';
import { formatSkillLabel } from './talent-display-data.ts';
import {
    addDraftRow,
    draftFromTalent,
    draftToUpdate,
    type FormValue,
    isDraftListKey,
    optionsWithStoredKeys,
    readFormIntoDraft,
    removeDraftRow,
    type TalentDraft,
    type TalentEditorSource,
} from './talent-editor-draft.ts';

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's applications namespace is not natively typed; narrow to the API surface we need
const applicationAPI = (foundry.applications as unknown as { api: FoundryApplicationApiLike & { ApplicationV2: ApplicationV2Ctor } }).api;
const { ApplicationV2, HandlebarsApplicationMixin } = applicationAPI;

/** Dialog window title localization key, hoisted so the DEFAULT_OPTIONS entry references an identifier. */
const DIALOG_TITLE = 'WH40K.Talent.EditorTitle';

/** Item shape consumed by this dialog. */
interface TalentEditorItem {
    name: string;
    system: TalentEditorSource;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document.update accepts a free-form nested update payload
    update: (data: Record<string, unknown>) => Promise<unknown>;
}

/** Select option pair. */
interface SelectOption {
    value: string;
    label: string;
}

/** A list's rows, by the template's `category` then `type`. */
type RowsOf<C extends string> = {
    [K in keyof TalentDraft['lists'] as K extends `${C}.${infer T}` ? T : never]: TalentDraft['lists'][K];
};

interface PreparedContext {
    item: TalentEditorItem;
    activeSection: string;
    prerequisites: RowsOf<'prerequisites'> & { text: string };
    modifiers: RowsOf<'modifiers'>;
    situational: RowsOf<'situational'>;
    grants: RowsOf<'grants'>;
    characteristicOptions: SelectOption[];
    skillOptions: SelectOption[];
    combatOptions: SelectOption[];
    resourceOptions: SelectOption[];
    trainingLevelOptions: SelectOption[];
    sections: { prerequisites: boolean; modifiers: boolean; situational: boolean; grants: boolean };
}

/**
 * Dialog for editing complex talent data fields.
 * @extends ApplicationV2
 */
export class TalentEditorDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    /* -------------------------------------------- */
    /*  Static Configuration                        */
    /* -------------------------------------------- */

    /** @override */
    static DEFAULT_OPTIONS = {
        id: 'talent-editor-dialog',
        classes: ['wh40k-rpg', 'dialog', 'talent-editor-dialog'],
        tag: 'form',
        form: {
            handler: TalentEditorDialog.#formHandler,
            closeOnSubmit: true,
        },
        actions: {
            addItem: TalentEditorDialog.#addItem,
            removeItem: TalentEditorDialog.#removeItem,
            switchSection: TalentEditorDialog.#switchSection,
        },
        position: {
            width: 700,
            height: 650,
        },
        window: {
            title: DIALOG_TITLE,
            icon: 'fa-solid fa-pen-ruler',
            resizable: true,
        },
    };

    /* -------------------------------------------- */

    /** @override */
    static PARTS = {
        form: {
            template: 'systems/wh40k-rpg/templates/dialogs/talent-editor-dialog.hbs',
            scrollable: ['[data-wh40k-hook="talent-editor-content"]'],
        },
    };

    /* -------------------------------------------- */
    /*  Instance Properties                         */
    /* -------------------------------------------- */

    /**
     * The item being edited.
     * @type {Item}
     */
    item: TalentEditorItem;

    /**
     * Current active section.
     * @type {string}
     */
    #activeSection = 'prerequisites';

    /** The working copy every row renders from; the item changes only on save. */
    #draft: TalentDraft;

    /* -------------------------------------------- */
    /*  Constructor                                 */
    /* -------------------------------------------- */

    // eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 constructor options are a free-form payload passed through to super
    constructor(options: Record<string, unknown> = {}) {
        super(options);
        this.item = options['item'] as TalentEditorItem;
        this.#draft = draftFromTalent(this.item.system);
        const initialSection = options['initialSection'];
        this.#activeSection = typeof initialSection === 'string' && initialSection !== '' ? initialSection : 'prerequisites';
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /** @override */
    override get title(): string {
        return game.i18n.format('WH40K.Dialog.TalentEditor.Title', { name: this.item.name });
    }

    /* -------------------------------------------- */
    /*  Rendering                                   */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line @typescript-eslint/require-await, no-restricted-syntax -- boundary: ApplicationV2 _prepareContext options is a framework-defined free-form payload
    override async _prepareContext(_options: Record<string, unknown>): Promise<PreparedContext> {
        const { text, lists } = this.#draft;
        return {
            item: this.item,
            activeSection: this.#activeSection,

            prerequisites: {
                text,
                characteristics: lists['prerequisites.characteristics'],
                skills: lists['prerequisites.skills'],
                talents: lists['prerequisites.talents'],
            },
            modifiers: {
                characteristics: lists['modifiers.characteristics'],
                skills: lists['modifiers.skills'],
                combat: lists['modifiers.combat'],
                resources: lists['modifiers.resources'],
                other: lists['modifiers.other'],
            },
            situational: {
                characteristics: lists['situational.characteristics'],
                skills: lists['situational.skills'],
                combat: lists['situational.combat'],
            },
            grants: {
                skills: lists['grants.skills'],
                talents: lists['grants.talents'],
                traits: lists['grants.traits'],
                specialAbilities: lists['grants.specialAbilities'],
            },

            characteristicOptions: optionsWithStoredKeys(
                this._getCharacteristicOptions(),
                [...lists['prerequisites.characteristics'], ...lists['modifiers.characteristics'], ...lists['situational.characteristics']],
                characteristicLabel,
            ),
            skillOptions: optionsWithStoredKeys(this._getSkillOptions(), [...lists['modifiers.skills'], ...lists['situational.skills']], formatSkillLabel),
            combatOptions: optionsWithStoredKeys(
                this._getCombatModifierOptions(),
                [...lists['modifiers.combat'], ...lists['situational.combat']],
                combatLabel,
            ),
            resourceOptions: optionsWithStoredKeys(this._getResourceOptions(), lists['modifiers.resources'], resourceLabel),
            trainingLevelOptions: this._getTrainingLevelOptions(),

            // Section states
            sections: {
                prerequisites: this.#activeSection === 'prerequisites',
                modifiers: this.#activeSection === 'modifiers',
                situational: this.#activeSection === 'situational',
                grants: this.#activeSection === 'grants',
            },
        };
    }

    /* -------------------------------------------- */
    /*  Option Generators                           */
    /* -------------------------------------------- */

    /**
     * Get characteristic select options.
     * @returns {object[]}
     * @protected
     */
    _getCharacteristicOptions(): { value: string; label: string }[] {
        // Built from CONFIG.wh40k.characteristics (single-sourced, langpack-backed) — #286.
        return Object.keys(CONFIG.wh40k.characteristics).map((key) => ({
            value: key,
            label: `${characteristicLabel(key)} (${characteristicAbbrev(key)})`,
        }));
    }

    /**
     * Get skill select options.
     * @returns {object[]}
     * @protected
     */
    _getSkillOptions(): { value: string; label: string }[] {
        const skills = [
            'acrobatics',
            'athletics',
            'awareness',
            'barter',
            'blather',
            'carouse',
            'charm',
            'chemUse',
            'ciphers',
            'climb',
            'command',
            'commerce',
            'commonLore',
            'concealment',
            'contortionist',
            'deceive',
            'demolition',
            'disguise',
            'dodge',
            'drive',
            'evaluate',
            'forbiddenLore',
            'gamble',
            'inquiry',
            'interrogation',
            'intimidate',
            'invocation',
            'lipReading',
            'literacy',
            'logic',
            'medicae',
            'navigation',
            'parry',
            'performer',
            'pilot',
            'psyniscience',
            'scholasticLore',
            'scrutiny',
            'search',
            'secretTongue',
            'security',
            'shadowing',
            'silentMove',
            'sleightOfHand',
            'speakLanguage',
            'stealth',
            'survival',
            'swim',
            'techUse',
            'tracking',
            'trade',
            'wrangling',
        ];
        return skills.map((s) => ({
            value: s,
            label: formatSkillLabel(s),
        }));
    }

    /**
     * Get combat modifier select options.
     * @returns {object[]}
     * @protected
     */
    _getCombatModifierOptions(): { value: string; label: string }[] {
        return [
            { value: 'attack', label: game.i18n.localize('WH40K.Combat.AttackBonus') },
            { value: 'damage', label: game.i18n.localize('WH40K.Combat.DamageBonus') },
            { value: 'penetration', label: game.i18n.localize('WH40K.Combat.Penetration') },
            { value: 'defense', label: game.i18n.localize('WH40K.Dialog.TalentEditor.DefenseBonus') },
            { value: 'initiative', label: game.i18n.localize('WH40K.Combat.Initiative') },
            { value: 'speed', label: game.i18n.localize('WH40K.Combat.MovementSpeed') },
        ];
    }

    /**
     * Get resource modifier select options.
     * @returns {object[]}
     * @protected
     */
    _getResourceOptions(): { value: string; label: string }[] {
        return [
            { value: 'wounds', label: game.i18n.localize('WH40K.Resource.Wounds') },
            { value: 'fate', label: game.i18n.localize('WH40K.Resource.FatePoints') },
            { value: 'insanity', label: game.i18n.localize('WH40K.Resource.InsanityThreshold') },
            { value: 'corruption', label: game.i18n.localize('WH40K.Resource.CorruptionThreshold') },
        ];
    }

    /**
     * Get training level options.
     * @returns {object[]}
     * @protected
     */
    _getTrainingLevelOptions(): { value: string; label: string }[] {
        return [
            { value: 'trained', label: game.i18n.localize('WH40K.Skills.Trained') },
            { value: 'plus10', label: game.i18n.localize('WH40K.Skills.Plus10') },
            { value: 'plus20', label: game.i18n.localize('WH40K.Skills.Plus20') },
        ];
    }

    /* -------------------------------------------- */
    /*  Action Handlers                             */
    /* -------------------------------------------- */

    /** Save the draft, with the form's last edits, to the talent. */
    static async #formHandler(
        this: TalentEditorDialog,
        _event: Event,
        _form: HTMLFormElement,
        formData: { object: Record<string, FormValue> },
    ): Promise<void> {
        readFormIntoDraft(this.#draft, formData.object);
        await this.item.update(draftToUpdate(this.#draft, this.item.system));
        ui.notifications.info(game.i18n.format('WH40K.Notify.Item.Updated', { item: this.item.name }));
    }

    /** Keep what is typed before a re-render replaces the inputs. */
    #keepEdits(): void {
        const { FormDataExtended } = foundry.applications.ux;
        // eslint-disable-next-line no-restricted-syntax -- boundary: FormDataExtended.object is Foundry's untyped flat payload; readFormIntoDraft coerces each value
        readFormIntoDraft(this.#draft, new FormDataExtended(this.element as HTMLFormElement).object as Record<string, FormValue>);
    }

    /** Add an empty row to the list the button names. */
    static async #addItem(this: TalentEditorDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = `${target.dataset['category'] ?? ''}.${target.dataset['type'] ?? ''}`;
        if (!isDraftListKey(key)) return;
        this.#keepEdits();
        addDraftRow(this.#draft, key);
        await this.render({ force: true });
    }

    /** Remove the row the button sits in. */
    static async #removeItem(this: TalentEditorDialog, _event: Event, target: HTMLElement): Promise<void> {
        const list = target.closest<HTMLElement>('[data-category][data-type]');
        const key = `${list?.dataset['category'] ?? ''}.${list?.dataset['type'] ?? ''}`;
        if (list === null || !isDraftListKey(key)) return;
        this.#keepEdits();
        removeDraftRow(
            this.#draft,
            key,
            [...list.children].findIndex((row) => row.contains(target)),
        );
        await this.render({ force: true });
    }

    /** Open another tab. */
    static async #switchSection(this: TalentEditorDialog, _event: Event, target: HTMLElement): Promise<void> {
        const section = target.dataset['section'];
        if (section === undefined || section === '') return;

        this.#keepEdits();
        this.#activeSection = section;
        await this.render({ force: true });
    }
}
