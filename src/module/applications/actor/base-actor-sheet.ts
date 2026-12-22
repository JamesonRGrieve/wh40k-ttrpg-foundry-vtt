/**
 * @file BaseActorSheet - Base actor sheet built on ApplicationV2
 * Based on dnd5e's BaseActorSheet pattern for Foundry V13+
 */

import { awardConferralRenown, refuseBelowRenownRank } from '../../actions/dw-distinction-actions.ts';
import { hostNameOf } from '../../actions/hosted-profile-actions.ts';
import { hydrateActorInMemory } from '../../compendium-hydrate.ts';
import { SystemConfigRegistry } from '../../config/game-systems/index.ts';
import { WH40K } from '../../config.ts';
import type { WH40KBaseActor } from '../../documents/base-actor.ts';
import type { WH40KItem } from '../../documents/item.ts';
import { toCamelCase } from '../../handlebars/handlebars-helpers.ts';
import {
    applyPortraitJournalDrop,
    clearActorJournalLink,
    hasExplicitJournalLink,
    openActorJournal,
    portraitJournalLink,
} from '../../managers/actor-journal-link.ts';
import { ItemDropManager } from '../../managers/item-drop-manager.ts';
import { hostingSpecOf } from '../../rules/hosted-profile.ts';
import { effectivePoolSize, type PortraitActorLike } from '../../rules/portrait-spawn.ts';
import { nextTokenArtMode } from '../../rules/token-art.ts';
import { generateActorImageOnDemand, type TokenImageActor } from '../../rules/token-image-gen-runtime.ts';
import type {
    WH40KBaseActorDocument,
    WH40KArmourLocation,
    WH40KCharacteristic,
    WH40KSkill,
    WH40KWounds,
    WH40KInitiative,
    WH40KMovement,
} from '../../types/global.d.ts';
import { firstSystemId } from '../../utils/chat-system-id.ts';
import { formatSigned } from '../../utils/format.ts';
import { skillReferencePack } from '../../utils/line-packs.ts';
import { compareNames } from '../../utils/name-collator.ts';
import { isNestedControlClick } from '../../utils/nested-control.ts';
import { sortByDisplayName } from '../../utils/talent-trait-sort.ts';
import { openInteriorScene, vehicleInteriorHeaderControls, type SceneLookup } from '../../vehicle/vehicle-interior.ts';
import type { ApplicationV2Ctor, DialogV2Like } from '../api/application-types.ts';
import ApplicationV2Mixin, { setupNumberInputAutoSelect } from '../api/application-v2-mixin.ts';
import CollapsiblePanelMixin from '../api/collapsible-panel-mixin.ts';
import ContextMenuMixin from '../api/context-menu-mixin.ts';
import EnhancedDragDropMixin from '../api/drag-drop-visual-mixin.ts';
import * as EffectActions from '../api/effect-actions.ts';
import type { EffectsOwner } from '../api/effect-actions.ts';
import EnhancedAnimationsMixin from '../api/enhanced-animations-mixin.ts';
import { itemIdFromTarget } from '../api/item-target.ts';
import PrimarySheetMixin from '../api/primary-sheet-mixin.ts';
import type { BaseActorSheetMixins } from '../api/sheet-mixin-types.ts';
import StatBreakdownMixin from '../api/stat-breakdown-mixin.ts';
import TooltipMixin from '../api/tooltip-mixin.ts';
import VisualFeedbackMixin from '../api/visual-feedback-mixin.ts';
import WhatIfMixin from '../api/what-if-mixin.ts';
// Direct imports rather than the components barrel, which re-exports every
// component and widens this sheet's graph far beyond the two mixins it uses.
import { ItemPreviewMixin } from '../components/item-preview-card.ts';
import type { ArmorTooltipEquippedPiece } from '../components/wh40k-tooltip.ts';
import ConfirmationDialog from '../dialogs/confirmation-dialog.ts';
import { isFormValue } from '../item/reference-list-edits.ts';
import { dropDuplicateSchemaRows } from '../item/schema-row-support.ts';
import { buildSchemaSections, type SchemaSheetLayout } from '../item/schema-sheet-layout.ts';
import { openTabParts, staleTabs } from './open-tab-render.ts';
import * as SchemaSectionActions from './schema-section-actions.ts';
// import EffectCreationDialog from '../prompts/effect-creation-dialog.ts';

type AnyApplicationV2Ctor = ApplicationV2Ctor;
/* eslint-disable no-restricted-syntax -- boundary: Foundry V14 type-erasure; foundry.applications shape is not statically typed for ActorSheetV2/DialogV2 access. */
const applications = foundry.applications as unknown as typeof foundry.applications & {
    sheets: { ActorSheetV2: AnyApplicationV2Ctor };
};
const dialogV2 = (foundry.applications as unknown as { api: { DialogV2: DialogV2Like } }).api.DialogV2;
/* eslint-enable no-restricted-syntax */
const { ActorSheetV2 } = applications.sheets;
/* eslint-disable no-restricted-syntax -- boundary: sheet→DataModel payload; these types describe values whose concrete shape comes from Foundry's untyped DataModel fields and Handlebars template context. */
type BaseActorSheetSystem = WH40KBaseActorDocument['system'] & {
    characteristics: Record<string, WH40KCharacteristic>;
    skills: Record<string, WH40KSkill>;
    wounds?: WH40KWounds;
    initiative?: WH40KInitiative;
    movement?: WH40KMovement;
    experience?: { total?: number; used?: number; available?: number; spent?: number };
    schema?: { fields?: Record<string, unknown> };
    _source?: Record<string, unknown>;
};

type BaseActorSheetActor = WH40KBaseActor & { system: BaseActorSheetSystem };
export type SkillLike = Partial<
    WH40KSkill & {
        hidden: boolean;
        trainingLevel: number;
        charShort: string;
        breakdown: string;
        tooltipData: string;
        isFavorite: boolean;
        isGranted: boolean;
    }
> &
    Record<string, unknown>;
export type CharacteristicLike = WH40KCharacteristic;

/**
 * Per-rank XP cost for a characteristic/skill advance (Simple → Expert).
 * Single source shared by BaseActorSheet and CharacterSheet (#284).
 */
export const ADVANCE_XP_COSTS = [100, 250, 500, 750, 1000] as const;

type TalentLike = WH40KItem & {
    system: WH40KItem['system'] & {
        tier?: number | string;
        tierLabel?: string;
        category?: string;
        categoryLabel?: string;
        fullName?: string;
        aptitudes?: string[];
        prerequisitesLabel?: string;
        hasPrerequisites?: boolean;
        cost?: number;
        benefit: unknown;
        description: unknown;
        [key: string]: unknown;
    };
    [key: string]: unknown;
};
type TraitLike = WH40KItem & {
    system: WH40KItem['system'] & {
        fullName?: string;
        category?: string;
        categoryLabel?: string;
        hasLevel?: boolean;
        level?: number;
        isVariable?: boolean;
        [key: string]: unknown;
    };
    [key: string]: unknown;
};
type TraitGroup = { category: string; categoryLabel: string; traits: Record<string, unknown>[] };
type TalentDisplay = Record<string, unknown> & {
    name: string;
    fullName: string;
    system: { tier?: number | string };
    tierLabel?: string;
};
type TraitDisplay = Record<string, unknown> & {
    name: string;
    fullName: string;
    system: { category?: string; hasLevel?: boolean };
};
type TraitCategoryKey = 'creature' | 'character' | 'elite' | 'unique' | 'origin' | 'general';
// HUD characteristic: WH40KCharacteristic plus the display-only fields written by
// _prepareCharacteristicsHUD. Tooltip helpers expect Record<string, unknown>, so this
// extension satisfies that boundary without losing the strong field types.
interface HudCharacteristic extends WH40KCharacteristic, Record<string, unknown> {
    progressCircumference?: number;
    progressOffset?: number;
    advanceProgress?: number;
    nextAdvanceCost?: number;
    tooltipData?: string;
    hudMod?: number;
    hudTotal?: number;
    hasBonus?: boolean;
    hasPenalty?: boolean;
    isMaxed?: boolean;
    unnaturalBonus?: number;
}
type PreviousSheetState = {
    wounds?: number;
    experience?: number;
    characteristics?: Record<string, { total?: number }>;
};
function getFlag<T>(actor: { getFlag: (scope: 'wh40k-rpg', key: string) => unknown }, key: string): T | undefined {
    return actor.getFlag('wh40k-rpg', key) as T | undefined;
}

const ApplicationV2Base = ApplicationV2Mixin(ActorSheetV2) as unknown as AnyApplicationV2Ctor;
const PrimarySheetBase = PrimarySheetMixin(ApplicationV2Base) as unknown as AnyApplicationV2Ctor;
const TooltipBase = TooltipMixin(PrimarySheetBase);
const VisualFeedbackBase = VisualFeedbackMixin(TooltipBase) as unknown as AnyApplicationV2Ctor;
const AnimatedBase = EnhancedAnimationsMixin(VisualFeedbackBase) as unknown as AnyApplicationV2Ctor;
const CollapsibleBase = CollapsiblePanelMixin(AnimatedBase);
const ContextMenuBase = ContextMenuMixin(CollapsibleBase);
const DragDropBase = EnhancedDragDropMixin(ContextMenuBase);
const WhatIfBase = WhatIfMixin(DragDropBase) as unknown as AnyApplicationV2Ctor;
const StatBreakdownBase = StatBreakdownMixin(WhatIfBase);
const BaseActorSheetBase = ItemPreviewMixin(
    StatBreakdownBase as unknown as new (...args: unknown[]) => foundry.appv1.sheets.ActorSheet,
) as unknown as AnyApplicationV2Ctor;
/* eslint-enable no-restricted-syntax */

/** Stop the browser submitting a sheet's form; actor sheets save each field on its own. */
function blockFormSubmit(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
}

/**
 * Base actor sheet built on ApplicationV2.
 * All actor sheets should extend this class.
 */
export default class BaseActorSheet extends BaseActorSheetBase {
    // ---- Typed declarations from mixin chain (see sheet-mixin-types.ts) ----
    // The mixin chain casts to AnyApplicationV2Ctor at each step (any-erased),
    // so subclasses must re-`declare` every mixin-provided member to surface
    // its typed contract. This block is functionally a boundary surface — every
    // `unknown` / `Record<string, unknown>` mirrors a member of the boundary-
    // disabled BaseActorSheetMixins interface in sheet-mixin-types.ts.
    /* eslint-disable no-restricted-syntax -- mirrors the boundary-disabled BaseActorSheetMixins contract; see header */
    // Foundry base properties
    declare actor: BaseActorSheetActor;
    declare document: WH40KBaseActorDocument & { system: BaseActorSheetSystem };
    declare isEditable: boolean;
    declare tabGroups: Record<string, string>;

    // EnhancedAnimationsMixin
    declare _previousState: unknown;
    declare _mutationObserver: MutationObserver | null;
    declare _runningAnimations: Map<string, number>;
    declare _animationConfig: BaseActorSheetMixins['_animationConfig'];

    // VisualFeedbackMixin
    declare _previousValues: Map<string, unknown>;
    declare _lastSubmitTime: number;
    declare visualizeChanges: (changes: Record<string, unknown>) => void;

    // EnhancedAnimationsMixin public methods
    declare animateWoundsChange: (oldValue: number, newValue: number) => void;
    declare animateXPGain: (oldXP: number, newXP: number) => void;
    declare animateCharacteristicChange: (charKey: string, oldValue: number, newValue: number) => void;
    declare animateCharacteristicBonus: (charKey: string, oldBonus: number, newBonus: number) => void;
    declare animateCounter: (element: HTMLElement, fromValue: number, toValue: number, options?: Record<string, unknown>) => void;

    // TooltipMixin
    declare prepareCharacteristicTooltip: (key: string, characteristic: Record<string, unknown>, modifierSources?: Record<string, unknown>) => string;
    declare prepareSkillTooltip: (key: string, skill: Record<string, unknown>, characteristics: Record<string, unknown>) => string;
    declare prepareArmorTooltip: (location: string, armorData: WH40KArmourLocation, equipped?: ArmorTooltipEquippedPiece[]) => string;
    declare prepareWeaponTooltip: (weapon: Record<string, unknown>) => string;
    declare prepareModifierTooltip: (title: string, sources: unknown[]) => string;
    declare prepareQualityTooltip: (identifier: string, level?: number | null) => string;

    // PrimarySheetMixin
    declare _filters: Record<string, Record<string, unknown>>;
    declare _mode: number | null;
    /** Switch between play and edit mode (PrimarySheetMixin), then redraw. */
    declare _onChangeSheetMode: (event: Event) => Promise<void>;
    declare animateStatChange: (element: HTMLElement, type?: string) => void;
    declare animateValueChange: (element: HTMLElement, oldValue: number, newValue: number) => void;

    // CollapsiblePanelMixin
    declare expandedSections: Map<string, boolean>;
    declare togglePanel: (panelId: string, forceState?: boolean) => Promise<void>;
    declare expandAllPanels: () => Promise<void>;
    declare collapseAllPanels: () => Promise<void>;
    declare applyPanelPreset: (presetName: string) => Promise<void>;
    declare collapseAllExcept: (exceptPanelId: string) => Promise<void>;

    // WhatIfMixin
    declare _whatIfActive: boolean;
    declare _whatIfChanges: Record<string, unknown>;
    declare _whatIfPreview: WH40KBaseActorDocument | null;
    declare _whatIfImpacts: Array<{ type: string; message: string }>;
    declare enterWhatIfMode: () => Promise<void>;
    declare commitWhatIfChanges: () => Promise<void>;
    declare cancelWhatIfChanges: () => Promise<void>;
    declare exitWhatIfMode: () => Promise<void>;
    declare previewChange: (path: string, value: unknown) => Promise<void>;
    declare isWhatIfActive: () => boolean;
    declare getWhatIfState: () => { active: boolean; changes: Record<string, unknown>; impacts: Array<{ type: string; message: string }>; changeCount: number };

    // EnhancedDragDropMixin
    declare _draggedItem: { id: string; item: WH40KItem; element: HTMLElement } | null;
    declare _dragStartPos: { x: number; y: number } | null;
    declare _splitResult: { quantity: number } | null;
    declare removeFromFavorites: (itemId: string) => Promise<void>;
    declare clearFavorites: () => Promise<void>;
    declare getFavoriteItems: () => unknown[];

    // Instance properties used by BaseActorSheet itself
    declare _updateListener:
        | ((document: WH40KBaseActorDocument, changes: Record<string, unknown>, options: Record<string, unknown>, userId: string) => void)
        | null;
    declare _clickOutsideHandler: ((event: Event) => void) | null;
    declare _resizeObserver: ResizeObserver | null;

    // Foundry base methods
    declare render: (options?: Record<string, unknown> | boolean) => Promise<this>;
    declare submit: () => Promise<void>;
    declare setPosition: (pos: Partial<{ top: number; left: number; width: number; height: number }>) => void;
    /* eslint-enable no-restricted-syntax */
    // These are declared as methods (not properties) so subclasses can override them
    // and call super. The actual implementation lives in Foundry's ApplicationV2 base,
    // which is erased by the mixin chain cast. These stubs restore type visibility by
    // delegating through the erased prototype chain via the AnyApplicationV2Ctor base.
    override _getHeaderControls(): foundry.applications.api.ApplicationV2.HeaderControlsEntry[] {
        const proto = Object.getPrototypeOf(BaseActorSheet.prototype) as {
            _getHeaderControls?: (this: BaseActorSheet) => foundry.applications.api.ApplicationV2.HeaderControlsEntry[];
        };
        const base = proto._getHeaderControls?.call(this) ?? [];
        // Vehicles with a linked interior Scene gain a "Board Interior" control.
        return [...base, ...vehicleInteriorHeaderControls(this.actor, game.scenes as SceneLookup)];
    }

    /**
     * Header control: open (view) the vehicle's linked interior Scene.
     * @this {BaseActorSheet}
     */
    static async #openVehicleInterior(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        await openInteriorScene(this.actor, game.scenes as SceneLookup);
    }
    override async _onFirstRender(context: HandlebarsContext, options: ApplicationRenderOptions): Promise<void> {
        const proto = Object.getPrototypeOf(BaseActorSheet.prototype) as {
            // eslint-disable-next-line no-restricted-syntax -- boundary: same mixin-erased proto shape
            _onFirstRender?: (this: BaseActorSheet, context: Record<string, unknown>, options: Record<string, unknown>) => Promise<void>;
        };
        await proto._onFirstRender?.call(this, context, options);
    }
    async _preparePartContext(partId: string, context: HandlebarsContext, options: ApplicationRenderOptions): Promise<HandlebarsContext> {
        const proto = Object.getPrototypeOf(BaseActorSheet.prototype) as {
            _preparePartContext?: (
                this: BaseActorSheet,
                partId: string,
                // eslint-disable-next-line no-restricted-syntax -- boundary: same mixin-erased proto shape
                context: Record<string, unknown>,
                // eslint-disable-next-line no-restricted-syntax -- boundary: same mixin-erased proto shape
                options: Record<string, unknown>,
                // eslint-disable-next-line no-restricted-syntax -- boundary: same mixin-erased proto shape (return type)
            ) => Promise<Record<string, unknown>>;
        };
        return (await proto._preparePartContext?.call(this, partId, context, options)) ?? {};
    }

    // CollapsiblePanelMixin static action handlers
    static _onTogglePanel: (event: Event, target: HTMLElement) => Promise<void>;
    static _onApplyPreset: (event: Event, target: HTMLElement) => Promise<void>;

    /* -------------------------------------------- */

    /**
     * Section dropdowns, skill info and opening an owned item's (equally locked)
     * sheet stay usable on a locked actor sheet (#629).
     */
    static VIEW_ONLY_ACTIONS: readonly string[] = ['toggleSection', 'viewSkillInfo', 'itemEdit'];

    /** @override */
    static DEFAULT_OPTIONS: Partial<ApplicationV2Config.DefaultOptions> = {
        actions: {
            addEntry: SchemaSectionActions.addEntry,
            removeEntry: SchemaSectionActions.removeEntry,
            editImage: BaseActorSheet.#onEditImage,
            rerollPortrait: BaseActorSheet.#onRerollPortrait,
            togglePortraitPin: BaseActorSheet.#onTogglePortraitPin,
            generatePortrait: BaseActorSheet.#onGeneratePortrait,
            openPortraitJournal: BaseActorSheet.#onOpenPortraitJournal,
            clearPortraitJournal: BaseActorSheet.#onClearPortraitJournal,
            toggleTokenArt: BaseActorSheet.#onToggleTokenArt,
            roll: BaseActorSheet.#roll,
            itemRoll: BaseActorSheet.#itemRoll,
            itemEdit: BaseActorSheet.#itemEdit,
            itemDelete: BaseActorSheet.#itemDelete,
            itemVocalize: BaseActorSheet.#itemVocalize,
            itemCreate: BaseActorSheet.#itemCreate,
            dropItem: BaseActorSheet.#dropItem,
            effectEdit: EffectActions.effectEdit,
            effectDelete: EffectActions.effectDelete,
            effectToggle: EffectActions.effectToggle,
            toggleSection: BaseActorSheet.#toggleSection,
            toggleTraining: BaseActorSheet.#toggleTraining,
            addSpecialistSkill: BaseActorSheet.#addSpecialistSkill,
            deleteSpecialization: BaseActorSheet.#deleteSpecialization,
            viewSkillInfo: BaseActorSheet.#viewSkillInfo,
            // eslint-disable-next-line no-restricted-syntax -- boundary: CollapsiblePanelMixin static methods are erased by the mixin-chain cast; runtime shape is accessed via unknown cast.
            togglePanel: (BaseActorSheet as unknown as { _onTogglePanel: (event: Event, target: HTMLElement) => Promise<void> })._onTogglePanel,
            // eslint-disable-next-line no-restricted-syntax -- boundary: same mixin-erased static method access
            applyPreset: (BaseActorSheet as unknown as { _onApplyPreset: (event: Event, target: HTMLElement) => Promise<void> })._onApplyPreset,
            spendXPAdvance: BaseActorSheet.#spendXPAdvance,
            editCharacteristic: BaseActorSheet.#editCharacteristic,
            toggleEditMode: BaseActorSheet.#toggleEditMode,
            openVehicleInterior: BaseActorSheet.#openVehicleInterior,
        },
        classes: ['wh40k-rpg', 'sheet', 'actor'],
        tag: 'form',
        form: {
            submitOnChange: false,
        },
        position: {
            width: 1050,
            height: 800,
        },
        window: {
            resizable: true,
        },
    };

    /* -------------------------------------------- */

    /**
     * A set of item types that should be prevented from being dropped on this type of actor sheet.
     * @type {Set<string>}
     */
    static unsupportedItemTypes = new Set();

    /* -------------------------------------------- */
    /*  Instance Properties                         */
    /* -------------------------------------------- */

    /**
     * Whether the sheet is in edit mode (inline characteristic / stat fields
     * exposed for editing). Toggled via the `toggleEditMode` action.
     */
    #editMode = false;

    /**
     * Edit mode, gated by `isEditable` so non-owners can never edit. On a sheet with
     * the header's slide toggle (character, NPC) that toggle is the edit switch; the
     * `toggleEditMode` action drives the others (vehicles, craft, loot).
     */
    get inEditMode(): boolean {
        const { MODES } = this.constructor as { MODES?: { EDIT: number } };
        return (this.#editMode || this._mode === MODES?.EDIT) && this.isEditable;
    }

    /**
     * Filter state for equipment panel.
     * @type {{ search: string, type: string, status: string }}
     */
    _equipmentFilter = { search: '', type: '', status: '' };

    /**
     * Filter state for skills panel.
     * @type {{ search: string, characteristic: string, training: string }}
     */
    _skillsFilter = { search: '', characteristic: '', training: '' };

    /**
     * Filter state for traits panel.
     * @type {{ search: string, category: string, hasLevel: boolean }}
     */
    _traitsFilter: { search: string; category: string; hasLevel: boolean } = { search: '', category: '', hasLevel: false };

    /**
     * Scroll positions for scrollable containers.
     * @type {Map<string, number>}
     */
    _scrollPositions = new Map<string, number>();

    /**
     * Whether state has been restored for this sheet instance.
     * @type {boolean}
     * @private
     */
    _stateRestored = false;

    /* -------------------------------------------- */
    /*  Rendering                                   */
    /* -------------------------------------------- */

    /** Tabs an update has left out of date, redrawn when they are opened (#747). */
    _staleTabs: ReadonlySet<string> = new Set();

    /** The sheet's tabs that are drawn as parts of their own. */
    get #tabParts(): string[] {
        const { TABS = [], PARTS = {} } = this.constructor as { TABS?: ReadonlyArray<{ tab: string }>; PARTS?: Record<string, object> };
        return TABS.map(({ tab }) => tab).filter((tab) => tab in PARTS);
    }

    /**
     * An update redraws the header, the tab strip and the open tab (#747). The first render,
     * a forced one and one that names its parts draw what they always did. Every field
     * saves on its own, so a hidden tab's old values are never submitted.
     */
    override _configureRenderOptions(options: ApplicationV2Config.RenderOptions): void {
        const render = options as ApplicationV2Config.RenderOptions & { parts?: string[]; isFirstRender?: boolean; force?: boolean };
        const whole = render.parts !== undefined || render.isFirstRender === true || render.force === true;
        super._configureRenderOptions(options);
        if (!whole && render.parts !== undefined) render.parts = openTabParts(render.parts, this.#tabParts, this.tabGroups['primary']);
    }

    /** Opening a tab an update left out of date redraws it. */
    _onTabShown(tab: string, group: string): void {
        if (group === 'primary' && this._staleTabs.has(tab)) void this.#redrawOpenTab(tab);
    }

    /** Redraw the open tab, keeping keyboard focus on its button in the tab strip. */
    async #redrawOpenTab(tab: string): Promise<void> {
        const strip = '[data-application-part="tabs"]';
        const onStrip = document.activeElement !== null && this.element.querySelector(strip)?.contains(document.activeElement) === true;
        await this.render();
        if (onStrip) this.element.querySelector<HTMLElement>(`${strip} [data-tab="${tab}"]`)?.focus();
    }

    /** @inheritDoc */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<HandlebarsContext> {
        // Items ship LEAN (compendiumSource / variantOf join keys — see
        // docs/pack-authoring.md). Join the canonical body IN MEMORY before rendering
        // (updateSource + reset; no database write, packs stay locked). Covers pack
        // browsing AND world actors whose inventory changed since the boot hydrate
        // (e.g. an item dropped this session). Idempotent — an already-full actor
        // produces no patches and the call is a fast no-op.
        await hydrateActorInMemory(this.actor);
        /* eslint-disable no-restricted-syntax -- boundary: sheet→template context; fields whose runtime shape comes from Foundry's untyped template payload are typed as unknown here. */
        const context: Record<string, unknown> & {
            actor: BaseActorSheetActor;
            system: BaseActorSheetSystem;
            fields: Record<string, unknown>;
            effects: unknown[];
            items: unknown[];
            rollableClass: string;
            source?: unknown;
            skillTrainingConfig?: unknown;
        } = {
            ...(await super._prepareContext(options as never)),
            actor: this.actor,
            system: this.actor.system,
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess / Foundry runtime: schema and fields may be absent at construction time (e.g., in tests or before DataModel initialization)
            fields: this.actor.system.schema?.fields ?? {},
            effects: this.actor.getEmbeddedCollection('ActiveEffect').contents,
            items: Array.from(this.actor.items),
            rollableClass: this.isEditable ? 'rollable' : '',
        };
        // Use raw source data for form fields. DocumentSheetV2 expects source context to reflect
        // persisted data, while `system` may contain derived/prepared values used only for display.
        context.source = this.isEditable ? this.actor.system._source : this.actor.system;
        /* eslint-enable no-restricted-syntax */

        // Universal context flags every actor sheet wants (isGM, dh config). PC/NPC/ruleset
        // state lives on CharacterSheet because it's character-specific.
        this._prepareCommonContext(context);

        // Prepare characteristics with HUD data
        this._prepareCharacteristicsHUD(context);

        // Skill training rank config (system-specific)
        context.skillTrainingConfig = this._getSkillTrainingConfig();

        // Prepare skills
        this._prepareSkills(context);

        // Prepare items by category
        this._prepareItems(context);

        this._prepareSchemaSections(context);

        return context;
    }

    /**
     * Stored fields this sheet edits through the shared schema rows
     * (`templates/item/partial/schema-sections.hbs`) on top of its own templates;
     * null when its templates edit everything themselves.
     */
    static SCHEMA_LAYOUT: SchemaSheetLayout | null = null;

    /** The display label of a key in a map row (a skill's catalog name); null to use the langpack key. */
    schemaMapLabel(_mapPath: string, _key: string): string | null {
        return null;
    }

    /** The schema rows of this sheet's layout, as `schemaSections` (#735, #736). */
    _prepareSchemaSections(context: HandlebarsContext): void {
        const layout = (this.constructor as typeof BaseActorSheet).SCHEMA_LAYOUT;
        if (layout === null) return;
        const stored = this.actor.system._source;
        // A section for some lines only shows on an actor of one of them.
        const line = this.actor.system.gameSystem;
        const lineSections = layout.sections.filter((section) => section.gameSystems === undefined || section.gameSystems.includes(line));
        const sections = buildSchemaSections(
            { ...layout, sections: lineSections },
            this.actor.system.schema,
            isFormValue(stored) ? stored : undefined,
            (mapPath, key) => this.schemaMapLabel(mapPath, key),
        );
        // Actor sheets have no item-style edit mode (`inEditMode` is never set on
        // them), so a row live only in edit mode could never be edited: an NPC's
        // Custom Stat Overrides read as dead inputs. Every actor section is live
        // whenever the sheet is editable.
        context['schemaSections'] = sections.map((section) => ({ ...section, inPlay: true }));
    }

    /* -------------------------------------------- */

    /**
     * Augment context with the universal flags every actor sheet relies on.
     * Subclasses must NOT redeclare these — let inheritance do the work. If a
     * subclass needs to overlay ruleset / edit-mode / NPC flags, it should do
     * so in its own `_prepareContext` after the super call returns.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: context is the mixin-erased sheet→template payload Record<string,unknown>.
    protected _prepareCommonContext(context: Record<string, unknown>): void {
        context['isGM'] = game.user.isGM;
        // Edit mode is shared by every actor sheet (#toggleEditMode). Only the
        // character sheet used to expose it, so craft/loot `{{#if inEditMode}}`
        // blocks (Description editors) could never render.
        context['inEditMode'] = this.inEditMode;
        context['editable'] = this.isEditable;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- CONFIG.wh40k may be unset in test/Storybook environments before system init
        context['dh'] = CONFIG.wh40k ?? WH40K;
        // Portrait pool (#567): the re-roll / pin control on the portrait renders
        // only when the actor actually carries a pool (two or more effective
        // portraits) — a single-portrait actor shows nothing new.
        // eslint-disable-next-line no-restricted-syntax -- boundary: narrow the actor to the portrait-pool surface (img / system.portraits); the schema-only `portraits` slot is not on WH40KActorSystemData
        const portraitActor = this.actor as unknown as PortraitActorLike;
        context['hasPortraitPool'] = effectivePoolSize(portraitActor) > 1;
        context['portraitPinned'] = (portraitActor.system?.portraits?.pinned ?? null) !== null;
        // Portrait journal link (#590): the journal icon renders only when a link
        // resolves to an entry this user may view; an owner may clear an explicit one.
        const journalUuid = portraitJournalLink(this.actor);
        context['portraitJournal'] = journalUuid === null ? null : { uuid: journalUuid, canClear: this.actor.isOwner && hasExplicitJournalLink(this.actor) };
        // Token art toggle: an owner switches this actor's tokens between the
        // circular bust and the whole image (rules/token-art.ts).
        context['portraitTokenArt'] = this.actor.isOwner ? { full: this.actor.tokenArtMode === 'full' } : null;
        // The Fate total's breakdown (#689): hovering the Fate label lists each source.
        context['fateBreakdownTooltip'] = this.#statBreakdownTooltip('fate');
    }

    /**
     * A stat's breakdown (`getStatBreakdown`) as a `modifier` tooltip: the base,
     * then one row per source, under the stat's label and total.
     * @param {string} statKey  The stat to break down.
     * @returns {string | null}  The tooltip data, or null when the actor has no such stat.
     */
    #statBreakdownTooltip(statKey: string): string | null {
        const breakdown = this.actor.getStatBreakdown(statKey);
        if (breakdown === null) return null;
        return this.prepareModifierTooltip(`${breakdown.label}: ${breakdown.total}`, [
            { name: game.i18n.localize('WH40K.CharacteristicSetup.Base'), value: breakdown.base },
            ...breakdown.modifiers.map((modifier) => ({ name: modifier.source, value: modifier.value })),
        ]);
    }

    /* -------------------------------------------- */

    /**
     * Prepare characteristics with progress ring calculations.
     * @param {object} context  Context being prepared.
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: _context is the mixin-erased sheet→template payload Record<string,unknown>.
    _prepareCharacteristicsHUD(_context: Record<string, unknown>): void {
        // eslint-disable-next-line no-restricted-syntax -- boundary: characteristics is a DataModel field typed as a known-key object; cast to Record needed to iterate with string keys and HUD-augmented values
        const characteristics = this.actor.system.characteristics as Record<string, HudCharacteristic> | null | undefined;
        // Ordinary craft / voidcraft have no creature profile: the vehicle DataModel
        // defaults `characteristics` to null (animate craft populate it), and simpler
        // craft omit the block entirely (undefined). Guard both before iterating.
        if (characteristics == null) return;

        for (const [key, char] of Object.entries(characteristics)) {
            // Calculate advancement progress (0-5)
            const advanceProgress = char.advance / 5; // 0.0 to 1.0

            // SVG circle calculations (circumference = 2 * π * r, where r=52)
            const radius = 52;
            const circumference = 2 * Math.PI * radius; // ≈ 327
            char.progressCircumference = circumference;
            char.progressOffset = circumference * (1 - advanceProgress);
            char.advanceProgress = Math.round(advanceProgress * 100); // Percentage

            // Calculate XP cost for next advance (follows WH40K progression)
            // Simple: 100, Intermediate: 250, Trained: 500, Proficient: 750, Expert: 1000
            const nextAdvance = char.advance;
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: array index access may return undefined at runtime even when bounds-checked by the ternary
            char.nextAdvanceCost = (nextAdvance < 5 ? ADVANCE_XP_COSTS[nextAdvance] : 0) ?? 0;

            // Prepare tooltip data if not already present
            if (typeof char.tooltipData !== 'string' || char.tooltipData === '') {
                char.tooltipData = this.prepareCharacteristicTooltip(key, char);
            }

            // HUD display formatting - hudMod is the characteristic bonus (tens digit)
            char.hudMod = char.bonus !== 0 ? char.bonus : Math.floor(char.total / 10);
            char.hudTotal = char.total;

            // HUD State flags for visual styling (used by V1 HUD)
            char.hasBonus = char.modifier > 0;
            char.hasPenalty = char.modifier < 0;
            char.isMaxed = char.advance >= 5;

            // Calculate unnatural bonus if applicable
            const unnaturalMult = char.unnatural || 1;
            if (unnaturalMult > 1) {
                const baseBonus = Math.floor(char.total / 10);
                char.unnaturalBonus = baseBonus * unnaturalMult;
            }
        }
    }

    /* -------------------------------------------- */

    /** @override */
    override _onClose(options: ApplicationRenderOptions): void {
        // Save state before closing
        this._saveSheetState();

        super._onClose(options);

        // Clean up hook listener
        if (this._updateListener) {
            Hooks.off('updateActor', this._updateListener);
            this._updateListener = null;
        }

        // Clean up click-outside handler
        if (this._clickOutsideHandler) {
            document.removeEventListener('click', this._clickOutsideHandler);
            this._clickOutsideHandler = null;
        }

        // Clean up resize observer
        if (this._resizeObserver) {
            this._resizeObserver.disconnect();
            this._resizeObserver = null;
        }
    }

    /* -------------------------------------------- */
    /*  State Persistence                           */
    /* -------------------------------------------- */

    /**
     * Save current sheet state to actor flags.
     * Captures scroll positions, filter states, search terms, and window size.
     * @protected
     */
    _saveSheetState(): void {
        // A read-only sheet (a locked compendium actor, or one the user cannot
        // edit) has nowhere to persist to: the flag write is refused and throws
        // "You may not update documents in the locked compendium" on every close.
        if (!this.isEditable) return;

        // Capture scroll positions before saving
        this._captureScrollPositions();

        const scrollPositions: Record<string, number> = Object.fromEntries(this._scrollPositions);
        const state = {
            scrollPositions,
            windowSize: {
                width: this.position.width,
                height: this.position.height,
            },
        };

        // Use setFlag - this is async but we don't await it on close
        void this.actor.setFlag('wh40k-rpg', 'sheetState', state);
    }

    /**
     * Restore sheet state from actor flags.
     * Called after first render to restore previous state.
     * @returns {Promise<void>}
     * @protected
     */
    _restoreSheetState(): void {
        if (this._stateRestored) return;
        this._stateRestored = true;

        const state = getFlag<{
            scrollPositions?: Record<string, number>;
            windowSize?: { width?: number; height?: number };
        }>(this.actor, 'sheetState');
        if (!state) return;

        // Restore scroll positions
        if (state.scrollPositions) {
            this._scrollPositions = new Map(Object.entries(state.scrollPositions));
        }

        // Restore window size if different from default
        const winSize = state.windowSize;
        if (winSize?.width !== undefined && winSize.height !== undefined) {
            const ctor = this.constructor as typeof BaseActorSheet;
            const defaultPos = ctor.DEFAULT_OPTIONS.position;
            if (winSize.width !== defaultPos?.width || winSize.height !== defaultPos.height) {
                this.setPosition({
                    width: winSize.width,
                    height: winSize.height,
                });
            }
        }

        // Apply filter states to DOM after a brief delay to ensure elements exist
        setTimeout(() => this._applyRestoredState(), 50);
    }

    /**
     * Apply restored state to DOM elements.
     * @protected
     */
    _applyRestoredState(): void {
        const root = this.element;
        // Apply equipment filters
        {
            const eqFilter = this._equipmentFilter;
            const searchInput = root.querySelector<HTMLInputElement>('.wh40k-equipment-search');
            const typeFilter = root.querySelector<HTMLSelectElement>('.wh40k-equipment-type-filter');
            const statusFilter = root.querySelector<HTMLSelectElement>('.wh40k-equipment-status-filter');

            if (searchInput !== null && eqFilter.search !== '') {
                searchInput.value = eqFilter.search;
            }
            if (typeFilter !== null && eqFilter.type !== '') {
                typeFilter.value = eqFilter.type;
            }
            if (statusFilter !== null && eqFilter.status !== '') {
                statusFilter.value = eqFilter.status;
            }

            // Trigger filter if any values are set
            if (eqFilter.search !== '' || eqFilter.type !== '' || eqFilter.status !== '') {
                searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }

        // Apply skills filters
        {
            const skFilter = this._skillsFilter;
            const searchInput = root.querySelector<HTMLInputElement>('.wh40k-skills-search');
            const charFilter = root.querySelector<HTMLSelectElement>('.wh40k-skills-char-filter');
            const trainingFilter = root.querySelector<HTMLSelectElement>('.wh40k-skills-training-filter');

            if (searchInput !== null && skFilter.search !== '') {
                searchInput.value = skFilter.search;
            }
            if (charFilter !== null && skFilter.characteristic !== '') {
                charFilter.value = skFilter.characteristic;
            }
            if (trainingFilter !== null && skFilter.training !== '') {
                trainingFilter.value = skFilter.training;
            }

            // Trigger filter if any values are set
            if (skFilter.search !== '' || skFilter.characteristic !== '' || skFilter.training !== '') {
                searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }

        // Apply scroll positions
        this._applyScrollPositions();
    }

    /**
     * Capture current scroll positions of scrollable containers.
     * @protected
     */
    _captureScrollPositions(): void {
        // `this.element` is null after Foundry tears the DOM down — _onClose still
        // runs _saveSheetState (we need to persist scroll positions) but there is
        // nothing left to read by then. Skip silently.
        const root = this.element as HTMLElement | null;
        if (root === null) return;

        // Common scrollable containers
        const scrollableSelectors = [
            '.wh40k-body',
            '.wh40k-skills-columns',
            '.wh40k-all-items-grid',
            '.wh40k-talents-grid',
            '.scrollable',
            '[data-scrollable]',
        ];

        scrollableSelectors.forEach((selector) => {
            const elements = root.querySelectorAll<HTMLElement>(selector);
            elements.forEach((el, index) => {
                const key = `${selector}-${index}`;
                if (el.scrollTop > 0) {
                    this._scrollPositions.set(key, el.scrollTop);
                }
            });
        });
    }

    /**
     * Apply saved scroll positions to scrollable containers.
     * @protected
     */
    _applyScrollPositions(): void {
        if (this._scrollPositions.size === 0) return;
        const root = this.element as HTMLElement | null;
        if (root === null) return;

        const scrollableSelectors = [
            '.wh40k-body',
            '.wh40k-skills-columns',
            '.wh40k-all-items-grid',
            '.wh40k-talents-grid',
            '.scrollable',
            '[data-scrollable]',
        ];

        scrollableSelectors.forEach((selector) => {
            const elements = root.querySelectorAll<HTMLElement>(selector);
            elements.forEach((el, index) => {
                const key = `${selector}-${index}`;
                const savedPosition = this._scrollPositions.get(key);
                if (savedPosition !== undefined) {
                    el.scrollTop = savedPosition;
                }
            });
        });
    }

    /* -------------------------------------------- */

    /**
     * Prepare skills context for rendering.
     * @param {object} context  Context being prepared.
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: context is the mixin-erased sheet→template payload Record<string,unknown>.
    _prepareSkills(context: Record<string, unknown>): void {
        const skills = this.actor.system.skills;
        const characteristics = this.actor.system.characteristics;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: skills/characteristics are absent on craft/voidcraft, whose system extends the vehicle base directly; the system type is broad
        if (skills === undefined || characteristics === undefined) return;

        // Apply filters
        const filters = this._skillsFilter;
        const filterSearch = typeof filters.search === 'string' ? filters.search : '';
        const filterCharacteristic = typeof filters.characteristic === 'string' ? filters.characteristic : '';
        const filterTraining = typeof filters.training === 'string' ? filters.training : '';
        const systemSkillKeys = this.actor.systemSkillKeys();
        const visibleSkills = (Object.entries(skills) as Array<[string, SkillLike]>).filter(([key, data]) => {
            if (data.hidden === true) return false;
            if (systemSkillKeys !== null && !systemSkillKeys.has(key)) return false;

            // Search filter
            if (filterSearch !== '') {
                const searchLower = filterSearch.toLowerCase();
                const labelRaw = typeof data.label === 'string' && data.label !== '' ? data.label : key;
                const label = labelRaw.toLowerCase();
                if (!label.includes(searchLower)) return false;
            }

            // Characteristic filter
            if (filterCharacteristic !== '' && data.characteristic !== filterCharacteristic) {
                return false;
            }

            // Training filter
            if (filterTraining !== '') {
                const level = this._getTrainingLevel(data);
                if (filterTraining === 'trained' && level < 1) return false;
                if (filterTraining === 'untrained' && level > 0) return false;
            }

            return true;
        });

        // Sort by label
        visibleSkills.sort((a, b) => {
            const labelA = typeof a[1].label === 'string' && a[1].label !== '' ? a[1].label : a[0];
            const labelB = typeof b[1].label === 'string' && b[1].label !== '' ? b[1].label : b[0];
            return compareNames(labelA, labelB, game.i18n.lang);
        });

        // Split into categories
        const standard: Array<[string, SkillLike]> = [];
        const specialist: Array<[string, SkillLike]> = [];

        for (const [key, data] of visibleSkills) {
            // Augment with computed properties
            this._augmentSkillData(key, data, characteristics);

            if (data.entries !== undefined) {
                // Specialist skill - process entries
                // eslint-disable-next-line no-restricted-syntax -- boundary: DataModel skill entries field is untyped; narrowed below via Array.isArray guard.
                const rawEntries: unknown = data.entries;
                const entryList: SkillLike[] = Array.isArray(rawEntries)
                    ? (rawEntries as SkillLike[])
                    : typeof rawEntries === 'object' && rawEntries !== null
                    ? (Object.values(rawEntries) as SkillLike[])
                    : [];
                const plainEntries: SkillLike[] = entryList.map((entry, entryIndex) => {
                    if (typeof entry === 'string') {
                        const stringEntry: SkillLike = {
                            name: entry,
                            slug: toCamelCase(entry),
                            basic: data.advanced !== true,
                            trained: false,
                            plus10: false,
                            plus20: false,
                            bonus: 0,
                            notes: '',
                            cost: 0,
                            current: 0,
                            skillKey: key, // Store skill key for template access
                            entryIndex: entryIndex, // Store index for template access
                        };
                        if (data.characteristic !== undefined) stringEntry.characteristic = data.characteristic;
                        if (data.advanced !== undefined) stringEntry.advanced = data.advanced;
                        return stringEntry;
                    }

                    const normalized: SkillLike = { ...entry };
                    const candidateName =
                        typeof normalized['name'] === 'string' && normalized['name'] !== ''
                            ? normalized['name']
                            : typeof normalized.label === 'string' && normalized.label !== ''
                            ? normalized.label
                            : typeof normalized['slug'] === 'string'
                            ? normalized['slug']
                            : '';
                    normalized['name'] = candidateName;
                    if ((typeof normalized['slug'] !== 'string' || normalized['slug'] === '') && candidateName !== '') {
                        normalized['slug'] = toCamelCase(candidateName);
                    }
                    if (normalized.characteristic === undefined || normalized.characteristic === '') {
                        if (data.characteristic !== undefined) normalized.characteristic = data.characteristic;
                    }
                    if (normalized.advanced === undefined) {
                        if (data.advanced !== undefined) normalized.advanced = data.advanced;
                    }
                    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- ??= blocked by no-restricted-syntax; explicit if-assignment is correct here.
                    if (normalized.basic === undefined) {
                        normalized.basic = data.advanced !== true;
                    }
                    // Store skill key and index for template access
                    normalized['skillKey'] = key;
                    normalized['entryIndex'] = entryIndex;
                    return normalized;
                });

                // Check favorite status for specialist skills
                const specialistFavorites = getFlag<string[]>(this.actor, 'favoriteSpecialistSkills') ?? [];

                plainEntries.forEach((entry) => {
                    this._augmentSkillData(key, entry, characteristics, data);
                    // Check if this specialist entry is a favorite
                    const favoriteKey = `${String(entry['skillKey'])}:${String(entry['entryIndex'])}`;
                    entry.isFavorite = specialistFavorites.includes(favoriteKey);
                });

                // // Get suggested specializations from compendium for autocomplete
                // data.suggestedSpecializations = this._getSkillSuggestions(key);

                // Create plain object with converted entries
                // eslint-disable-next-line no-restricted-syntax -- boundary: mixin-chain type-erasure forces double cast to satisfy SkillLike index signature.
                specialist.push([key, { ...data, entries: plainEntries } as unknown as SkillLike]);
            } else {
                // Standard skill
                standard.push([key, data]);
            }
        }

        // DH2e (and the other d100 lines in this codebase) have no separate "Advanced Skills"
        // tier — every skill rolls on its characteristic with the usual untrained penalty.
        // All standard skills render from the flat `standard` list into one width-responsive
        // grid (#267); the previously separate `advancedUntrained` slice is retained as an
        // empty array so consumers that still read it don't break. See issue #2.
        const advancedUntrained: typeof standard = [];

        // Check if any specialist skill has entries (for empty state display)
        const hasSpecialistEntries = specialist.some(([_, skillData]) => {
            const entries = skillData.entries;
            return Array.isArray(entries) && entries.length > 0;
        });

        context['skillLists'] = { standard, trainedStandard: standard, advancedUntrained, specialist, hasSpecialistEntries };
    }

    /**
     * Map characteristic short names to full keys.
     * @param {string} short  Short name (e.g., "Ag", "WS")
     * @returns {string}  Full characteristic key (e.g., "agility", "weaponSkill")
     * @private
     */
    _charShortToKey(short: string): string {
        // Use the same map as CommonTemplate for consistency
        const map: Record<string, string> = {
            WS: 'weaponSkill',
            BS: 'ballisticSkill',
            S: 'strength',
            T: 'toughness',
            Ag: 'agility',
            Int: 'intelligence',
            Per: 'perception',
            WP: 'willpower',
            Fel: 'fellowship',
            Inf: 'influence',
        };
        return map[short] || short.toLowerCase();
    }

    /**
     * Augment skill data with computed display properties.
     * @param {string} key  Skill key
     * @param {object} data  Skill or entry data
     * @param {object} characteristics  Actor characteristics
     * @param {object} [parentSkill]  Parent skill for specialist entries
     * @protected
     */
    _augmentSkillData(key: string, data: SkillLike, characteristics: Record<string, CharacteristicLike>, parentSkill: SkillLike | null = null): void {
        const charShort = String(data.characteristic ?? parentSkill?.characteristic ?? 'S');
        const charKey = this._charShortToKey(charShort);
        const char = characteristics[charKey];

        // Training level (0-4)
        data.trainingLevel = this._getTrainingLevel(data);

        // Training indicators for template iteration
        const config = this._getSkillTrainingConfig();
        data['trainingIndicators'] = config.map((rank) => ({
            key: rank.key,
            label: rank.label,
            tooltip: rank.tooltip,
            active: (data.trainingLevel ?? 0) >= rank.level,
        }));

        // Characteristic short name
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: Record<string,CharacteristicLike> index may return undefined at runtime
        data.charShort = char !== undefined && char.short !== '' ? char.short : charKey;

        // Breakdown string for tooltip/title
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: Record<string,CharacteristicLike> index may return undefined at runtime
        data.breakdown = char !== undefined ? this._getSkillBreakdown(data, char) : '';

        // Tooltip data (JSON string)
        data.tooltipData = this.prepareSkillTooltip(key, data, characteristics);

        // Favourite marker. An untrained advanced skill is hidden from favourites
        // for display only — preparing render context must never write to the
        // actor (a setFlag here re-rendered the sheet and silently pruned the list).
        const favorites = getFlag<string[]>(this.actor, 'favoriteSkills') ?? [];
        data.isFavorite = favorites.includes(key) && this._isFavouriteEligible(data);

        // Check if advanced skill is granted (for locking)
        data.isGranted = this._isSkillGranted(key, data);
    }

    /**
     * Get skill training rank definitions for the current game system.
     * Override in subclasses for system-specific ranks.
     * Each rank maps a training level (1+) to its display label, tooltip, and bonus.
     * @returns {Array<{level: number, key: string, label: string, tooltip: string, bonus: number}>}
     * @protected
     */
    _getSkillTrainingConfig(): Array<{ level: number; key: string; label: string; tooltip: string; bonus: number }> {
        // The actor's own line's ladder; per-system sheet classes install the same
        // lookup directly (game-system-sheets.ts). RT's career ladder when unresolved.
        const systemId = firstSystemId(this.actor) ?? 'rt';
        return (SystemConfigRegistry.getOrNull(systemId) ?? SystemConfigRegistry.get('rt')).getLocalizedSkillRanks();
    }

    /**
     * Get training level from skill data.
     * @param {object} skill  Skill or entry data
     * @returns {number}  Training level (0-4)
     * @protected
     */
    _getTrainingLevel(skill: SkillLike): number {
        if (skill.plus30 === true) return 4;
        if (skill.plus20 === true) return 3;
        if (skill.plus10 === true) return 2;
        if (skill.trained === true) return 1;
        return 0;
    }

    /** Whether a skill may show as a favourite: untrained advanced skills cannot be used, so they never do. */
    _isFavouriteEligible(skill: SkillLike): boolean {
        return !(skill.advanced === true && this._getTrainingLevel(skill) === 0);
    }

    /**
     * Get skill breakdown string for display.
     * @param {object} skill  Skill data
     * @param {object} char  Characteristic data
     * @returns {string}  Breakdown string
     * @protected
     */
    _getSkillBreakdown(skill: SkillLike, char: CharacteristicLike | undefined): string {
        const charTotal = char?.total ?? 0;
        const level = this._getTrainingLevel(skill);
        const baseValue = level > 0 ? charTotal : Math.floor(charTotal / 2);
        const trainingBonus = level >= 4 ? 30 : level >= 3 ? 20 : level >= 2 ? 10 : 0;
        const bonus = skill.bonus ?? 0;
        const charLabel = char?.short !== undefined && char.short !== '' ? char.short : skill.characteristic ?? '';

        const parts: string[] = [];
        if (level > 0) {
            parts.push(`${charLabel}: ${charTotal}`);
        } else {
            parts.push(`${charLabel}: ${charTotal}/2 = ${baseValue}`);
        }
        if (trainingBonus > 0) parts.push(`Training: +${trainingBonus}`);
        if (bonus !== 0) parts.push(`Bonus: ${formatSigned(bonus)}`);

        return parts.join(', ');
    }

    // /**
    //  * Get suggested specializations for a skill from the compendium.
    //  * @param {string} skillKey  Skill key (e.g., "commonLore", "trade")
    //  * @returns {string[]}  Array of suggested specialization names
    //  * @protected
    //  */
    // _getSkillSuggestions(skillKey) {
    //     // Access the tooltip system's cached skill descriptions
    //     const tooltips = game.wh40k?.tooltips;
    //     if (!tooltips) return [];
    //
    //     // Get skill description from compendium cache
    //     const skillDesc = tooltips.getSkillDescription(skillKey);
    //     if (!skillDesc) return [];
    //
    //     // Return specializations array if it exists
    //     return skillDesc.specializations || [];
    // }

    /**
     * Check if skill is granted by talents, traits, or origin paths.
     * Basic skills are always granted. Advanced skills need explicit grants.
     * @param {string} skillKey  Skill key
     * @param {object} skillData  Skill data object
     * @returns {boolean}  True if skill is granted (or is basic)
     * @protected
     */
    _isSkillGranted(_skillKey: string, skillData: SkillLike): boolean {
        // Basic skills are always granted
        if (skillData.advanced !== true) return true;

        // Advanced skills need to check for grants
        // Check if any training level is set (means granted at some point)
        if (skillData.trained === true || skillData.plus10 === true || skillData.plus20 === true) return true;

        // Check if granted by talents/traits/origin paths
        // This is a simplified check - a more complete implementation would scan
        // all talents, traits, and origin paths for skill grants
        const skillLabel = typeof skillData.label === 'string' ? skillData.label.toLowerCase() : '';
        if (skillLabel === '') return false;
        type SkillGrantsBearing = { grants?: { skills?: Array<{ name?: string } | string> } };
        const items = this.actor.items;
        for (const item of items) {
            const sys: SkillGrantsBearing = item.system as SkillGrantsBearing;
            const skillGrants = sys.grants?.skills;
            if (skillGrants === undefined) continue;
            for (const grant of skillGrants) {
                const grantName = typeof grant === 'string' ? grant : grant.name;
                if (grantName === undefined || grantName === '') continue;
                if (grantName.toLowerCase() === skillLabel) {
                    return true;
                }
            }
        }

        return false;
    }

    /* -------------------------------------------- */
    /*  Talents Preparation                         */
    /* -------------------------------------------- */

    /**
     * Prepare talents context for rendering.
     * @returns {Object} Talents data with grouping
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: returns sheet→template payload Record<string,unknown> consumed by Handlebars.
    _prepareTalentsContext(): Record<string, unknown> {
        const talents = this.actor.items.filter((i) => (i.type as string) === 'talent');
        const traits = this.actor.items.filter((i) => (i.type as string) === 'trait');

        // Augment with display properties
        const augmentedTalents = talents.map((t) => this._augmentTalentData(t as TalentLike));
        const augmentedTraits = traits.map((t) => this._augmentTraitData(t as TraitLike));

        // Order alphabetically by display name before grouping, so the flat lists
        // and the per-tier / category groups all render A→Z regardless of the
        // actor's item insertion order.
        const lang = game.i18n.lang;
        sortByDisplayName(augmentedTalents, lang);
        sortByDisplayName(augmentedTraits, lang);

        // Group by tier
        const groupedByTier = this._groupTalentsByTier(augmentedTalents);

        // Extract unique categories
        const categories = this._getTalentCategories(talents as TalentLike[]);

        return {
            talents: augmentedTalents,
            traits: augmentedTraits,
            groupedByTier,
            categories,
            tiers: [1, 2, 3],
            talentsCount: talents.length,
            traitsCount: traits.length,
        };
    }

    /**
     * Augment talent with display properties.
     * @param {TalentData} talent  Talent item
     * @returns {Object} Augmented talent data
     * @protected
     */
    _augmentTalentData(talent: TalentLike): TalentDisplay {
        // Check if this talent is favorited
        const favorites = getFlag<string[]>(this.actor, 'favoriteTalents') ?? [];
        const isFavorite = talent.id !== null && talent.id !== '' ? favorites.includes(talent.id) : false;

        // Build tooltip text from description/benefit
        // Handle cases where these might be objects (ProseMirror) or undefined
        const rawBenefit = talent.system.benefit;
        const rawDescription = talent.system.description;
        const benefit = typeof rawBenefit === 'string' ? rawBenefit : '';
        const description = typeof rawDescription === 'string' ? rawDescription : '';

        let tooltipText = talent.name;
        if (benefit !== '') {
            // Strip HTML tags for tooltip
            tooltipText = benefit.replace(/<[^>]*>/g, '').trim();
        } else if (description !== '') {
            tooltipText = description.replace(/<[^>]*>/g, '').trim();
        }
        // Truncate if too long
        if (tooltipText.length > 200) {
            tooltipText = `${tooltipText.substring(0, 197)}...`;
        }

        const sys = talent.system;
        const tier = sys.tier ?? 0;
        const cost = sys.cost ?? 0;
        return {
            id: talent.id,
            _id: talent._id,
            name: talent.name,
            img: talent.img,
            type: talent.type,
            system: sys,
            tierLabel: sys.tierLabel ?? `Tier ${tier}`,
            categoryLabel: sys.categoryLabel ?? '',
            fullName: sys.fullName ?? talent.name,
            aptitudesLabel: this._formatAptitudes(sys.aptitudes ?? []),
            prerequisitesLabel: sys.prerequisitesLabel ?? '',
            hasPrerequisites: sys.hasPrerequisites ?? false,
            costLabel: cost > 0 ? `${cost} XP` : '—',
            isFavorite: isFavorite,
            flags: talent.flags,
            tooltipText: tooltipText,
        };
    }

    /**
     * Augment trait with display properties.
     * @param {Item} trait  Trait item
     * @returns {Object} Augmented trait data
     * @protected
     */
    _augmentTraitData(trait: TraitLike): TraitDisplay {
        const sys = trait.system;
        const level = sys.level ?? 0;
        const category = sys.category ?? 'general';
        return {
            id: trait.id,
            _id: trait._id,
            name: trait.name,
            img: trait.img,
            type: trait.type,
            system: sys,
            fullName: sys.fullName ?? trait.name,
            categoryLabel: sys.categoryLabel ?? '',
            hasLevel: sys.hasLevel ?? false,
            levelLabel: level > 0 ? `(${level})` : '',
            isVariable: sys.isVariable ?? false,
            categoryIcon: this._getTraitIcon(category),
            categoryColor: this._getTraitCategoryColor(category),
            hosting: this.#hostingButton(trait),
        };
    }

    /** The GM's button on a trait that enters a body (#763): whether its bearer is in one, and what a press does. */
    #hostingButton(trait: TraitLike): { active: boolean; label: string } | null {
        if (!game.user.isGM || hostingSpecOf(trait.system) === null) return null;
        const host = hostNameOf(this.actor);
        return host === null
            ? { active: false, label: game.i18n.localize('WH40K.Hosting.Enter') }
            : { active: true, label: game.i18n.format('WH40K.Hosting.Leave', { host }) };
    }

    /**
     * Group talents by tier for display.
     * @param {Object[]} talents  Array of talent objects
     * @returns {Object[]} Array of tier groups
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: returns sheet→template payload where talent group shape is untyped Handlebars data.
    _groupTalentsByTier(talents: TalentDisplay[]): Record<string, unknown>[] {
        // eslint-disable-next-line no-restricted-syntax -- boundary: same template-payload shape for talent groups.
        type TalentGroup = { tier: number; tierLabel: string; talents: Array<Record<string, unknown>> };
        const groups: Map<number, TalentGroup> = new Map();

        for (const talent of talents) {
            const sys = talent.system;
            const tier = Number(sys.tier ?? 0);
            let group = groups.get(tier);
            if (group === undefined) {
                group = {
                    tier,
                    tierLabel: talent.tierLabel !== undefined && talent.tierLabel !== '' ? talent.tierLabel : `Tier ${tier}`,
                    talents: [],
                };
                groups.set(tier, group);
            }
            group.talents.push(talent);
        }

        // Convert to sorted array
        return Array.from(groups.values()).sort((a, b) => a.tier - b.tier);
    }

    /**
     * Extract unique categories from talents.
     * @param {Item[]} talents  Array of talent items
     * @returns {string[]} Sorted unique categories
     * @protected
     */
    _getTalentCategories(talents: TalentLike[]): string[] {
        const categories = new Set<string>();
        for (const talent of talents) {
            const cat = talent.system.category;
            if (cat !== undefined && cat !== '') {
                categories.add(cat);
            }
        }
        return Array.from(categories).sort();
    }

    /**
     * Format aptitudes array as readable string.
     * @param {string[]} aptitudes  Array of aptitude names
     * @returns {string} Formatted string
     * @protected
     */
    _formatAptitudes(aptitudes: string[]): string {
        if (aptitudes.length === 0) return '—';
        return aptitudes.join(', ');
    }

    /* -------------------------------------------- */
    /*  Traits Preparation Methods                  */
    /* -------------------------------------------- */

    /**
     * Prepare context data for traits tab/panel.
     * @param {object} context  Base context
     * @returns {object} Augmented context with traits data
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: context and return value are the mixin-erased sheet→template payload Record<string,unknown>.
    _prepareTraitsContext(context: Record<string, unknown>): Record<string, unknown> {
        const traits = (context['items'] as TraitLike[]).filter((i) => i.type === 'trait');

        // Apply filters if present
        let filteredTraits = traits;
        const filter = this._traitsFilter;

        if (filter.search !== '') {
            const search = filter.search.toLowerCase();
            filteredTraits = filteredTraits.filter((t) => t.name.toLowerCase().includes(search));
        }

        if (filter.category !== '' && filter.category !== 'all') {
            filteredTraits = filteredTraits.filter((t) => t.system.category === filter.category);
        }

        if (filter.hasLevel) {
            filteredTraits = filteredTraits.filter((t) => t.system.hasLevel === true);
        }

        // Augment with display properties, ordered alphabetically by display name
        // (locale-aware) before grouping so each category group renders A→Z.
        const augmentedTraits = sortByDisplayName(
            filteredTraits.map((t) => this._augmentTraitData(t)),
            game.i18n.lang,
        );

        // Group by category
        const groupedByCategory = this._groupTraitsByCategory(augmentedTraits);

        // Extract unique categories
        const categories = this._getTraitCategories(traits);

        return {
            ...context,
            traits: augmentedTraits,
            groupedByCategory,
            categories,
            traitsCount: traits.length,
            filter: filter,
        };
    }

    /**
     * Group traits by category for display.
     * @param {Object[]} traits  Array of trait objects
     * @returns {Object[]} Array of category groups
     * @protected
     */
    _groupTraitsByCategory(traits: TraitDisplay[]): TraitGroup[] {
        const groups: Record<TraitCategoryKey, TraitGroup> = {
            creature: { category: 'creature', categoryLabel: 'Creature', traits: [] },
            character: { category: 'character', categoryLabel: 'Character', traits: [] },
            elite: { category: 'elite', categoryLabel: 'Elite', traits: [] },
            unique: { category: 'unique', categoryLabel: 'Unique', traits: [] },
            origin: { category: 'origin', categoryLabel: 'Origin Path', traits: [] },
            general: { category: 'general', categoryLabel: 'General', traits: [] },
        };

        const validCategories: ReadonlySet<TraitCategoryKey> = new Set(Object.keys(groups) as TraitCategoryKey[]);
        for (const trait of traits) {
            const raw = trait.system.category;
            const category: TraitCategoryKey =
                typeof raw === 'string' && raw !== '' && validCategories.has(raw as TraitCategoryKey) ? (raw as TraitCategoryKey) : 'general';
            groups[category].traits.push(trait);
        }

        // Convert to array and filter out empty groups
        return Object.values(groups).filter((group) => group.traits.length > 0);
    }

    /**
     * Get unique trait categories from traits list.
     * @param {Array<Item>} traits  Trait items
     * @returns {Array<Object>} Category options
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: traits and return value use Record<string,unknown> to satisfy Handlebars template-payload shape.
    _getTraitCategories(traits: Array<Record<string, unknown> & { system: { category?: string } }>): Record<string, unknown>[] {
        const categories = new Set<string>();
        for (const trait of traits) {
            const cat = trait.system.category;
            categories.add(cat !== undefined && cat !== '' ? cat : 'general');
        }

        return Array.from(categories)
            .sort()
            .map((cat: string) => ({
                value: cat,
                label: this._getCategoryLabel(cat),
            }));
    }

    /**
     * Get icon for trait category.
     * @param {string} category  Trait category
     * @returns {string} Font Awesome icon class
     * @protected
     */
    _getTraitIcon(category: string): string {
        const icons: Record<TraitCategoryKey, string> = {
            creature: 'fa-paw',
            character: 'fa-user-shield',
            elite: 'fa-star',
            unique: 'fa-gem',
            origin: 'fa-route',
            general: 'fa-shield-alt',
        };
        return icons[category as TraitCategoryKey] || 'fa-shield-alt';
    }

    /**
     * Get color class for trait category.
     * @param {string} category  Trait category
     * @returns {string} CSS class
     * @protected
     */
    _getTraitCategoryColor(category: string): string {
        const colors: Record<TraitCategoryKey, string> = {
            creature: 'trait-creature',
            character: 'trait-character',
            elite: 'trait-elite',
            unique: 'trait-unique',
            origin: 'trait-origin',
            general: 'trait-general',
        };
        return colors[category as TraitCategoryKey] || 'trait-general';
    }

    /**
     * Get label for category.
     * @param {string} category  Category key
     * @returns {string} Human-readable label
     * @protected
     */
    _getCategoryLabel(category: string): string {
        const labels: Record<TraitCategoryKey, string> = {
            creature: 'Creature',
            character: 'Character',
            elite: 'Elite',
            unique: 'Unique',
            origin: 'Origin Path',
            general: 'General',
        };
        return labels[category as TraitCategoryKey] || 'General';
    }

    /* -------------------------------------------- */

    /**
     * Prepare items display across the sheet.
     * @param {object} context  Context being prepared.
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: context is the mixin-erased sheet→template payload Record<string,unknown>.
    _prepareItems(context: Record<string, unknown>): void {
        const itemsByType: Record<string, WH40KItem[] | undefined> = {};

        for (const item of this.actor.items) {
            const type = item.type;
            const bucket = itemsByType[type];
            if (bucket === undefined) {
                itemsByType[type] = [item];
            } else {
                bucket.push(item);
            }
        }

        // Sort each category
        for (const items of Object.values(itemsByType)) {
            items?.sort((a, b) => compareNames(a.name, b.name, game.i18n.lang));
        }

        context['itemsByType'] = itemsByType;

        // Create common item categories
        context['weapons'] = itemsByType['weapon'] ?? [];
        context['armourItems'] = itemsByType['armour'] ?? [];
        context['talents'] = itemsByType['talent'] ?? [];
        context['traits'] = itemsByType['trait'] ?? [];
        context['gearItems'] = itemsByType['gear'] ?? [];
        context['psychicPowers'] = itemsByType['psychicPower'] ?? [];
        context['cybernetics'] = itemsByType['cybernetic'] ?? [];
        context['conditions'] = itemsByType['condition'] ?? [];
    }

    /* -------------------------------------------- */
    /*  Event Listeners and Handlers                */
    /* -------------------------------------------- */

    // /**
    //  * Handle form submission - override from ApplicationV2.
    //  * @param {FormDataExtended} formData   The parsed form data
    //  * @param {SubmitEvent} event           The form submission event
    //  * @returns {Promise<void>}
    //  * @override
    //  * @protected
    //  */
    // async #onSubmitForm(formData, event) {
    //     // Update the actor with the form data
    //     await this.document.update(formData.object);
    // }

    /* -------------------------------------------- */

    /** @inheritDoc */
    override async _onRender(context: HandlebarsContext, options: ApplicationRenderOptions): Promise<void> {
        await super._onRender(context, options);

        // Restore sheet state on first render
        if (!this._stateRestored) {
            this._restoreSheetState();
        }

        // Add wh40k-sheet class to the form element for CSS styling
        this.element.classList.add('wh40k-sheet');

        // A schema row repeating a field the template (or an earlier row) already edits
        // would submit it twice and fail the whole update (an NPC's personality skills).
        dropDuplicateSchemaRows(this.element);

        const open = this.tabGroups['primary'];
        this._staleTabs = staleTabs(this._staleTabs, this.#tabParts, (options as { parts?: string[] }).parts ?? [], open);
        // A tab opened while this render was under way was not part of it.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- parser mismatch: tsconfig.json has noUncheckedIndexedAccess on, the lint project has it off
        if (open !== undefined && this._staleTabs.has(open)) void this.#redrawOpenTab(open);

        // Prevent browser/full-form submit. Actor sheets update fields directly. One shared
        // handler, so the window element, which outlives re-renders, carries it once (#747).
        this.element.addEventListener('submit', blockFormSubmit);

        this._bindDirectFormUpdates();

        // Setup document update listener for visual feedback
        if (!this._updateListener) {
            this._updateListener = (document, changes, _, userId) => {
                // Only animate changes from other users or from form submission
                if (document.id === this.actor.id && userId !== game.userId) {
                    this.visualizeChanges(changes);
                }
            };
            Hooks.on('updateActor', this._updateListener);
        }

        // Detect stat changes and trigger animations
        this._detectAndAnimateChanges();

        // Handle delta inputs for numeric fields
        if (this.isEditable) {
            this.element.querySelectorAll('input[type="text"][data-dtype="Number"]').forEach((i) => {
                i.addEventListener('change', this._onChangeInputDelta.bind(this));
            });
        }

        // Auto-select number input values on focus for easy editing
        setupNumberInputAutoSelect(this.element);

        // Inline-edit: dblclick text to edit, save button to commit
        this.element.querySelectorAll<HTMLElement>('[data-inline-edit]').forEach((wrap) => {
            const input = wrap.querySelector<HTMLInputElement>('.wh40k-inline-edit-input');
            const textEl = wrap.querySelector<HTMLElement>('.wh40k-inline-edit-text');
            const saveBtn = wrap.querySelector<HTMLButtonElement>('[data-inline-edit-save]');
            if (!input || !saveBtn) return;

            const enterEdit = (): void => {
                input.removeAttribute('readonly');
                wrap.classList.add('is-editing');
                input.focus();
                input.select();
            };
            const exitEdit = (): void => {
                input.setAttribute('readonly', 'readonly');
                wrap.classList.remove('is-editing');
            };

            // Double-click on text span or the wrapper enters edit mode
            if (textEl) textEl.addEventListener('dblclick', enterEdit);
            wrap.addEventListener('dblclick', enterEdit);
            // dblclick on the input itself (for inline-edits without text span)
            input.addEventListener('dblclick', enterEdit);

            input.addEventListener('blur', (event) => {
                window.setTimeout(() => {
                    if (document.activeElement !== input && !wrap.contains(document.activeElement)) {
                        exitEdit();
                    }
                }, 0);
                void event;
            });
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    input.blur();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    exitEdit();
                }
            });
            saveBtn.addEventListener('mousedown', (event) => event.preventDefault());
            saveBtn.addEventListener('click', () => {
                input.blur();
            });

            // Auto-enter edit mode if data-inline-edit-start is set (blank fields)
            if (wrap.hasAttribute('data-inline-edit-start')) enterEdit();
        });

        // Set up drag handlers for items
        // Note: Talent panel rows (wh40k-tp_row) are excluded by EnhancedDragDropMixin
        this.element.querySelectorAll('[data-item-id]').forEach((el: Element) => {
            const datasetItemId = (el as HTMLElement).dataset['itemId'];
            if (datasetItemId !== undefined && datasetItemId !== '') {
                // Skip if this element or any ancestor is a talent row
                if (el.closest('.wh40k-tp_row') !== null || el.closest('.wh40k-talent-row') !== null) return;
                if (el.closest('[data-disable-drag="true"]') !== null || el.closest('.wh40k-panel-backpack-split') !== null) return;

                el.setAttribute('draggable', 'true');
                el.addEventListener('dragstart', (event) => this._onDragItem(event as DragEvent), false);
            }
        });

        // Item action handlers
        // These use .item-edit, .item-delete, .item-vocalize classes
        this.element.querySelectorAll('.item-edit').forEach((el) => {
            el.addEventListener('click', (event) => {
                const ct = event.currentTarget as HTMLElement;
                // A control inside the row (draw/stow, drop, a quantity field) acts on its own; it must not also open the item.
                if (isNestedControlClick(event.target, ct)) return;
                const itemId = ct.dataset['itemId'] ?? ct.closest('[data-item-id]')?.getAttribute('data-item-id');
                if (itemId !== null && itemId !== undefined && itemId !== '') BaseActorSheet.#itemEdit.call(this, event, ct);
            });
        });

        this.element.querySelectorAll('.item-delete').forEach((el) => {
            el.addEventListener('click', (event) => {
                const ct = event.currentTarget as HTMLElement;
                const itemId = ct.dataset['itemId'] ?? ct.closest('[data-item-id]')?.getAttribute('data-item-id');
                if (itemId !== null && itemId !== undefined && itemId !== '') void BaseActorSheet.#itemDelete.call(this, event, ct);
            });
        });

        this.element.querySelectorAll('.item-vocalize').forEach((el) => {
            el.addEventListener('click', (event) => {
                const ct = event.currentTarget as HTMLElement;
                const itemId = ct.dataset['itemId'] ?? ct.closest('[data-item-id]')?.getAttribute('data-item-id');
                if (itemId !== null && itemId !== undefined && itemId !== '') void BaseActorSheet.#itemVocalize.call(this, event, ct);
            });
        });

        // Panel toggle handlers
        // These use .sheet-control__hide-control class with data-toggle attribute
        this.element.querySelectorAll('.sheet-control__hide-control').forEach((el) => {
            el.addEventListener('click', (event) => {
                void this._onPanelToggle(event);
            });
        });

        // Click-outside handler to close characteristic HUD dropdowns
        this._setupClickOutsideHandler();

        // Setup responsive column management via ResizeObserver
        this._setupResponsiveColumns();
    }

    /* -------------------------------------------- */

    /**
     * Setup responsive column management using ResizeObserver.
     * Adjusts --wh40k-columns CSS variable based on sheet width.
     * @protected
     */
    _setupResponsiveColumns(): void {
        // Only setup once per sheet instance
        if (this._resizeObserver !== null) return;

        this._resizeObserver = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const width = entry.contentRect.width;
                const columns = width < 700 ? 1 : width < 900 ? 2 : 3;
                this.element.style.setProperty('--wh40k-columns', String(columns));
            }
        });

        this._resizeObserver.observe(this.element);
    }

    /* -------------------------------------------- */

    /**
     * Setup click-outside handler to close characteristic HUD dropdowns.
     * @protected
     */
    _setupClickOutsideHandler(): void {
        // Remove any existing handler to avoid duplicates
        if (this._clickOutsideHandler !== null) {
            document.removeEventListener('click', this._clickOutsideHandler);
        }

        this._clickOutsideHandler = (event) => {
            // Check if click was outside any dropdown or toggle button
            const eventTarget = event.target;
            if (!(eventTarget instanceof HTMLElement)) return;
            const clickedDropdown = eventTarget.closest('.wh40k-char-hud-details');
            const clickedToggle = eventTarget.closest('.wh40k-char-hud-toggle');

            // If clicked outside dropdowns and toggle buttons, close all dropdowns
            if (clickedDropdown === null && clickedToggle === null) {
                this.element.querySelectorAll('.wh40k-char-hud-details.expanded').forEach((el) => {
                    el.classList.remove('expanded');
                    const toggleIcon = el.closest('.wh40k-char-hud-item')?.querySelector('.wh40k-char-hud-toggle-icon');
                    if (toggleIcon !== null && toggleIcon !== undefined) toggleIcon.classList.remove('active');
                });
            }
        };

        document.addEventListener('click', this._clickOutsideHandler);
    }

    /* -------------------------------------------- */

    /**
     * Detect stat changes and trigger appropriate animations.
     * Compares current state with previous state captured during last render.
     * @protected
     */
    _detectAndAnimateChanges(): void {
        if (this._previousState === undefined) return;

        const current = this.document.system;
        const previous = this._previousState as PreviousSheetState;

        // Check wounds
        const currentWounds = current.wounds;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: wounds may be absent on actor types that don't define it (e.g., starships); system type is broad
        if (currentWounds !== undefined && currentWounds.value !== previous.wounds) {
            this.animateWoundsChange(previous.wounds ?? 0, currentWounds.value);
        }

        // Check XP
        const currentExperienceTotal = current.experience?.total;
        if (currentExperienceTotal !== previous.experience) {
            this.animateXPGain(previous.experience ?? 0, currentExperienceTotal ?? 0);
        }

        // Check characteristics — null on ordinary craft/vehicles (the animate-craft
        // creature profile defaults the field to null) and absent on other types that
        // don't define it. Guard both null and undefined so render doesn't blow up on
        // Object.entries.
        const characteristics = current.characteristics;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: characteristics is null on craft/vehicles and absent on some system schemas; the static type doesn't capture the runtime null
        if (characteristics != null) {
            for (const [key, char] of Object.entries(characteristics)) {
                const prevChar = previous.characteristics?.[key];
                if (prevChar === undefined) continue;

                // Check total change
                if (char.total !== prevChar.total) {
                    this.animateCharacteristicChange(key, prevChar.total ?? 0, char.total);
                }
            }
        }
    }

    /* -------------------------------------------- */

    /**
     * Toggle membership of `value` in a `wh40k-rpg` array flag and re-render
     * the given sheet parts. Shared by every favourite-toggle action handler
     * (favourite skills / specialist skills / talents) across PC + NPC sheets.
     * @protected
     */
    async _toggleFavorite(flagKey: string, value: string, renderParts: string[]): Promise<void> {
        const favorites = getFlag<string[]>(this.actor, flagKey) ?? [];
        const next = favorites.includes(value) ? favorites.filter((v) => v !== value) : [...favorites, value];
        await this.actor.setFlag('wh40k-rpg', flagKey, next);
        await this.render({ parts: renderParts });
    }

    /* -------------------------------------------- */

    /**
     * Resolve the owned item a clicked control refers to (via data-item-id,
     * closest ancestor then self). Shared by the actor-sheet item action
     * handlers. Callers that need a not-found notification handle it
     * themselves (notification helpers are sheet-specific, not on the base).
     * @protected
     */
    _resolveItemFromTarget(target: HTMLElement): WH40KItem | undefined {
        const itemId = itemIdFromTarget(target);
        if (itemId === undefined) return undefined;
        return this.actor.items.get(itemId);
    }

    /* -------------------------------------------- */

    /**
     * Handle panel toggle clicks.
     * Uses the data-toggle attribute to identify which section to expand/collapse.
     * @param {Event} event  The click event.
     * @protected
     */
    async _onPanelToggle(event: Event): Promise<void> {
        // A click on an interactive control inside the header (e.g. the Fate-uses
        // label button, #35) fires its own data-action and must NOT also toggle
        // the panel's collapse state.
        if (isNestedControlClick(event.target, event.currentTarget as Element)) return;
        event.preventDefault();
        const target = (event.currentTarget as HTMLElement).dataset['toggle'];
        if (target === undefined || target === '') return;

        // Get current expanded state from actor flags
        const expanded = getFlag<string[]>(this.actor, 'ui.expanded') ?? [];
        const isCurrentlyExpanded = expanded.includes(target);

        // Toggle the state
        const newExpanded = isCurrentlyExpanded ? expanded.filter((name: string) => name !== target) : [...expanded, target];

        // Update actor flags - this will trigger a re-render
        await this.actor.setFlag('wh40k-rpg', 'ui.expanded', newExpanded);
    }

    /* -------------------------------------------- */

    /**
     * Handle input changes to numeric form fields, allowing them to accept delta-typed inputs.
     * Supports +N (add), -N (subtract), =N (set absolute value) notation.
     * @param {Event} event  Triggering event.
     * @protected
     */
    _onChangeInputDelta(event: Event): void {
        const input = event.target as HTMLInputElement;
        const value = input.value.trim();
        if (!value) return;

        const firstChar = value[0];
        if (firstChar === '=') {
            // Set absolute value
            const absolute = parseFloat(value.slice(1));
            if (!Number.isNaN(absolute)) input.value = String(absolute);
        } else if (
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: string index `value[0]` may return undefined at runtime on empty string (already guarded above but TS doesn't track it)
            firstChar !== undefined &&
            ['+', '-'].includes(firstChar)
        ) {
            // Add or subtract delta
            const current = foundry.utils.getProperty(this.actor, input.name) ?? 0;
            const delta = parseFloat(value);
            if (!Number.isNaN(delta)) input.value = String((current as number) + delta);
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle beginning a drag-drop operation on an Item.
     * @param {DragEvent} event  The originating drag event.
     * @protected
     */
    _onDragItem(event: DragEvent): void {
        const itemId = (event.currentTarget as HTMLElement).dataset['itemId'];
        if (itemId === undefined || itemId === '') return;
        const item = this.actor.items.get(itemId);
        if (item !== undefined) {
            event.dataTransfer?.setData('text/plain', JSON.stringify(item.toDragData()));
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle editing an image via the file browser.
     * @this {BaseActorSheet}
     * @param {PointerEvent} event  The triggering event.
     * @param {HTMLElement} target  The action target.
     */
    /**
     * Toggle the sheet's edit mode flag and re-render. Shared by every actor
     * sheet subclass; access to mutable inline fields is gated by
     * `inEditMode` (which also requires `isEditable`).
     */
    static #toggleEditMode(this: BaseActorSheet, _event: Event, _target: HTMLElement): void {
        if (!this.isEditable) return;
        this.#editMode = !this.#editMode;
        void this.render();
    }

    /**
     * GM re-roll of the portrait pool (#567): pick a fresh random portrait
     * (ignoring any pin) and stamp its image + token-bust frame. GM-gated — the
     * pool control renders GM-only, but re-check on dispatch so a non-GM cannot
     * drive it through a crafted event.
     */
    static async #onRerollPortrait(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        if (!game.user.isGM) return;
        await this.actor.rerollPortrait();
    }

    /**
     * GM pin/unpin of the portrait pool (#567): pin spawn to the portrait now
     * showing, or clear the pin to resume the random roll. GM-gated.
     */
    static async #onTogglePortraitPin(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        if (!game.user.isGM) return;
        await this.actor.togglePortraitPin();
    }

    /**
     * GM on-demand portrait generation (#577): generate an image from the
     * configured OpenAI-compatible endpoint (#576) and stamp it onto the actor's
     * `img` + prototype-token texture. GM-gated (the control renders GM-only, but
     * re-check on dispatch); a no-op with a notice when no endpoint is configured
     * (surfaced by the runtime). Files are still chosen via the portrait's own
     * click-to-select (`editImage`).
     */
    static async #onGeneratePortrait(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        if (!game.user.isGM) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: the sheet's rich WH40KBaseActor narrowed to the generator's TokenImageActor slice
        await generateActorImageOnDemand(this.actor as unknown as TokenImageActor);
    }

    /**
     * Open the actor's journal entry from the portrait icon (#590). Re-resolved
     * at click time rather than read from the DOM, and opened under Foundry's
     * ownership rules, so a player cannot reach a GM-only entry.
     */
    static async #onOpenPortraitJournal(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        await openActorJournal(this.actor);
    }

    /** Clear the explicit portrait journal link (#590), falling back to name resolution. Owners only. */
    static async #onClearPortraitJournal(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        await clearActorJournalLink(this.actor);
    }

    /** Switch this actor's tokens between the circular bust and the whole image. Owners only. */
    static async #onToggleTokenArt(this: BaseActorSheet, _event: Event, _target: HTMLElement): Promise<void> {
        if (!this.actor.isOwner) return;
        await this.actor.setTokenArtMode(nextTokenArtMode(this.actor.tokenArtMode));
        await this.render();
    }

    /**
     * A JournalEntry / JournalEntryPage dropped onto the portrait sets the
     * actor's explicit journal link (#590), owners only. Every other drop —
     * including an Item dropped onto the portrait — takes the normal path.
     */
    async _onDrop(event: DragEvent): Promise<void> {
        const onPortrait = event.target instanceof Element && event.target.closest('[data-wh40k-hook="actor-portrait"]') !== null;
        if (onPortrait && (await applyPortraitJournalDrop(this.actor, foundry.applications.ux.TextEditor.implementation.getDragEventData(event)))) return;
        // The mixin chain erases ActorSheetV2's `_onDrop` from the static type, so
        // reach it through the prototype (same pattern as `_preparePartContext`).
        const proto = Object.getPrototypeOf(BaseActorSheet.prototype) as { _onDrop?: (this: BaseActorSheet, event: DragEvent) => Promise<void> };
        await proto._onDrop?.call(this, event);
    }

    static async #onEditImage(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const attr = target.dataset['edit'] ?? 'img';
        const docSource = this.document.toObject(true);
        const current = foundry.utils.getProperty(docSource, attr);
        // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.ux.FilePicker is untyped in Foundry V14; constructor options shape is opaque Record.
        const FilePickerCtor = CONFIG.ux.FilePicker as unknown as new (options: Record<string, unknown>) => { browse: () => Promise<void> };
        const fp = new FilePickerCtor({
            current,
            type: 'image',
            callback: async (path: string): Promise<void> => {
                await this.document.update({ [attr]: path });
            },
            position: {
                top: this.position.top + 40,
                left: this.position.left + 10,
            },
        });
        await fp.browse();
    }

    /* -------------------------------------------- */

    /**
     * Bind direct field updates for standard actor-sheet controls.
     * @protected
     */
    _bindDirectFormUpdates(): void {
        if (!this.isEditable) return;

        const selector = 'input[name], select[name], textarea[name]';
        this.element.querySelectorAll(selector).forEach((field: Element) => {
            const formField = field as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
            // Skip action buttons and non-data controls.
            if (formField.name === '' || formField.disabled) return;

            formField.addEventListener('change', (event) => {
                const input = event.currentTarget as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
                const update = this._getFieldUpdate(input);
                if (update === null) return;
                void this.document.update(update);
            });
        });
    }

    /* -------------------------------------------- */

    /**
     * Build a single-field update payload from a form control.
     * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} input
     * @returns {object|null}
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: returns a Foundry document update payload whose shape is Record<string,unknown>.
    _getFieldUpdate(input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement): Record<string, unknown> | null {
        if (input.name === '') return null;

        let value: boolean | number | string;
        if (input.type === 'checkbox') value = (input as HTMLInputElement).checked;
        else if (input.type === 'number' || input.dataset['dtype'] === 'Number') value = Number(input.value) || 0;
        else value = input.value;

        const path = input.name;
        const segments = path.split('.');

        // Array element updates need to send the full array since Foundry doesn't support
        // dotted-path updates into array indices.
        const numericIndex = segments.findIndex((s) => /^\d+$/.test(s));
        if (numericIndex >= 0) {
            const arrayPath = segments.slice(0, numericIndex).join('.');
            const sourceArrayPath = arrayPath.startsWith('system.') ? arrayPath.slice(7) : arrayPath;
            const itemIndex = Number(segments[numericIndex]);
            const childPath = segments.slice(numericIndex + 1).join('.');
            // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; array element shape is untyped DataModel source.
            const rawCurrent: unknown = foundry.utils.getProperty(this.document.system._source, sourceArrayPath) ?? [];
            // eslint-disable-next-line no-restricted-syntax -- boundary: deepClone of unknown source array; narrowed by Array.isArray below.
            const currentArray = foundry.utils.deepClone(rawCurrent) as unknown[];
            if (!Array.isArray(currentArray)) return { [path]: value };
            // eslint-disable-next-line no-restricted-syntax -- boundary: array element shape comes from untyped DataModel source.
            const rawItem: unknown = currentArray[itemIndex] ?? {};
            const currentItem = foundry.utils.deepClone(rawItem) as object;
            if (childPath !== '') foundry.utils.setProperty(currentItem, childPath, value);
            else currentArray[itemIndex] = value;
            if (childPath !== '') currentArray[itemIndex] = currentItem;
            return { [arrayPath]: currentArray };
        }

        return { [path]: value };
    }

    /* -------------------------------------------- */

    /**
     * Handle rolling from the sheet.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #roll(this: BaseActorSheet, _event: Event, target: HTMLElement): void {
        const rollType = target.dataset['rollType'];
        const rollTarget = target.dataset['rollTarget'];
        const specialty = target.dataset['specialty'];

        // Add rolling animation for characteristic rolls
        if (rollType === 'characteristic') {
            target.classList.add('tw-animate-wh40k-char-roll');
            target.addEventListener(
                'animationend',
                () => {
                    target.classList.remove('tw-animate-wh40k-char-roll');
                },
                { once: true },
            );
        }

        const actor = this.actor as BaseActorSheetActor & {
            rollCharacteristic: (key: string | undefined, override?: string) => void;
            rollSkill: (key: string | undefined, specialty: string | undefined) => void;
        };
        if (rollType === 'characteristic') {
            actor.rollCharacteristic(rollTarget);
        } else if (rollType === 'skill') {
            actor.rollSkill(rollTarget, specialty);
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle rolling an item.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #itemRoll(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const itemId = target.dataset['itemId'] ?? target.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
        if (itemId === undefined || itemId === '') return;

        // Throw half-action: a grenade whose compendium document authors a rider
        // (#135) and deals no damage opens the grenade dialog on that grenade (#619).
        // Every other thrown weapon — damage grenades, and rider grenades that deal
        // damage (#622), included — takes the normal roll, which throws on BS,
        // scatters a miss and resolves its Blast.
        const item = this.actor.items.get(itemId);
        if (item?.isThrown === true) {
            const { resolveThrow } = await import('../../rules/combat-actions.ts');
            if (resolveThrow(item.system).path === 'grenade-dialog') {
                const { openGrenadeThrowDialog } = await import('../prompts/grenade-throw-dialog.ts');
                openGrenadeThrowDialog({ actor: this.actor, itemId });
                return;
            }
        }

        await this.actor.rollItem(itemId);
    }

    /* -------------------------------------------- */

    /**
     * Handle editing an item.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #itemEdit(this: BaseActorSheet, _event: Event, target: HTMLElement): void {
        const itemId = target.dataset['itemId'] ?? target.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
        if (itemId === undefined || itemId === '') {
            console.warn('WH40K | itemEdit: No itemId found', target);
            return;
        }
        const item = this.actor.items.get(itemId);
        if (item === undefined) {
            console.warn('WH40K | itemEdit: Item not found with ID', itemId);
            return;
        }
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- render(true) is the V14-compatible force-open idiom; render({ force: true }) fails the overloaded type.
        void item.sheet?.render(true);
    }

    /* -------------------------------------------- */

    /**
     * Handle deleting an item.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #itemDelete(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const itemId = target.dataset['itemId'] ?? target.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
        if (itemId === undefined || itemId === '') {
            console.warn('WH40K | itemDelete: No itemId found', target);
            return;
        }

        const item = this.actor.items.get(itemId);
        if (item === undefined) {
            console.warn('WH40K | itemDelete: Item not found with ID', itemId);
            return;
        }

        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.localize('WH40K.Item.Container.ConfirmDeleteTitle'),
            content: game.i18n.format('WH40K.Notify.Item.ConfirmDeleteText', { item: item.name }),
            confirmLabel: game.i18n.localize('WH40K.Common.Delete'),
            cancelLabel: game.i18n.localize('WH40K.Cancel'),
        });

        if (confirmed) {
            try {
                await this.actor.deleteEmbeddedDocuments('Item', [itemId]);
            } catch (err) {
                console.error('WH40K | itemDelete: Error deleting item', err);
                ui.notifications.error(game.i18n.format('WH40K.Notify.Item.DeleteFailed', { item: item.name }));
            }
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle dropping an item onto the scene as a loot pile under the
     * actor's token. The whole stack moves; transfer + placement is shared
     * with the token-HUD pickup path via {@link ItemDropManager}.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #dropItem(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const itemId = target.dataset['itemId'] ?? target.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
        if (itemId === undefined || itemId === '') {
            console.warn('WH40K | dropItem: No itemId found', target);
            return;
        }
        const item = this.actor.items.get(itemId);
        if (item === undefined) {
            console.warn('WH40K | dropItem: Item not found with ID', itemId);
            return;
        }

        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.format('WH40K.Loot.DropTitle', { item: item.name }),
            content: game.i18n.format('WH40K.Loot.DropConfirm', { item: item.name }),
            confirmLabel: game.i18n.localize('WH40K.Loot.DropConfirmLabel'),
            cancelLabel: game.i18n.localize('WH40K.Cancel'),
        });
        if (!confirmed) return;

        try {
            await ItemDropManager.dropItemFromActor(this.actor, item);
        } catch (err) {
            console.error('WH40K | dropItem: Error dropping item', err);
            ui.notifications.error(game.i18n.format('WH40K.Warning.LootNotDroppable', { item: item.name }));
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle sending an item to chat (vocalize/display).
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #itemVocalize(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const itemId = target.dataset['itemId'] ?? target.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
        if (itemId === undefined || itemId === '') {
            console.warn('WH40K | itemVocalize: No item ID found', target);
            return;
        }

        const item = this.actor.items.get(itemId);
        if (item === undefined) {
            console.warn(`WH40K | itemVocalize: Item ${itemId} not found on actor`);
            return;
        }

        try {
            await item.sendToChat();
        } catch (err) {
            console.error('WH40K | itemVocalize: Error sending item to chat', err);
            ui.notifications.error(game.i18n.format('WH40K.Notify.Item.ChatFailed', { item: item.name }));
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle creating an item.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #itemCreate(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        // A mixed list's "+" names several types, comma-separated: ask which one.
        const types = (target.dataset['type'] ?? 'gear')
            .split(',')
            .map((type) => type.trim())
            .filter((type) => type !== '');
        const itemType = types.length > 1 ? await BaseActorSheet.#chooseItemType(types) : types[0] ?? 'gear';
        if (itemType === null) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: createEmbeddedDocuments expects opaque Record shape; typed via Parameters cast below.
        const data: Record<string, unknown> = {
            name: game.i18n.format('WH40K.Item.NewItemName', { type: game.i18n.localize(`TYPES.Item.${itemType}`) }),
            type: itemType,
        };

        // Add type-specific defaults for array/Set fields to prevent validation errors
        if (itemType === 'armour') {
            data['system'] = {
                coverage: ['body'], // Default array for SetField
                properties: [], // Default empty array for SetField
            };
        } else if (itemType === 'cybernetic') {
            data['system'] = {
                locations: ['internal'], // Default for cybernetics
            };
        }

        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry createEmbeddedDocuments generic parameter requires double-cast to satisfy the overload's type constraint.
        await this.actor.createEmbeddedDocuments('Item', [data] as unknown as Parameters<typeof this.actor.createEmbeddedDocuments<'Item'>>[1], {
            renderSheet: true,
        });
    }

    /** Ask which of `types` to create; null when the dialog is dismissed. */
    static async #chooseItemType(types: readonly string[]): Promise<string | null> {
        const options = types.map((type) => `<option value="${type}">${game.i18n.localize(`TYPES.Item.${type}`)}</option>`).join('');
        const chosen = await foundry.applications.api.DialogV2.prompt({
            window: { title: game.i18n.localize('WH40K.Item.CreateCustomChooseType') },
            content: `<div class="form-group"><select name="itemType">${options}</select></div>`,
            ok: {
                label: game.i18n.localize('WH40K.Item.CreateCustomChooseType'),
                callback: (_event: Event, button: HTMLButtonElement): string => {
                    const select = button.form?.elements.namedItem('itemType');
                    return select instanceof HTMLSelectElement ? select.value : '';
                },
            },
            rejectClose: false,
        });
        return typeof chosen === 'string' && types.includes(chosen) ? chosen : null;
    }

    /* -------------------------------------------- */

    /**
     * The ActiveEffect-owning document for this sheet. Consumed by the shared
     * `api/effect-actions.ts` handlers (effectEdit / effectDelete /
     * effectToggle) wired into DEFAULT_OPTIONS.actions.
     */
    get effectsOwner(): EffectsOwner {
        // eslint-disable-next-line no-restricted-syntax -- boundary: WH40KBaseActor structurally satisfies EffectsOwner; fvtt-types' ActiveEffect surface is narrower than the adapter
        return this.actor as unknown as EffectsOwner;
    }

    /* -------------------------------------------- */

    /**
     * Handle toggling section visibility (characteristic HUD dropdowns).
     * Uses CSS class toggling for immediate feedback without re-render.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static #toggleSection(this: BaseActorSheet, event: Event, target: HTMLElement): void {
        event.stopPropagation();
        const sectionName = target.dataset['toggle'];
        if (sectionName === undefined || sectionName === '') return;

        // Find the dropdown panel element
        const dropdown = this.element.querySelector(`.wh40k-char-hud-details.${sectionName}`);
        if (dropdown === null) return;

        // Close all other dropdowns first
        this.element.querySelectorAll('.wh40k-char-hud-details.expanded').forEach((el: Element) => {
            if (el !== dropdown) {
                el.classList.remove('expanded');
                // Also remove active class from the toggle icon
                const toggleSelectionIcon = el.closest('.wh40k-char-hud-item')?.querySelector('.wh40k-char-hud-toggle-icon');
                if (toggleSelectionIcon) toggleSelectionIcon.classList.remove('active');
            }
        });

        // Toggle this dropdown
        const isExpanded = dropdown.classList.toggle('expanded');

        // Toggle the chevron icon
        const toggleIcon = target.querySelector('.wh40k-char-hud-toggle-icon');
        if (toggleIcon) {
            toggleIcon.classList.toggle('active', isExpanded);
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle skill training button clicks.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #toggleTraining(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const field = target.dataset['field'];
        const skillKey = target.dataset['skill'];
        const levelRaw = target.dataset['level'];
        const level = levelRaw !== undefined && levelRaw !== '' ? parseInt(levelRaw) : null;
        const specialty = target.dataset['specialty'] ?? target.dataset['index'];

        // Pattern 1: Simple field toggle
        if (field !== undefined && field !== '') {
            const currentValue = target.dataset['value'] === 'true';
            await this.actor.update({ [field]: !currentValue });
            return;
        }

        // Pattern 2: Level-based training
        if (skillKey !== undefined && skillKey !== '' && level !== null) {
            const basePath = specialty !== undefined ? `system.skills.${skillKey}.entries.${specialty}` : `system.skills.${skillKey}`;

            // Get current training level
            const skills = this.actor.system.skills;
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skills record index and entries array index may return undefined at runtime
            const skill = specialty !== undefined ? skills[skillKey]?.entries?.[Number(specialty)] : skills[skillKey];

            const currentLevel = skill?.plus20 === true ? 3 : skill?.plus10 === true ? 2 : skill?.trained === true ? 1 : 0;

            // Toggle logic: if clicking the current level, reduce by 1; otherwise set to clicked level
            const newLevel = level === currentLevel ? level - 1 : level;

            const updateData = {
                [`${basePath}.trained`]: newLevel >= 1,
                [`${basePath}.plus10`]: newLevel >= 2,
                [`${basePath}.plus20`]: newLevel >= 3,
            };

            await this.actor.update(updateData);
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle adding a specialist skill.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #addSpecialistSkill(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const skillKey = target.dataset['skill'];
        if (skillKey === undefined || skillKey === '') return;
        const skill = this.actor.system.skills[skillKey];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skills record index may return undefined at runtime for unknown skill keys
        if (skill === undefined) {
            ui.notifications.warn(game.i18n.localize('WH40K.Warning.SkillNotSpecified'));
            return;
        }

        // Check if skill is specialist type
        if (!Array.isArray(skill.entries)) {
            ui.notifications.error(game.i18n.format('WH40K.Notify.Skill.NotSpecialist', { skill: skill.label ?? skillKey }));
            return;
        }

        // Get name from dropdown value or prompt user
        let name = '';
        if (target instanceof HTMLSelectElement) {
            name = target.value;
            if (name === '') return; // "-- Add Specialization --" selected

            // Reset dropdown
            target.selectedIndex = 0;
        } else {
            const { prepareCreateSpecialistSkillPrompt } = await import('../prompts/specialist-skill-dialog.ts');
            prepareCreateSpecialistSkillPrompt({
                actor: this.actor,
                skillName: skillKey,
            });
            return;
        }

        // For dropdown selection, add directly
        // Check if specialization already exists
        const existing = skill.entries.find((e: { name?: string }) => e.name?.toLowerCase() === name.toLowerCase());
        if (existing) {
            ui.notifications.warn(game.i18n.format('WH40K.Notify.Skill.SpecialisationExists', { skill: skill.label ?? skillKey, name }));
            return;
        }

        // Add new entry
        const entries = foundry.utils.deepClone(skill.entries);
        entries.push({
            name: name,
            slug: name.slugify(),
            characteristic: skill.characteristic,
            trained: false,
            plus10: false,
            plus20: false,
            basic: false,
            advanced: true,
            bonus: 0,
            notes: '',
            cost: 0,
            current: 0,
        });

        await this.actor.update({
            [`system.skills.${skillKey}.entries`]: entries,
        });

        ui.notifications.info(game.i18n.format('WH40K.Notify.Skill.SpecialisationAdded', { skill: skill.label ?? skillKey, name }));
    }

    /* -------------------------------------------- */

    /**
     * Handle deleting a skill specialization.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Button that was clicked.
     */
    static async #deleteSpecialization(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const skillName = target.dataset['skill'];
        const index = parseInt(target.dataset['index'] ?? '');
        if (skillName === undefined || skillName === '') return;

        const skill = this.actor.system.skills[skillName];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skills record index may return undefined at runtime for unknown skill keys
        if (skill === undefined || !Array.isArray(skill.entries)) return;

        const entries = [...skill.entries];
        const entryName = entries[index]?.name;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: entries array index and optional name field may be undefined at runtime
        const deletedName = entryName !== undefined && entryName !== '' ? entryName : game.i18n.localize('WH40K.Notify.Skill.ThisSpecialisation');

        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.localize('WH40K.Notify.Skill.DeleteSpecialisationTitle'),
            content: game.i18n.format('WH40K.Notify.Skill.DeleteSpecialisationContent', { name: deletedName }),
            confirmLabel: game.i18n.localize('WH40K.Common.Delete'),
            cancelLabel: game.i18n.localize('WH40K.Cancel'),
        });

        if (confirmed) {
            entries.splice(index, 1);
            await this.actor.update({ [`system.skills.${skillName}.entries`]: entries });
        }
    }

    /**
     * The name a skill's compendium entry is looked up by, or `null` for a skill the
     * actor does not list.
     * @protected
     */
    _skillInfoLabel(skillKey: string): string | null {
        const skill = this.actor.system.skills[skillKey];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: skills record index may return undefined at runtime for unknown skill keys
        if (skill === undefined) return null;
        return skill.label ?? skillKey;
    }

    /**
     * View skill information from compendium.
     * Opens the skill item sheet from the skills compendium in read-only mode.
     * @this {BaseActorSheet}
     * @param {Event} event         Triggering click event.
     * @param {HTMLElement} target  Element that was clicked.
     */
    static async #viewSkillInfo(this: BaseActorSheet, event: Event, target: HTMLElement): Promise<void> {
        event.preventDefault();
        event.stopPropagation();

        const skillKey = target.dataset['skill'] ?? target.dataset['rollTarget'];
        // const specialty = target.dataset['specialty'];

        if (skillKey === undefined || skillKey === '') {
            console.warn('WH40K | viewSkillInfo: No skill key found');
            return;
        }

        const label = this._skillInfoLabel(skillKey);
        if (label === null) {
            console.warn(`WH40K | viewSkillInfo: Skill ${skillKey} not found`);
            return;
        }

        // Try to find the skill item in the compendium (check all game-line packs)
        const pack = skillReferencePack(game.packs);
        if (pack === undefined) {
            ui.notifications.warn(game.i18n.localize('WH40K.Warning.SkillsCompendiumNotFound'));
            return;
        }

        // Search for the skill by label
        const searchLabel = label.toLowerCase().replace(/[^a-z0-9]/g, '');
        const index = await pack.getIndex();
        const entry = index.find((i: { name?: string }) => {
            const indexName = (i.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
            return indexName === searchLabel;
        });

        if (entry === undefined) {
            ui.notifications.info(game.i18n.format('WH40K.Notify.Skill.NoCompendiumEntry', { skill: label }));
            return;
        }

        // Load and render the skill item sheet
        const skillItem = await pack.getDocument(entry._id);
        if (skillItem?.sheet !== undefined && skillItem.sheet !== null) {
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- render(true) is the V14-compatible force-open idiom; render({ force: true }) fails the overloaded type.
            void skillItem.sheet.render(true);
        }
    }

    /* -------------------------------------------- */
    /*  Drag & Drop                                 */
    /* -------------------------------------------- */

    /** @override */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's _onDropItem returns Promise<unknown>; the concrete return is Document[] or undefined.
    async _onDropItem(event: DragEvent, item: WH40KItem): Promise<unknown> {
        // Resolve the source actor for cross-actor "give" semantics (null for a
        // fresh compendium / world item).
        const sourceActor = item.actor;
        const crossActor = sourceActor != null && sourceActor.id !== this.actor.id;

        if (!this.actor.isOwner) {
            // A give to an actor the user doesn't own can't be performed from here —
            // surface it rather than silently doing nothing (#384).
            if (crossActor) ui.notifications.warn(game.i18n.localize('WH40K.Warning.GiveTargetNotOwned'));
            return undefined;
        }

        // Conditions are GM-imposed game state. Block players from dropping new conditions
        // onto an actor; only the GM may add them.
        if (item.type === 'condition' && !game.user.isGM) {
            ui.notifications.warn(game.i18n.localize('WH40K.Warning.ConditionGMOnly'));
            return false;
        }

        // Check if this item type is supported
        const ctor = this.constructor as typeof BaseActorSheet;
        if (ctor.unsupportedItemTypes.has(item.type)) {
            ui.notifications.warn(
                game.i18n.format('WH40K.Warning.InvalidItem', {
                    itemType: game.i18n.localize(CONFIG.Item.typeLabels[item.type] ?? item.type),
                    actorType: game.i18n.localize(CONFIG.Actor.typeLabels[this.actor.type] ?? this.actor.type),
                }),
            );
            return false;
        }

        if (item.id === null || item.id === '') return false;

        const action = ItemDropManager.classifyItemDrop({
            sameActorHasItem: this.actor.items.get(item.id) !== undefined,
            crossActor,
            sourceOwned: sourceActor?.isOwner ?? false,
        });

        // A bound item (#390) cannot be given/transferred to another actor.
        if (action === 'transfer' && ItemDropManager.isBound(item)) {
            ui.notifications.warn(game.i18n.format('WH40K.Warning.LootBound', { item: item.name }));
            return false;
        }

        // Reorder within the same actor.
        if (action === 'sort') return this._onSortItem(event, item);

        // A Deathwatch Distinction / Mark / Advanced Special Ability can only be
        // conferred at or above its required Renown rank (#171). No-op elsewhere.
        if (refuseBelowRenownRank(this.actor, item)) return false;

        // Create on the receiver. Surface validation/creation failures instead of
        // letting them fail silently — e.g. armour whose coverage resolves empty
        // throws in _validateJoint, which otherwise looks like the drop did
        // nothing (issue #218). For a transfer (give), remove the item from the
        // source actor after it lands on the receiver so it moves rather than
        // duplicating (#384).
        try {
            const created = await this.actor.createEmbeddedDocuments('Item', [item.toObject()]);
            if (action === 'transfer' && sourceActor != null) {
                await sourceActor.deleteEmbeddedDocuments('Item', [item.id]);
            }
            // Conferring a Distinction pays its Renown reward (#171). No-op elsewhere.
            await awardConferralRenown(this.actor, item);
            return created;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            ui.notifications.error(game.i18n.format('WH40K.Item.DropFailed', { name: item.name, error: message }));
            return false;
        }
    }

    /* -------------------------------------------- */

    /**
     * Handle sorting an item within the actor's inventory.
     * @param {DragEvent} event  The drop event.
     * @param {Item} item        The item being sorted.
     * @returns {Promise}
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's _onSortItem returns Promise<unknown>; the concrete return is EmbeddedDocumentCollection or undefined.
    _onSortItem(event: DragEvent, item: WH40KItem): Promise<unknown> | undefined {
        const items = this.actor.items;
        if (item.id === null || item.id === '') return undefined;
        const source = items.get(item.id);

        // Confirm the drop target
        const dropTarget = (event.target as HTMLElement).closest<HTMLElement>('[data-item-id]');
        if (dropTarget === null) return undefined;
        const targetId = dropTarget.dataset['itemId'];
        if (source === undefined || targetId === undefined || targetId === '') return undefined;
        const target = items.get(targetId);
        if (target === undefined || source.id === target.id) return undefined;

        // Identify sibling items based on adjacent HTML elements
        const siblings: WH40KItem[] = [];
        const parentChildren = dropTarget.parentElement?.children;
        if (parentChildren !== undefined) {
            for (const element of parentChildren) {
                const siblingId = (element as HTMLElement).dataset['itemId'];
                if (siblingId !== undefined && siblingId !== '' && siblingId !== source.id) {
                    const sibling = items.get(siblingId);
                    if (sibling !== undefined) siblings.push(sibling);
                }
            }
        }

        // Perform the sort
        const sortUpdates = foundry.utils.performIntegerSort(source, { target, siblings });
        // eslint-disable-next-line no-restricted-syntax -- boundary: performIntegerSort returns opaque update payloads whose shape is Record<string,unknown>.
        type SortUpdate = { update: Record<string, unknown>; target: { _id: string } };
        const updateData = (sortUpdates as SortUpdate[]).map((u) => {
            const update = u.update;
            update['_id'] = u.target._id;
            return update;
        });

        return this.actor.updateEmbeddedDocuments('Item', updateData);
    }

    /* -------------------------------------------- */

    /**
     * Handle spending XP to advance a characteristic.
     * @param {Event} event         Triggering click event
     * @param {HTMLElement} target  The button element clicked
     * @protected
     */
    static async #spendXPAdvance(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const charKey = target.dataset['characteristic'];
        if (charKey === undefined || charKey === '') return;
        const char = this.actor.system.characteristics[charKey] as (WH40KCharacteristic & { nextAdvanceCost: number; advance: number }) | undefined;

        if (char === undefined) {
            ui.notifications.error(game.i18n.localize('WH40K.Warning.InvalidCharacteristic'));
            return;
        }

        const cost = char.nextAdvanceCost;
        const xp = this.actor.system.experience;
        const available = xp?.available ?? 0;

        // Check if enough XP
        if (available < cost) {
            ui.notifications.warn(game.i18n.format('WH40K.Advancement.Error.InsufficientXP', { cost: String(cost), available: String(available) }));
            return;
        }

        // Check if already maxed
        if (char.advance >= 5) {
            ui.notifications.warn(game.i18n.format('WH40K.Advancement.CharacteristicMaxed', { characteristic: char.label }));
            return;
        }

        // Confirm spending
        const confirmed = await ConfirmationDialog.confirm({
            title: game.i18n.format('WH40K.Advancement.CharacteristicConfirmTitle', { characteristic: char.label }),
            content: `<p>${game.i18n.format('WH40K.Advancement.CharacteristicConfirmContent', {
                cost: String(cost),
                characteristic: char.label,
                from: String(char.total),
                to: String(char.total + 5),
            })}</p>
                     <p><em>${game.i18n.format('WH40K.Advancement.CharacteristicConfirmAvailable', { available: String(available) })}</em></p>`,
            confirmLabel: game.i18n.localize('WH40K.Experience.Advance'),
            cancelLabel: game.i18n.localize('WH40K.Cancel'),
        });

        if (!confirmed) return;

        // Capture old values for animation
        const oldTotal = char.total;
        const oldBonus = char.bonus;
        const oldAdvance = char.advance;

        // Update actor
        const newAdvance = oldAdvance + 1;
        const newSpent = (xp?.spent ?? 0) + cost;

        await this.actor.update({
            [`system.characteristics.${charKey}.advance`]: newAdvance,
            'system.experience.spent': newSpent,
        });

        // Calculate new values
        const newTotal = char.base + newAdvance * 5 + char.modifier;
        const newBonus = Math.floor(newTotal / 10) * (char.unnatural || 1);

        // Success notification
        ui.notifications.info(
            game.i18n.format('WH40K.Advancement.CharacteristicAdvanced', { characteristic: char.label, total: String(newTotal), cost: String(cost) }),
        );

        // Trigger characteristic change animation
        this.animateCharacteristicChange(charKey, oldTotal, newTotal);

        // Trigger bonus change animation if bonus changed
        if (oldBonus !== newBonus) {
            this.animateCharacteristicBonus(charKey, oldBonus, newBonus);
        }

        // Animate circle for V1 HUD (bonus display)
        const circleElement = this.element.querySelector<HTMLElement>(`[data-characteristic="${charKey}"] .wh40k-char-hud-circle`);
        if (circleElement) {
            circleElement.classList.add('value-changed');
            setTimeout(() => circleElement.classList.remove('value-changed'), 500);
        }

        // Add value-changed animation to mod display for V1 HUD
        const modElement = this.element.querySelector<HTMLElement>(`[data-characteristic="${charKey}"] .wh40k-char-hud-mod`);
        if (modElement) {
            modElement.classList.add('tw-animate-wh40k-value-flash');
            setTimeout(() => modElement.classList.remove('tw-animate-wh40k-value-flash'), 500);
        }

        // Update the border progress indicator
        const charBox = this.element.querySelector<HTMLElement>(`[data-characteristic="${charKey}"]`);
        if (charBox) {
            charBox.style.setProperty('--advance-progress', String(newAdvance / 5));
            charBox.dataset['advance'] = String(newAdvance);
        }
    }

    /* -------------------------------------------- */

    /**
     * Open edit dialog for a characteristic.
     * @param {Event} event         Triggering event
     * @param {HTMLElement} target  Button clicked
     * @protected
     */
    static async #editCharacteristic(this: BaseActorSheet, _event: Event, target: HTMLElement): Promise<void> {
        const charKey = target.closest<HTMLElement>('[data-characteristic]')?.dataset['characteristic'];
        if (charKey === undefined || charKey === '') return;

        const char = this.actor.system.characteristics[charKey] as WH40KCharacteristic | undefined;
        if (char === undefined) {
            ui.notifications.error(game.i18n.localize('WH40K.Warning.InvalidCharacteristic'));
            return;
        }

        // Calculate current values
        const currentBase = char.base;
        const currentAdvance = char.advance;
        const currentModifier = char.modifier;
        const currentUnnatural = char.unnatural || 1;

        // Create edit dialog using DialogV2
        const result = (await dialogV2.wait({
            window: {
                title: game.i18n.format('WH40K.CharEdit.Title', { name: char.label }),
                icon: 'fas fa-edit',
            },
            content: `
                <div class="wh40k-char-edit-dialog">
                    <div class="form-group">
                        <label>${game.i18n.localize('WH40K.CharEdit.BaseValue')}</label>
                        <input type="number" name="base" value="${currentBase}" min="0" max="100" />
                    </div>
                    <div class="form-group">
                        <label>${game.i18n.localize('WH40K.CharEdit.Advances')}</label>
                        <input type="number" name="advance" value="${currentAdvance}" min="0" max="5" />
                    </div>
                    <div class="form-group">
                        <label>${game.i18n.localize('WH40K.Roll.Modifier')}</label>
                        <input type="number" name="modifier" value="${currentModifier}" min="-100" max="100" />
                    </div>
                    <div class="form-group">
                        <label>${game.i18n.localize('WH40K.CharEdit.UnnaturalMultiplier')}</label>
                        <input type="number" name="unnatural" value="${currentUnnatural}" min="1" max="10" />
                    </div>
                    <hr/>
                    <div class="wh40k-char-preview">
                        <p><strong>${game.i18n.localize('WH40K.CharEdit.Total')}</strong> <span class="preview-total">${char.total}</span></p>
                        <p><strong>${game.i18n.localize('WH40K.CharEdit.Bonus')}</strong> <span class="preview-bonus">${char.bonus}</span></p>
                    </div>
                </div>
            `,
            buttons: [
                {
                    action: 'save',
                    label: game.i18n.localize('WH40K.CharEdit.Save'),
                    icon: 'fas fa-save',
                    default: true,
                    // eslint-disable-next-line no-restricted-syntax -- boundary: DialogV2 callback parameters include opaque _dialog unknown per Foundry API; return value is FormDataExtended.object which is Record<string,unknown>.
                    callback: (_evt: Event, button: { form: HTMLFormElement }, _dialog: unknown): Record<string, unknown> => {
                        return new FormDataExtended(button.form).object;
                    },
                },
                {
                    action: 'cancel',
                    label: game.i18n.localize('WH40K.Cancel'),
                    icon: 'fas fa-times',
                },
            ],
            close: (): null => null,
        })) as { base: string; advance: string; modifier: string; unnatural: string } | null;

        // Update actor with new values if saved
        if (result) {
            await this.actor.update({
                [`system.characteristics.${charKey}.base`]: parseInt(result.base) || 0,
                [`system.characteristics.${charKey}.advance`]: parseInt(result.advance) || 0,
                [`system.characteristics.${charKey}.modifier`]: parseInt(result.modifier) || 0,
                [`system.characteristics.${charKey}.unnatural`]: parseInt(result.unnatural) || 1,
            });

            ui.notifications.info(game.i18n.format('WH40K.Notify.Characteristic.Updated', { characteristic: char.label }));
        }
    }
}
