/**
 * @file WeaponSheet - ApplicationV2 sheet for weapon items
 */

import { ReloadActionManager } from '../../actions/reload-action-manager.ts';
import { weaponModificationRulesFor } from '../../config/game-systems/index.ts';
import type { AvailabilityConfig, LabelConfig, LabelAbbreviationConfig, LabelModifierConfig } from '../../config.ts';
import type { default as WeaponData } from '../../data/item/weapon.ts';
import type { WH40KItem } from '../../documents/item.ts';
import { t } from '../../i18n/t.ts';
import { applyRollModeWhispers } from '../../rolls/roll-helpers.ts';
import { promptItemChoice } from '../../rolls/skill-use-picker.ts';
import { damageFormulaParts } from '../../rules/damage-formula-parts.ts';
import { DEFAULT_HIT_LOCATION } from '../../rules/hit-locations.ts';
import { consumeRounds } from '../../rules/magazine.ts';
import { wielderStrengthBonus } from '../../rules/strength-bonus-damage.ts';
import {
    cacheModificationModifiers,
    MODIFICATION_BLOCKER_KEYS,
    modificationBlocker,
    modificationEffectLines,
    modificationEntry,
    modificationFields,
    type ModificationModifiersSource,
    type ModificationSource,
} from '../../rules/weapon-modification.ts';
import {
    isOwnQuality,
    qualityIconLookup,
    type QualityIndexEntry,
    type QualityPickerOption,
    qualityPickerOptions,
    weaponQualityId,
} from '../../rules/weapon-quality-edit.ts';
import { weaponQualityLabel } from '../../rules/weapon-quality-payloads.ts';
import type { WH40KItemDocument } from '../../types/global.d.ts';
import { firstSystemId } from '../../utils/chat-system-id.ts';
import { lineCategoryPack } from '../../utils/line-packs.ts';
import { parseQualityLevel } from '../../utils/quality-id.ts';
import { type OwnedEditGate, WH40KSettings } from '../../wh40k-rpg-settings.ts';
import SetFieldActionsMixin from '../api/set-field-actions-mixin.ts';
import { prepareQualityTooltipData } from '../components/wh40k-tooltip.ts';
import ClipBuilderDialog from '../dialogs/clip-builder-dialog.ts';
import ConfirmationDialog from '../dialogs/confirmation-dialog.ts';
import ContainerItemSheet from './container-item-sheet.ts';
import { isDroppedQuality } from './dropped-quality.ts';
import { WEAPON_EXTRA_LAYOUT } from './schema-sheet-layouts.ts';

/** Weapon item document narrowed to its DataModel. */
type WeaponItem = WH40KItemDocument & { system: WeaponData };

/** One of the world's compendium packs, as `game.packs` yields it. */
type CompendiumPack = typeof game.packs extends Iterable<infer P> ? P : never;

/** Speculative drag-preview payload available from the dragenter event (browser security limits us to types only). */
interface DragPreview {
    type: string;
}

/** The actor surface the personal-modification actions call (#136); implemented by the character document. */
interface ModificationFitter {
    rollFitWeaponModification: (weaponId: string, partsId: string) => Promise<void>;
    rollRemoveWeaponModification: (weaponId: string, modificationUuid: string) => Promise<void>;
}

/** Whether the owning actor can roll a personal fitting (characters can; NPCs and craft cannot). */
function isModificationFitter(actor: object): actor is ModificationFitter {
    return 'rollFitWeaponModification' in actor && 'rollRemoveWeaponModification' in actor;
}

/** Shape we read from an ammunition item; matches WeaponData.loadAmmo's parameter. */
interface AmmunitionItem {
    type: string;
    name: string;
    uuid: string;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document.update accepts an open data payload
    update: (data: Record<string, unknown>) => Promise<unknown>;
    system: {
        clipModifier?: number;
        quantity?: number;
        modifiers?: { damage?: number; penetration?: number; range?: number };
        addedQualities?: Set<string>;
        removedQualities?: Set<string>;
        weaponTypes?: Set<string>;
    };
}

// eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 context map is heterogeneous and consumed by Handlebars
interface WeaponSheetContext extends Record<string, unknown> {
    system: WeaponData;
    CONFIG: typeof CONFIG;
    weaponClasses: Record<string, LabelConfig>;
    weaponTypes: Record<string, LabelConfig>;
    damageTypes: Record<string, LabelAbbreviationConfig>;
    availabilities: Record<string, AvailabilityConfig>;
    craftsmanships: Record<string, LabelModifierConfig>;
    reloadTimes: Record<string, { label: string }>;
    bodyCollapsed: boolean;
    /** `removable`: the weapon's own quality, not one from craftsmanship, ammunition or a mode (#745). */
    qualitiesArray: Array<{ identifier: string; label: string; description: string; level: number | null; img: string; removable: boolean }>;
    /** The line's weapon qualities offered by the edit-mode picker (#745); empty outside edit mode. */
    qualityOptions: QualityPickerOption[];
    prepareQualityTooltip: (identifier: string, level?: number | null) => string;
    effectiveDamageLabel: string;
    /** The penetration tile's value: the weapon's own, or its range bands' (#614). */
    penetrationLabel: string;
    effectiveToHit: number;
    effectiveWeight: number;
    magazineBuildingEnabled: boolean;
}

/** The sheet's height with its details folded away: every stat tile and the Show Details button fit. */
const COLLAPSED_HEIGHT = 450;
/** The sheet's height with its details open. */
const EXPANDED_HEIGHT = 700;

/**
 * Sheet for weapon items with support for weapon modifications and ammunition.
 * Redesigned as a single-page layout with FAB action buttons.
 */
export default class WeaponSheet extends SetFieldActionsMixin(ContainerItemSheet<WeaponItem>) {
    /** Stored fields the template lacks, edited through the shared schema rows (#732). */
    static override SCHEMA_LAYOUT = WEAPON_EXTRA_LAYOUT;

    /**
     * Editing a weapon **owned by a character** is a direct-edit bypass of the
     * sanctioned path (compendium import), so it requires the "Freeform Item
     * Editing" world setting (#571). Authoring a world / compendium weapon is
     * unaffected.
     */
    static override OWNED_EDIT_GATE: OwnedEditGate = 'freeformItems';

    /** Show Details, section collapse and opening a quality or modification stay usable on a locked weapon (#629). */
    static override VIEW_ONLY_ACTIONS: readonly string[] = ['toggleBody', 'toggleSection', 'openQuality', 'viewModification'];

    /** @override */
    static override DEFAULT_OPTIONS = {
        ...ContainerItemSheet.DEFAULT_OPTIONS,
        classes: ['wh40k-rpg', 'sheet', 'item', 'weapon', 'wh40k-weapon-sheet-v3'],
        actions: {
            ...ContainerItemSheet.DEFAULT_OPTIONS.actions,
            reload: WeaponSheet.#onReload,
            buildClip: WeaponSheet.#buildClip,
            addModification: WeaponSheet.#onAddModification,
            rollAttack: WeaponSheet.#rollAttack,
            rollDamage: WeaponSheet.#rollDamage,
            expendAmmo: WeaponSheet.#expendAmmo,
            openQuality: WeaponSheet.#openQuality,
            addQuality: WeaponSheet.#addQuality,
            removeQuality: WeaponSheet.#removeQuality,
            nestedItemEdit: WeaponSheet.#nestedItemEdit,
            nestedItemDelete: WeaponSheet.#nestedItemDelete,
            toggleModificationActive: WeaponSheet.#toggleModificationActive,
            toggleActivation: WeaponSheet.#toggleActivation,
            viewModification: WeaponSheet.#viewModification,
            customiseModification: WeaponSheet.#customiseModification,
            revertModification: WeaponSheet.#revertModification,
            removeModification: WeaponSheet.#removeModification,
            fitModification: WeaponSheet.#fitModification,
            unfitModification: WeaponSheet.#unfitModification,
            loadAmmo: WeaponSheet.#loadAmmo,
            ejectAmmo: WeaponSheet.#ejectAmmo,
            clearJam: WeaponSheet.#clearJam,
            toggleFab: WeaponSheet.#toggleFab,
            toggleSection: WeaponSheet.#toggleSection,
            toggleBody: WeaponSheet.#toggleBody,
        },
        position: {
            width: 500,
            height: COLLAPSED_HEIGHT,
        },
        window: {
            resizable: true,
            icon: 'fa-solid fa-gun',
        },
    } satisfies typeof ContainerItemSheet.DEFAULT_OPTIONS & Partial<ApplicationV2Config.DefaultOptions>;

    /* -------------------------------------------- */

    /** @override */
    static override PARTS = {
        sheet: {
            template: 'systems/wh40k-rpg/templates/item/item-weapon-sheet.hbs',
            scrollable: ['.wh40k-weapon-body'],
        },
    };

    /* -------------------------------------------- */

    /**
     * Track collapsed sections state.
     * @type {Set<string>}
     */
    readonly #collapsedSections = new Set<string>();

    /**
     * Track FAB expanded state.
     * @type {boolean}
     */
    #fabExpanded = false;

    /**
     * Track body collapsed state (starts collapsed by default).
     * @type {boolean}
     */
    #bodyCollapsed = true;

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /**
     * Prepare weapon quality tooltip data.
     * @param {string} identifier
     * @param {number|null} level
     * @returns {string}
     */
    prepareQualityTooltip(identifier: string, level: number | null = null): string {
        return prepareQualityTooltipData(identifier, level);
    }

    /* -------------------------------------------- */
    /*  Rendering                                   */
    /* -------------------------------------------- */

    /** @override */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<WeaponSheetContext> {
        const context = (await super._prepareContext(options)) as WeaponSheetContext;
        const system = this.item.system;
        context.system = system;

        // Add CONFIG reference for templates - ensure dropdown options are available
        context.CONFIG = CONFIG;

        // Explicitly pass dropdown options for selectOptions helper
        // Use CONFIG.wh40k which is the registered config object
        context.weaponClasses = CONFIG.wh40k.weaponClasses;
        context.weaponTypes = CONFIG.wh40k.weaponTypes;
        context.damageTypes = CONFIG.wh40k.damageTypes;
        context.availabilities = CONFIG.wh40k.availabilities;
        context.craftsmanships = CONFIG.wh40k.craftsmanships;
        context.reloadTimes = {
            '-': { label: '—' },
            'free': { label: game.i18n.localize('WH40K.Reload.Free') },
            'half': { label: game.i18n.localize('WH40K.Reload.Half') },
            'full': { label: game.i18n.localize('WH40K.Reload.Full') },
            '2-full': { label: game.i18n.localize('WH40K.Reload.2Full') },
            '3-full': { label: game.i18n.localize('WH40K.Reload.3Full') },
        };

        // Body collapse state - start collapsed by default
        context.bodyCollapsed = this.#bodyCollapsed;
        context.magazineBuildingEnabled = WH40KSettings.isMagazineBuildingEnabled();

        // The quality badges carry each quality's compendium art; the edit-mode picker
        // lists the same index (#745).
        const qualityEntries = await this.#lineQualityEntries();
        const qualityIcon = qualityIconLookup(qualityEntries);
        context.qualitiesArray = Array.from(system.effectiveSpecial).map((q: string) => {
            const { level } = parseQualityLevel(q);

            // Get localized label using CONFIG helper (CONFIG.wh40k not CONFIG.wh40k)
            const label = CONFIG.wh40k.getQualityLabel(q, level);

            // Get definition for description
            const def = CONFIG.wh40k.getQualityDefinition(q);

            return {
                identifier: q,
                label,
                description: def?.description ?? '',
                level,
                img: qualityIcon(q),
                removable: isOwnQuality(system.special, q),
            };
        });
        context.qualityOptions = this.inEditMode ? qualityPickerOptions(qualityEntries) : [];

        // Bind prepareQualityTooltip helper for template
        context.prepareQualityTooltip = this.prepareQualityTooltip.bind(this);

        // Add effective* getters to context for easy template access
        context.effectiveDamageLabel = system.effectiveDamageFormula !== '' ? system.effectiveDamageFormula : system.damageLabel;
        context.penetrationLabel = system.penetrationLabel;
        context.effectiveToHit = system.effectiveToHit;
        context.effectiveWeight = system.effectiveWeight;
        // A weapon that deals no damage (#601) shows the book's dash, not a blank.
        const fullDamageFormula = system.dealsDamage ? system.fullDamageFormula : system.damageLabel;
        // The formula in parts that may each start a line, so "1d10+2+SB" breaks before a "+".
        context['damageFormulaParts'] = damageFormulaParts(fullDamageFormula);
        // A range-band list ("1d10+9 E / 3d10+9 E / …") needs a wide tile once Attack leads.
        context['damageHasBands'] = fullDamageFormula.includes(' / ');

        // Prepare modifications data for display
        // Each shows the values this weapon applies: its own once edited here, else the modification's.
        context['modificationsData'] = system.modifications.map((mod, index) => {
            const applied = system._fittedModifiers.at(index) ?? cacheModificationModifiers(mod.cachedModifiers);
            return {
                index,
                uuid: mod.uuid,
                name: mod.name,
                active: mod.active,
                own: mod.own,
                cachedModifiers: applied,
                fields: modificationFields(applied),
                effects: this._getModificationEffects({ cachedModifiers: applied }),
                hasEffects: this._hasModificationEffects({ cachedModifiers: applied }),
                category: mod.category !== '' ? mod.category : 'accessory',
                categoryIcon: this._getModificationCategoryIcon(mod.category),
            };
        });

        // Check if weapon has any modifications affecting stats
        context['hasModificationEffects'] = Object.values(system._modificationModifiers).some((v) => v !== 0);

        // Personal fitting / removal (#136): offered on a character's own weapon when its line prints the test.
        const owner = this.item.actor;
        const fittingRules = owner !== null && this.isEditable && isModificationFitter(owner) ? weaponModificationRulesFor(owner.system.gameSystem) : null;
        context['personalModification'] = fittingRules === null ? null : { canRemove: fittingRules.removalSkill !== null };

        // Loaded ammunition data
        context['hasLoadedAmmo'] = system.hasLoadedAmmo;
        context['loadedAmmoLabel'] = system.loadedAmmoLabel;
        const loadedAmmo = system.loadedAmmo;
        if (system.hasLoadedAmmo && loadedAmmo !== undefined) {
            context['loadedAmmoData'] = {
                name: loadedAmmo.name,
                uuid: loadedAmmo.uuid,
                modifiers: loadedAmmo.modifiers,
                addedQualities: Array.from(loadedAmmo.addedQualities),
                removedQualities: Array.from(loadedAmmo.removedQualities),
            };
        }

        // Convenience flags
        context['hasActions'] = this.isEditable && this.item.actor !== null;

        // Jam state (#411) — surfaces the Clear Jam control when the weapon is jammed.
        context['isJammed'] = system.isJammed;

        // FAB state
        context['fabExpanded'] = this.#fabExpanded;

        // Collapsed sections state
        context['collapsedSections'] = Object.fromEntries(
            ['combat', 'ranged', 'ammunition', 'acquisition', 'description', 'modifications'].map((s) => [s, this.#collapsedSections.has(s)]),
        );

        return context;
    }

    /* -------------------------------------------- */

    /** @override */
    override async _onRender(context: HandlebarsContext, options: ApplicationV2Config.RenderOptions): Promise<void> {
        await super._onRender(context, options);

        // Set up drag-and-drop visual feedback
        this._setupDragDropFeedback();

        // Iconic stat hover: burst-pulse on __shape
        this.element.querySelectorAll<HTMLElement>('.wh40k-iconic-stat').forEach((stat) => {
            stat.addEventListener('mouseenter', () => {
                const shape = stat.querySelector<HTMLElement>('.wh40k-iconic-stat__shape');
                if (!shape) return;
                shape.classList.remove('tw-animate-burst-pulse');
                void shape.offsetWidth;
                shape.classList.add('tw-animate-burst-pulse');
                shape.addEventListener('animationend', () => shape.classList.remove('tw-animate-burst-pulse'), { once: true });
            });
        });
    }

    /* -------------------------------------------- */

    /**
     * Set up drag-and-drop visual feedback for modification drop zones.
     * @protected
     */
    _setupDragDropFeedback(): void {
        const dropZones = this.element.querySelectorAll('[data-drop-zone="modifications"]');
        if (dropZones.length === 0) return;

        dropZones.forEach((zone) => {
            // Drag enter
            zone.addEventListener('dragenter', (event) => {
                event.preventDefault();
                event.stopPropagation();

                // Try to get the dragged item data
                const dragData = this._getDragData(event);
                if (dragData === null) return;

                // Check if it's a valid modification
                const isValid = this._isValidModificationDrop(dragData);
                zone.classList.add(isValid ? 'drag-over' : 'drag-invalid');
            });

            // Drag over (required to allow drop)
            zone.addEventListener('dragover', (event) => {
                event.preventDefault();
                event.stopPropagation();
            });

            // Drag leave
            zone.addEventListener('dragleave', (event) => {
                event.preventDefault();
                event.stopPropagation();

                // Only remove highlight if leaving the drop zone entirely
                if (!zone.contains((event as MouseEvent).relatedTarget as Node | null)) {
                    zone.classList.remove('drag-over', 'drag-invalid');
                }
            });

            // Drop
            zone.addEventListener('drop', (event) => {
                event.preventDefault();
                event.stopPropagation();
                zone.classList.remove('drag-over', 'drag-invalid');
            });
        });
    }

    /* -------------------------------------------- */

    /**
     * Get drag data from a drag event.
     * @param {DragEvent} event - The drag event
     * @returns {object|null} - The drag data or null
     * @private
     */
    _getDragData(event: Event): DragPreview | null {
        try {
            // Check if dataTransfer has the data
            const types = (event as DragEvent).dataTransfer?.types ?? [];
            if (!types.includes('text/plain')) return null;

            // For dragenter, we can't access the data due to browser security
            // We'll have to make assumptions based on the drag source
            return { type: 'unknown' };
        } catch {
            return null;
        }
    }

    /* -------------------------------------------- */

    /**
     * Check if a dragged item is a valid modification for this weapon.
     * @param {object} dragData - The drag data
     * @returns {Promise<boolean>}
     * @private
     */
    _isValidModificationDrop(_dragData: DragPreview): boolean {
        // Since we can't access the full data in dragenter due to browser security,
        // we'll optimistically assume it's valid and do full validation on drop
        // This is a UX limitation we have to accept
        return true;
    }

    /* -------------------------------------------- */

    /** @override */
    override _canAddItem(item: WH40KItem): boolean {
        if (!super._canAddItem(item)) return false;

        // Each modification can only be added once
        if (this.item.items.some((i) => i.name === item.name)) {
            ui.notifications.info(game.i18n.format('WH40K.WeaponSheet.OnlyOneOfItem', { name: item.name }));
            return false;
        }

        // Only one ammo type can be loaded
        if (item.type === 'ammunition' && this.item.items.some((i) => i.type === 'ammunition')) {
            ui.notifications.info(game.i18n.localize('WH40K.WeaponSheet.OnlyOneAmmoType'));
            return false;
        }

        return true;
    }

    /* -------------------------------------------- */

    /**
     * Get a list of modification effects for display.
     * @param {object} mod - Modification data object
     * @returns {string[]} - Array of effect descriptions
     * @private
     */
    _getModificationEffects(mod: { cachedModifiers: ModificationModifiersSource }): string[] {
        return modificationEffectLines(mod.cachedModifiers).map((line) =>
            game.i18n.format(line.key, { value: line.quality === true ? weaponQualityLabel(line.value) : line.value }),
        );
    }

    /* -------------------------------------------- */

    /**
     * Check if a modification has any effects.
     * @param {object} mod - Modification data object
     * @returns {boolean}
     * @private
     */
    _hasModificationEffects(mod: { cachedModifiers: ModificationModifiersSource }): boolean {
        return modificationEffectLines(mod.cachedModifiers).length > 0;
    }

    /**
     * Get the icon class for a modification category.
     * @param {string} category - Modification category
     * @returns {string} - Font Awesome icon class
     * @private
     */
    _getModificationCategoryIcon(category: string): string {
        const icons: Record<string, string> = {
            sight: 'fa-crosshairs',
            barrel: 'fa-gun',
            stock: 'fa-wrench',
            magazine: 'fa-database',
            accessory: 'fa-cog',
            other: 'fa-tools',
        };
        return icons[category] ?? 'fa-cog';
    }

    /* -------------------------------------------- */
    /*  Action Handlers                             */
    /* -------------------------------------------- */

    /**
     * Roll weapon attack.
     * @this {WeaponSheet}
     * @param {PointerEvent} event         Triggering click event.
     * @param {HTMLButtonElement} target  Button that was clicked.
     */
    static async #rollAttack(this: WeaponSheet, _event: PointerEvent, _target: HTMLButtonElement): Promise<void> {
        const actor = this.item.actor;
        if (actor === null) {
            ui.notifications.warn(game.i18n.localize('WH40K.WeaponSheet.MustBeOnActor'));
            return;
        }

        const id = this.item.id;
        if (id !== null) await actor.rollItem(id);
    }

    /* -------------------------------------------- */

    /**
     * Roll weapon damage.
     * @this {WeaponSheet}
     * @param {PointerEvent} event         Triggering click event.
     * @param {HTMLButtonElement} target  Button that was clicked.
     */
    static async #rollDamage(this: WeaponSheet, _event: PointerEvent, _target: HTMLButtonElement): Promise<void> {
        const actor = this.item.actor;
        if (actor === null) {
            ui.notifications.warn(game.i18n.localize('WH40K.WeaponSheet.MustBeOnActor'));
            return;
        }

        const weapon = this.item;
        const weaponSystem = weapon.system;
        if (!weaponSystem.dealsDamage) {
            ui.notifications.info(t('WH40K.Weapon.NoDamageNotice', { name: weapon.name }));
            return;
        }
        // A range band, table draw or borrowed weapon needs the attack to resolve it (#608).
        if (weaponSystem.hasContextualDamage) {
            ui.notifications.info(t('WH40K.Weapon.ContextualDamageNotice', { name: weapon.name }));
            return;
        }
        const formula = weaponSystem.effectiveDamageFormula;
        const damageRoll = await new Roll(formula).evaluate();
        // Melee and thrown (non-grenade) damage adds the wielder's Strength Bonus, as the
        // tile's "+SB" says and as the attack does (#744). It shows as its own row.
        const strengthBonus = weaponSystem.addsStrengthBonus ? wielderStrengthBonus(actor.getCharacteristicFuzzy('Strength')) : 0;
        const modifiers: Record<string, number> = strengthBonus !== 0 ? { 'strength bonus': strengthBonus } : {};

        const hit = {
            location: DEFAULT_HIT_LOCATION,
            damageRoll: { formula: damageRoll.formula, result: damageRoll.result },
            totalDamage: damageRoll.total + strengthBonus,
            damageType: weaponSystem.damage.type,
            totalPenetration: weaponSystem.effectivePenetration,
            modifiers,
            effects: [],
            righteousFury: [],
        };

        const templateData = {
            _gameSystemId: firstSystemId(actor),
            weaponName: weapon.name,
            hits: [hit],
            targetActor: null,
        };

        const template = 'systems/wh40k-rpg/templates/chat/damage-roll-chat.hbs';
        const html = await foundry.applications.handlebars.renderTemplate(template, templateData);
        // eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.create accepts an open data payload; applyRollModeWhispers mutates the same record
        const chatData: Record<string, unknown> = {
            user: game.user.id,
            speaker: ChatMessage.getSpeaker({ actor: actor }),
            rollMode: game.settings.get('core', 'rollMode'),
            content: html,
            rolls: [damageRoll],
        };
        applyRollModeWhispers(chatData);
        await ChatMessage.create(chatData);
    }

    /* -------------------------------------------- */

    /**
     * Expend one round of ammunition.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #expendAmmo(this: WeaponSheet, _event: Event, _target: HTMLElement): Promise<void> {
        const system = this.item.system;

        // Check if weapon uses ammo
        if (!system.usesAmmo) {
            ui.notifications.warn(game.i18n.localize('WH40K.WeaponSheet.DoesNotUseAmmo'));
            return;
        }

        // Check if there's ammo to spend
        if (system.clip.value <= 0) {
            ui.notifications.warn(game.i18n.format('WH40K.WeaponSheet.OutOfAmmo', { name: this.item.name }));
            return;
        }

        // Decrement ammo by 1 (and consume the chambered round from the magazine, #ammo-system).
        const newValue = system.clip.value - 1;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Item.update accepts a loose document payload
        const update: Record<string, unknown> = { 'system.clip.value': newValue };
        if (system.clip.magazine.length > 0) update['system.clip.magazine'] = consumeRounds(system.clip.magazine, 1).magazine;
        await this.item.update(update);

        // Show feedback
        if (newValue === 0) {
            ui.notifications.warn(game.i18n.format('WH40K.WeaponSheet.NowEmpty', { name: this.item.name }));
        }
    }

    /* -------------------------------------------- */

    /**
     * Open a weapon quality compendium entry.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #openQuality(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        const identifier = target.dataset['identifier'];
        if (identifier === undefined || identifier === '') return;

        const pack = this.#lineQualityPack();
        if (pack === undefined) {
            ui.notifications.warn(game.i18n.localize('WH40K.WeaponSheet.QualitiesCompendiumMissing'));
            return;
        }

        // Search for the quality by identifier
        const index = await pack.getIndex();
        const baseId = identifier.replace(/-\d+$/, '').replace(/-x$/i, '');
        const qualityEntry = index.find((e) => (e.name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-') === baseId);

        if (qualityEntry !== undefined) {
            // Open the quality sheet
            // eslint-disable-next-line no-restricted-syntax -- boundary: CompendiumCollection.getDocument returns a broad Document union; we only need the sheet handle
            const quality = (await pack.getDocument(qualityEntry._id)) as { sheet?: { render: (force: boolean) => unknown } | null } | null;
            if (quality?.sheet !== undefined && quality.sheet !== null) {
                void quality.sheet.render(true);
            }
        } else {
            // Fallback: show tooltip from CONFIG
            const def = CONFIG.wh40k.getQualityDefinition(identifier);
            if (def !== null) {
                const label = game.i18n.localize(def.label);
                const description = game.i18n.localize(def.description);
                ui.notifications.info(game.i18n.format('WH40K.WeaponSheet.QualityInfo', { label, description }));
            } else {
                ui.notifications.warn(game.i18n.format('WH40K.WeaponSheet.QualityNotFound', { identifier }));
            }
        }
    }

    /* -------------------------------------------- */

    /**
     * The weapon-qualities pack for this weapon's line: the owning actor's system,
     * falling back to the world's primary line for an unowned/world weapon (#403).
     */
    #lineQualityPack(): CompendiumPack | undefined {
        const gameSystem = (this.item.actor?.system as { gameSystem?: string } | undefined)?.gameSystem ?? WH40KSettings.getPrimaryGameSystem();
        return lineCategoryPack(game.packs, gameSystem, 'weapon-qualities');
    }

    /**
     * The line's weapon-qualities index: each entry's id, name and art. It feeds the
     * quality badges' icons and the edit-mode picker (#745).
     */
    async #lineQualityEntries(): Promise<QualityIndexEntry[]> {
        const pack = this.#lineQualityPack();
        if (pack === undefined) return [];
        const index = await pack.getIndex({ fields: ['system.identifier'] });
        return Array.from(index, (entry) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown for a compendium index entry's field
            const identifier: unknown = foundry.utils.getProperty(entry, 'system.identifier');
            // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; the index entry type is a union across document types and only some carry img
            const img: unknown = foundry.utils.getProperty(entry, 'img');
            return { identifier: typeof identifier === 'string' ? identifier : '', name: entry.name ?? '', img: typeof img === 'string' ? img : '' };
        });
    }

    /**
     * Add a quality to the weapon's own list (#745). A rated quality (`Toxic (X)`)
     * stores the level from the level box (`toxic-4`); without a level it asks for one.
     * Returns whether the quality was added.
     */
    async #addOwnQuality(identifier: string, name: string): Promise<boolean> {
        const levelText = this.sheetLocalValue('new-quality-level');
        const level = levelText === '' ? null : Number(levelText);
        const id = weaponQualityId(identifier, level);
        if (id === null) {
            // Leave the rated quality chosen in the picker and point at the level box.
            const picker = this.element.querySelector<HTMLSelectElement>('[data-sheet-local="new-quality"]');
            if (picker !== null) picker.value = identifier;
            this.element.querySelector<HTMLInputElement>('[data-sheet-local="new-quality-level"]')?.focus();
            ui.notifications.warn(t('WH40K.WeaponSheet.QualityNeedsLevel', { name }));
            return false;
        }
        await this.addToSetField('special', id);
        this.clearSheetLocal('new-quality');
        this.clearSheetLocal('new-quality-level');
        return true;
    }

    /**
     * Add the quality chosen in the edit-mode picker (#745).
     * @this {WeaponSheet}
     */
    static async #addQuality(this: WeaponSheet, _event: Event, _target: HTMLElement): Promise<void> {
        const identifier = this.sheetLocalValue('new-quality');
        if (identifier === '') return;
        const picker = this.element.querySelector<HTMLSelectElement>('[data-sheet-local="new-quality"]');
        const name = picker?.selectedOptions[0]?.textContent.trim() ?? identifier;
        await this.#addOwnQuality(identifier, name);
    }

    /**
     * Remove one of the weapon's own qualities (#745). Qualities from craftsmanship,
     * ammunition or a firing mode have no remove control.
     * @this {WeaponSheet}
     */
    static async #removeQuality(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        await this.removeFromSetField('special', target.dataset['identifier']);
    }

    /* -------------------------------------------- */

    /**
     * Edit a nested item (modification, ammo).
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #nestedItemEdit(this: WeaponSheet, _event: Event, target: HTMLElement): void {
        const itemId = target.dataset['itemId'];
        if (itemId === undefined || itemId === '') return;

        const nestedItem = this.item.items.get(itemId);
        if (nestedItem !== undefined) {
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- V2 sheet?.render usage still consumes deprecated V1 boolean signature
            void nestedItem.sheet?.render(true);
        }
    }

    /* -------------------------------------------- */

    /**
     * Delete a nested item (modification, ammo).
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #nestedItemDelete(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        const itemId = target.dataset['itemId'];
        if (itemId === undefined || itemId === '') return;

        const nestedItem = this.item.items.get(itemId);
        if (nestedItem === undefined) return;

        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.format('WH40K.WeaponSheet.ConfirmDeleteTitle', { name: nestedItem.name }),
            content: game.i18n.format('WH40K.WeaponSheet.ConfirmDeleteContent', { name: nestedItem.name }),
        });

        if (confirmed) {
            await nestedItem.delete();
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle reload button click.
     * Uses the ReloadActionManager to validate and perform reload.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #onReload(this: WeaponSheet, event: PointerEvent, _target: HTMLButtonElement): Promise<void> {
        const actor = this.item.actor;

        // Perform reload with validation
        const skipValidation = event.shiftKey; // Hold Shift to skip validation
        const result = await ReloadActionManager.reloadWeapon(this.item, {
            skipValidation,
        });

        // Show result notification
        if (result.success) {
            ui.notifications.info(result.message);

            // Send to chat if actor is present
            if (actor !== null) {
                await ReloadActionManager.sendReloadToChat(actor, this.item, result);
            }
        } else {
            ui.notifications.warn(result.message);
        }
    }

    /**
     * Open the clip builder to compose an ordered mixed magazine (#ammo-system),
     * then apply it via `WeaponData.buildClip`.
     */
    static async #buildClip(this: WeaponSheet, _event: PointerEvent, _target: HTMLElement): Promise<void> {
        if (!WH40KSettings.isMagazineBuildingEnabled()) return;
        const actor = this.item.actor;
        const weaponName = this.item.name;
        if (actor === null) {
            ui.notifications.warn(game.i18n.localize('WH40K.ClipBuilder.NoActor'));
            return;
        }
        const spareAmmo = ReloadActionManager.findSpareAmmunition(actor, this.item);
        if (spareAmmo.length === 0) {
            ui.notifications.warn(game.i18n.format('WH40K.ClipBuilder.NoCompatible', { weapon: weaponName }));
            return;
        }
        const segments = await ClipBuilderDialog.build({ ammoItems: spareAmmo, weaponName, clipMax: this.item.system.effectiveClipMax });
        if (segments.length === 0) return;
        await this.item.system.buildClip(segments);
        const rounds = segments.reduce((sum, s) => sum + s.count, 0);
        ui.notifications.info(game.i18n.format('WH40K.ClipBuilder.Loaded', { weapon: weaponName, rounds: String(rounds) }));
    }

    /* -------------------------------------------- */

    /**
     * Handle add modification button click.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #onAddModification(this: WeaponSheet, _event: Event, _target: HTMLElement): void {
        // Open a dialog or compendium browser to add modifications
        // For now, show a notification
        ui.notifications.info(game.i18n.localize('WH40K.WeaponSheet.DragModificationHint'));
    }

    /* -------------------------------------------- */

    /**
     * Toggle a modification's active state.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #toggleModificationActive(this: WeaponSheet, _event: PointerEvent, target: HTMLButtonElement): Promise<void> {
        const index = parseInt(target.dataset['modIndex'] ?? '', 10);
        if (Number.isNaN(index)) return;

        const mods = foundry.utils.deepClone(this.item.system.modifications);
        if (index < 0 || index >= mods.length) return;

        const mod = mods[index];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime guard: noUncheckedIndexedAccess widens array element type to T | undefined
        if (mod === undefined) return;
        mod.active = !mod.active;

        await this.item.update({ 'system.modifications': mods });

        ui.notifications.info(
            game.i18n.format(mod.active ? 'WH40K.WeaponSheet.ModificationActivated' : 'WH40K.WeaponSheet.ModificationDeactivated', { name: mod.name }),
        );
    }

    /* -------------------------------------------- */

    /**
     * Toggle a weapon's powered ↔ deactivated mode (chainsword, shock whip, power
     * weapons). Flips `system.activation.activated`; the effective qualities /
     * damage / penetration re-derive automatically, so the attack respects it.
     * @this {WeaponSheet}
     */
    static async #toggleActivation(this: WeaponSheet, _event: PointerEvent, _target: HTMLButtonElement): Promise<void> {
        if (this.item.system.activation?.activatable !== true) return;
        const next = !this.item.system.state.activated;
        await this.item.update({ 'system.state.activated': next });
        ui.notifications.info(
            game.i18n.format('WH40K.WeaponSheet.ActivationToggled', {
                name: this.item.name,
                state: game.i18n.localize(next ? 'WH40K.WeaponSheet.Powered' : 'WH40K.WeaponSheet.Deactivated'),
            }),
        );
    }

    /* -------------------------------------------- */

    /**
     * View/edit a modification's details.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #viewModification(this: WeaponSheet, _event: PointerEvent, target: HTMLButtonElement): Promise<void> {
        const index = parseInt(target.dataset['modIndex'] ?? '', 10);
        if (Number.isNaN(index)) return;

        const mod = this.item.system.modifications[index];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime guard: index might exceed array
        if (mod === undefined) return;

        // Shared fromUuid → sheet.render idiom (#290).
        await this.viewItemByUuid(mod.uuid, game.i18n.format('WH40K.WeaponSheet.ModificationNotFound', { name: mod.name }));
    }

    /* -------------------------------------------- */

    /**
     * Give a fitted modification this weapon's own values, starting from the ones it
     * applies now; the sheet then edits them in place and they win over the
     * modification document's (a per-weapon override).
     */
    static async #customiseModification(this: WeaponSheet, _event: PointerEvent, target: HTMLButtonElement): Promise<void> {
        const index = parseInt(target.dataset['modIndex'] ?? '', 10);
        const mods = foundry.utils.deepClone(this.item.system.modifications);
        const mod = mods.at(index);
        if (Number.isNaN(index) || mod === undefined) return;
        mod.cachedModifiers = this.item.system._fittedModifiers.at(index) ?? mod.cachedModifiers;
        mod.own = true;
        await this.item.update({ 'system.modifications': mods });
    }

    /**
     * Drop this weapon's own values for a fitted modification: it applies the
     * modification document's again, re-read from it when it can be found.
     */
    static async #revertModification(this: WeaponSheet, _event: PointerEvent, target: HTMLButtonElement): Promise<void> {
        const index = parseInt(target.dataset['modIndex'] ?? '', 10);
        const mods = foundry.utils.deepClone(this.item.system.modifications);
        const mod = mods.at(index);
        if (Number.isNaN(index) || mod === undefined) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns the broad Foundry document union; a weaponModification is read as the fitting reads it
        const source = (await fromUuid(mod.uuid)) as (ModificationSource & { type?: string }) | null;
        if (source?.type === 'weaponModification') mod.cachedModifiers = modificationEntry(source, mod.uuid).cachedModifiers;
        mod.own = false;
        await this.item.update({ 'system.modifications': mods });
    }

    /* -------------------------------------------- */

    /**
     * Remove a modification from the weapon.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #removeModification(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        const index = parseInt(target.dataset['modIndex'] ?? '', 10);
        if (Number.isNaN(index)) return;

        const mod = this.item.system.modifications[index];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- runtime guard: index might exceed array
        if (mod === undefined) return;

        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.localize('WH40K.WeaponSheet.ConfirmRemoveModificationTitle'),
            content: game.i18n.format('WH40K.WeaponSheet.ConfirmRemoveModificationContent', { name: mod.name }),
        });

        if (!confirmed) return;

        const mods = this.item.system.modifications.filter((_, i) => i !== index);
        await this.item.update({ 'system.modifications': mods });

        ui.notifications.info(game.i18n.format('WH40K.WeaponSheet.ModificationRemoved', { name: mod.name }));
    }

    /* -------------------------------------------- */

    /**
     * Handle dropping a weaponModification onto the weapon.
     * @param {Item} modItem - The modification item
     * @returns {Promise<boolean>}
     * @private
     */
    async _onDropModification(modItem: ModificationSource): Promise<boolean> {
        if (!this._canAddModification(modItem)) return false;
        const updated = [...this.item.system.modifications, modificationEntry(modItem)];
        await this.item.update({ 'system.modifications': updated });
        ui.notifications.info(game.i18n.format('WH40K.WeaponSheet.ModificationInstalled', { name: modItem.name }));
        return true;
    }

    /* -------------------------------------------- */

    /**
     * Check if a modification can be added to this weapon: its class / type
     * restrictions and no second copy (the same check the personal fitting runs).
     * @param {Item} modItem - The modification item
     * @returns {boolean}
     * @private
     */
    _canAddModification(modItem: ModificationSource): boolean {
        const weapon = this.item.system;
        const blocker = modificationBlocker(weapon, modItem);
        if (blocker === null) return true;
        ui.notifications.warn(
            game.i18n.format(MODIFICATION_BLOCKER_KEYS[blocker], { name: modItem.name, classLabel: weapon.classLabel, typeLabel: weapon.typeLabel }),
        );
        return false;
    }

    /* -------------------------------------------- */

    /**
     * Fit a modification personally (#136): pick one of the owner's carried
     * weapon modifications as the parts and roll the line's fitting test.
     * @this {WeaponSheet}
     */
    static async #fitModification(this: WeaponSheet): Promise<void> {
        const actor = this.item.actor;
        const weaponId = this.item.id;
        if (actor === null || weaponId === null || !isModificationFitter(actor)) return;
        const parts = actor.items.filter((item) => item.type === 'weaponModification').map((item) => ({ id: item.id, name: item.name }));
        if (parts.length === 0) {
            ui.notifications.warn(t('WH40K.WeaponModification.NoParts'));
            return;
        }
        const chosen = await promptItemChoice(parts, t('WH40K.WeaponModification.PickPartsTitle'), t('WH40K.WeaponModification.PickPartsHint'));
        if (chosen === null) return;
        await actor.rollFitWeaponModification(weaponId, chosen.id);
    }

    /**
     * Remove a fitted modification personally (#136): the line's removal test,
     * which returns the parts on a success.
     * @this {WeaponSheet}
     */
    static async #unfitModification(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        const actor = this.item.actor;
        const weaponId = this.item.id;
        const uuid = target.dataset['modUuid'];
        if (actor === null || weaponId === null || uuid === undefined || !isModificationFitter(actor)) return;
        await actor.rollRemoveWeaponModification(weaponId, uuid);
    }

    /* -------------------------------------------- */

    /**
     * Load ammunition into weapon.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #loadAmmo(this: WeaponSheet, _event: Event, target: HTMLElement): Promise<void> {
        const ammoUuid = target.dataset['ammoUuid'];
        if (ammoUuid === undefined || ammoUuid === '') return;

        const ammoItem = (await fromUuid(ammoUuid)) as Parameters<WeaponData['loadAmmo']>[0] | null;
        if (ammoItem === null) {
            ui.notifications.error(game.i18n.localize('WH40K.WeaponSheet.AmmoNotFound'));
            return;
        }

        await this.item.system.loadAmmo(ammoItem);
        void this.render();
    }

    /* -------------------------------------------- */

    /**
     * Eject loaded ammunition.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #ejectAmmo(this: WeaponSheet, _event: Event, _target: HTMLElement): Promise<void> {
        await this.item.system.ejectAmmo();
        void this.render();
    }

    /* -------------------------------------------- */

    /**
     * Clear a weapon jam (#411 — the Unjam action). Routes through the
     * WeaponData.clearJam API so the persisted mutation has a single source.
     * Per DH2 RAW the Unjam action loses the loaded rounds, so the weapon must
     * be reloaded afterward; `loseAmmo` defaults to true in the DataModel.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #clearJam(this: WeaponSheet, _event: Event, _target: HTMLElement): Promise<void> {
        if (!this.item.system.isJammed) return;
        await this.item.system.clearJam();
        ui.notifications.info(game.i18n.format('WH40K.Weapon.ClearJamNotice', { name: this.item.name }));
        void this.render();
    }

    /* -------------------------------------------- */

    /**
     * Toggle the FAB menu open/closed.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #toggleFab(this: WeaponSheet, _event: Event, _target: HTMLElement): void {
        this.#fabExpanded = !this.#fabExpanded;
        const fab = this.element.querySelector('.wh40k-fab-container');
        if (fab !== null) {
            fab.classList.toggle('expanded', this.#fabExpanded);
            const fabItems = (fab as HTMLElement).querySelectorAll<HTMLElement>('.wh40k-fab-actions .wh40k-fab');
            const delays = [0.05, 0.1, 0.15];
            fabItems.forEach((item: HTMLElement, i: number) => {
                if (this.#fabExpanded) {
                    item.classList.add('tw-animate-[slide-in-up_0.3s_ease-out_backwards]');
                    item.style.animationDelay = `${delays[i] ?? (i + 1) * 0.05}s`;
                } else {
                    item.classList.remove('tw-animate-[slide-in-up_0.3s_ease-out_backwards]');
                    item.style.animationDelay = '';
                }
            });
        }
    }

    /* -------------------------------------------- */

    /**
     * Toggle a collapsible section.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #toggleSection(this: WeaponSheet, _event: Event, target: HTMLElement): void {
        const sectionName = target.dataset['section'];
        if (sectionName === undefined || sectionName === '') return;

        if (this.#collapsedSections.has(sectionName)) {
            this.#collapsedSections.delete(sectionName);
        } else {
            this.#collapsedSections.add(sectionName);
        }

        const section = this.element.querySelector(`[data-section-content="${sectionName}"]`);
        if (section !== null) {
            section.classList.toggle('collapsed', this.#collapsedSections.has(sectionName));
        }

        // Update the chevron, not the section's own icon (the first `<i>` in the header).
        const icon = target.querySelector('.wh40k-section__toggle');
        if (icon !== null) {
            icon.classList.toggle('fa-chevron-down', !this.#collapsedSections.has(sectionName));
            icon.classList.toggle('fa-chevron-right', this.#collapsedSections.has(sectionName));
        }
    }

    /* -------------------------------------------- */

    /**
     * Toggle the main body section collapsed/expanded.
     * @this {WeaponSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #toggleBody(this: WeaponSheet, _event: Event, target: HTMLElement): void {
        this.#bodyCollapsed = !this.#bodyCollapsed;

        const body = this.element.querySelector('.wh40k-weapon-body');
        if (body !== null) {
            body.classList.toggle('collapsed', this.#bodyCollapsed);
        }

        // Update toggle icon
        const icon = target.querySelector('.wh40k-body-toggle__icon');
        if (icon !== null) {
            icon.classList.toggle('fa-chevron-down', this.#bodyCollapsed);
            icon.classList.toggle('fa-chevron-up', !this.#bodyCollapsed);
        }

        // Update button label and tooltip so the click is visibly reflected.
        const label = game.i18n.localize(this.#bodyCollapsed ? 'WH40K.Weapon.ShowDetails' : 'WH40K.Weapon.HideDetails');
        const labelEl = target.querySelector('[data-wh40k-hook="body-toggle__label"]');
        if (labelEl !== null) {
            labelEl.textContent = label;
        }
        target.setAttribute('title', label);

        // Adjust window height
        this.setPosition({ height: this.#bodyCollapsed ? COLLAPSED_HEIGHT : EXPANDED_HEIGHT });
    }

    /* -------------------------------------------- */

    /**
     * Handle dropping ammunition onto the weapon.
     * @param {Item} ammoItem - The ammunition item
     * @returns {Promise<boolean>}
     * @private
     */
    async _onDropAmmunition(ammoItem: AmmunitionItem): Promise<boolean> {
        // Validate ammunition compatibility
        if (!this._canLoadAmmunition(ammoItem)) {
            return false;
        }

        // Load ammunition
        await this.item.system.loadAmmo(ammoItem);
        return true;
    }

    /* -------------------------------------------- */

    /**
     * Check if ammunition can be loaded into this weapon.
     * @param {Item} ammoItem - The ammunition item
     * @returns {boolean}
     * @private
     */
    _canLoadAmmunition(ammoItem: AmmunitionItem): boolean {
        const weapon = this.item.system;

        // Must use ammo
        if (!weapon.usesAmmo) {
            ui.notifications.warn(game.i18n.localize('WH40K.WeaponSheet.DoesNotUseAmmo'));
            return false;
        }

        // Check weapon type compatibility
        const ammoTypes = ammoItem.system.weaponTypes;
        if (ammoTypes !== undefined && ammoTypes.size > 0 && !ammoTypes.has(weapon.type)) {
            ui.notifications.warn(game.i18n.format('WH40K.WeaponSheet.AmmoIncompatible', { name: ammoItem.name, typeLabel: weapon.typeLabel }));
            return false;
        }

        return true;
    }

    /* -------------------------------------------- */

    /** @override */
    override async _onDrop(event: DragEvent): Promise<boolean> {
        event.preventDefault();

        let data: { type?: string; uuid?: string };
        try {
            data = JSON.parse(event.dataTransfer?.getData('text/plain') ?? '') as { type?: string; uuid?: string };
        } catch {
            return false;
        }

        // Anything but an Item (a dropped Active Effect) goes to the container's drop path, which hands it on.
        if (data.type !== 'Item') return super._onDrop(event);

        const droppedItem = await fromUuid(data.uuid ?? '');
        if (droppedItem === null) return false;

        // Handle weaponModification drops
        if ((droppedItem as { type?: string }).type === 'weaponModification') {
            // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns a broad Foundry document union; _onDropModification narrows via its ModificationSource shape
            return this._onDropModification(droppedItem as unknown as ModificationSource);
        }

        // A dropped weapon quality joins the weapon's own qualities in edit mode (#745).
        if (isDroppedQuality(droppedItem)) {
            if (!this.inEditMode) return false;
            return this.#addOwnQuality(droppedItem.system.identifier, droppedItem.name);
        }

        // Handle ammunition drops
        if ((droppedItem as { type?: string }).type === 'ammunition') {
            // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns a broad Foundry document union; _onDropAmmunition narrows via its AmmunitionItem shape
            return this._onDropAmmunition(droppedItem as unknown as AmmunitionItem);
        }

        // Fallback to parent container behavior for other item types
        return super._onDrop(event);
    }
}
