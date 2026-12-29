/**
 * @file UnifiedRollDialog - Single dialog for all roll types
 * Replaces SimpleRollDialog, EnhancedSkillDialog, WeaponAttackDialog,
 * PsychicPowerDialog, and ForceFieldDialog with a unified, modern interface.
 *
 * Features:
 * - Hero target number display with difficulty stepper
 * - Collapsible modifier toggles + roll-type-specific panels
 * - Two-die d100 manual input with instant success/failure feedback
 * - Auto Roll for digital rolling
 */

import { type BraceToken, isBraced } from '../../canvas/brace.ts';
import { sceneEngagementTokens, sceneGridSize } from '../../canvas/engagement-canvas.ts';
import { meleeEngagementRulesFor, untrainedSkillRulesFor } from '../../config/game-systems/index.ts';
import { SYSTEM_ID } from '../../constants.ts';
import { characteristicFromAbbrev } from '../../helpers/characteristic-labels.ts';
import { isBasicSkill, skillUntrainedTraits } from '../../helpers/skill-classification.ts';
import { t } from '../../i18n/t.ts';
import type { ActionData } from '../../rolls/action-data.ts';
import { aggregateModifierTotal } from '../../rolls/aggregate-target.ts';
import { cueAttackResolved } from '../../rolls/attack-cue-trigger.ts';
import { currentCombatRound } from '../../rolls/counter-attack-flow.ts';
import { advanceExtendedTest } from '../../rolls/extended-test-data.ts';
import { opposingTestOptions } from '../../rolls/opposed-test-flow.ts';
import { type PassiveModifierRow, passiveBaseKind, passiveModifierNoteKey, splitPassiveBase } from '../../rolls/passive-modifiers.ts';
import { buildModifierComponents, type RollData, type RollModifierComponent, WeaponRollData } from '../../rolls/roll-data.ts';
import { degreesResultFormula, getDegreeForMode, isD100Success, printedDegrees, resolveDegreesMethod, sendActionDataToChat } from '../../rolls/roll-helpers.ts';
import { isRollKeepMode, keepModeOptions, type RollKeepMode } from '../../rolls/roll-keep.ts';
import {
    carriedAimForActor,
    reactedSinceLastTurn,
    recordAttackForActor,
    stanceForActor,
    turnAttacksForActor,
    turnBudgetForActor,
} from '../../rules/action-economy.ts';
import { ASSIST_BONUS_PER_ALLY, DEFAULT_ASSISTANT_CAP, getAssistanceBonus } from '../../rules/assistance.ts';
import { actionCostOfLabel, type AttackPlan, attackPoints, attackSpend, canAfford } from '../../rules/attack-cost.ts';
import {
    AIM_OPTIONS,
    aggregateSituationalDamageEffects,
    firesUnbracedHeavy,
    type AttackOptionWeapon,
    getActionNameForMode,
    getAimKeyForModifier,
    getAimModifier,
    getAttackModeKeyForAction,
    getAvailableAttackModes,
    getMeleeSpecialOptions,
    getSituationalModifiers,
    isMeleeSpecialOption,
} from '../../rules/attack-options.ts';
import { selectableQualityIds, toggleQualityChoice } from '../../rules/attack-specials.ts';
import { isBurstAction } from '../../rules/auto-fire.ts';
import { type AimAvailability, aimAvailability, type AimSituation, preselectedAim } from '../../rules/carried-aim.ts';
import { chargeContactPosition, chargeReach } from '../../rules/charge.ts';
import { getClimbingModifier, type ClimbingSurface } from '../../rules/climbing.ts';
import { ownedTalents } from '../../rules/combat-actions.ts';
import { type CombatStance, NO_STANCE } from '../../rules/combat-stance.ts';
import type { DynamicModifierItemLike } from '../../rules/dynamic-modifiers.ts';
import {
    engaged,
    engagedFoes,
    type EngagementToken,
    gangUp,
    type GangUpReading,
    type MeleeEngagementRules,
    rangedAttackWhileEngaged,
    shootingIntoMelee,
} from '../../rules/engagement.ts';
import { type FreeAttack, freeAttackFor } from '../../rules/free-attacks.ts';
import { appliesHighGround, highGroundKey, highGroundMode } from '../../rules/high-ground.ts';
import { hitDropdown, resolveHitLocationId } from '../../rules/hit-locations.ts';
import { movedThisTurn, moveDeclared, ranSinceLastTurn, writeDeclared } from '../../rules/movement-enforcement.ts';
import { decodeOpposingTest, defaultOpposingTest } from '../../rules/opposed-test.ts';
import { resolvePsyMode, type PsyMode } from '../../rules/psychic-push.ts';
import { type AssistCandidate, type AssistSkillSource, eligibleAssistants, retainEligibleSelection } from '../../rules/roll-assist.ts';
import {
    type CollectedSituationalModifier,
    failureConsequenceFires,
    isRowSpent,
    readRoundUses,
    SITUATIONAL_ROUND_USES_FLAG,
    type SituationalFailureConsequence,
    stampRoundUses,
} from '../../rules/situational-limits.ts';
import { getSkillVariantsForKey, normalizeSkillKey } from '../../rules/skill-pack-index.ts';
import { isSkillUseItemSlotKey, type SkillUseItemSlotKey } from '../../rules/skill-uses.ts';
import { availableSkillVariants, filterModifiersByVariant, type SkillVariant, variantAutoFails } from '../../rules/skill-variants.ts';
import {
    buildTargetRoster,
    type RosterCombatant,
    type RosterRow,
    shouldSkipSelfTargetDefenderMods,
    targetDispositionGroup,
    targetNameKnown,
    withTokensOutsideCombat,
} from '../../rules/target-situationals.ts';
import { testedSkillBaseLabel, testedSkillLabel } from '../../rules/tested-skill-label.ts';
import { getTryAgainAdvice, type RetryAdvice } from '../../rules/trying-again.ts';
import { resolveUntrainedTarget, untrainedTestForbidden } from '../../rules/untrained-skill.ts';
import { detectTargetVisibility } from '../../utils/cover-geometry.ts';
import { buildDifficultyPresets, type DifficultyPreset, presetDifficultyIndex } from '../../utils/difficulty-presets.ts';
import { capitalize, formatSigned } from '../../utils/format.ts';
import { hooksOn } from '../../utils/hooks-on.ts';
import { prepareModifierTooltipData } from '../../utils/modifier-tooltip.ts';
import { calculateTokenDistance, RANGE_BRACKETS, tokenElevation } from '../../utils/range-calculator.ts';
import { uuidNameCache } from '../../utils/uuid-name-cache.ts';
import { WH40KSettings } from '../../wh40k-rpg-settings.ts';
import type { ApplicationV2Ctor } from '../api/application-types.ts';
import ApplicationV2Mixin from '../api/application-v2-mixin.ts';

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry global `foundry.applications` has no shipped type for the v2 api namespace
const { ApplicationV2 } = (foundry.applications as unknown as { api: { ApplicationV2: ApplicationV2Ctor } }).api;

/**
 * The inline skill-use surface (#432) an action data may expose. `SkillUseActionData`
 * implements it; the dialog only ever sees this shape, so it renders the use picker
 * without importing the rolls layer's concrete classes.
 */
interface SkillUseHost {
    readonly skillUseOptions: ReadonlyArray<{ id: string; labelKey: string; needsTarget: boolean; difficultyMod: number }>;
    readonly selectedSkillUseId: string;
    selectSkillUse: (useId: string) => void;
    /** Re-apply the current pick's label / difficulty / opposition to the roll data. */
    syncSkillUse: () => void;
    /** The item pickers the current use needs (#535); empty when it acts on no item. */
    readonly skillUseItemPickers: readonly SkillUseItemPickerView[];
    selectSkillUseItem: (slot: SkillUseItemSlotKey, itemId: string) => void;
    /** Runs before the dice: `blocked` keeps the dialog open, `redirected` closes it without rolling. */
    prepareSkillUseRoll: () => Promise<'ready' | 'blocked' | 'redirected'>;
}

/** One item picker as the host exposes it (#535). */
interface SkillUseItemPickerView {
    readonly key: SkillUseItemSlotKey;
    readonly labelKey: string;
    readonly hintKey: string;
    readonly emptyKey: string;
    readonly options: ReadonlyArray<{ id: string; name: string }>;
    readonly selectedId: string | null;
}

/** Form-field name prefix of the skill-use item pickers (#535). */
const SKILL_USE_ITEM_FIELD = 'skillUseItem';

/** The id of one item picker's `<select>`, unique to its dialog. */
function skillUseItemInputId(dialogId: string, slot: SkillUseItemSlotKey): string {
    return `${dialogId}-${SKILL_USE_ITEM_FIELD}-${slot}`;
}

/**
 * The attack panel's Grapple toggle (#450): grapple instead of dealing damage. Shown
 * for an unarmed melee attack; live only on a Standard Attack or a Charge, so a
 * Charge's bonus stays on the attempt.
 */
function grappleOptionFor(rd: RollData): { available: boolean; active: boolean } | null {
    if (!(rd instanceof WeaponRollData) || rd.weapon.isRanged || !rd.isUnarmedAttack) return null;
    return { available: rd.canGrapple, active: rd.grappleAttempt && rd.canGrapple };
}

/** One item picker as the skill-use panel renders it (#535). */
export interface SkillUseItemPickerContext {
    key: SkillUseItemSlotKey;
    /** The `<select>` name: the form handler routes it to the host, never into the roll data. */
    fieldName: string;
    /** The `<select>` id its `<label for>` points at, unique per dialog. */
    inputId: string;
    /** The hint's id, referenced by the `<select>`'s `aria-describedby`. */
    hintId: string;
    label: string;
    hint: string;
    /** Shown in place of the `<select>` when nothing is eligible. */
    emptyLabel: string;
    isEmpty: boolean;
    options: Array<{ id: string; name: string; isSelected: boolean }>;
}

/**
 * The slice of a target actor read when auto-selecting situational modifiers
 * from its state (#393). Both members are optional Foundry framework surfaces:
 * `effects` is the actor's Active-Effect collection; `statuses` is the V11+ set
 * of active status ids (not declared on the system's actor type, hence read
 * through this structural shape).
 */
/**
 * One situational (opt-in) modifier collected off the actor's items. `source` is
 * the owning item's name and doubles as the provenance label on the chat card;
 * `sourceType` is its document type, used only to group gear chips (#480).
 */
/**
 * The roll-data slots {@link UnifiedRollDialog} reads to build the burst
 * hit-spread control (#513), named so the dialog's index-signature roll-data view
 * can be narrowed without an `unknown` cast.
 */
interface SpreadContextSource {
    action?: string | undefined;
    hitAllocation?: string | undefined;
    spreadTargets?: ReadonlyArray<{ id: string; name: string }> | undefined;
}

/**
 * The roll-data slots {@link UnifiedRollDialog} reads to offer the weapon's
 * selectable (per-attack, attacker-chosen) qualities, such as Maximal.
 */
interface SelectableQualitySource {
    weapon?: { system: { effectiveSpecial?: Iterable<string> | undefined } } | undefined;
    selectedQualities?: readonly string[] | undefined;
    gameSystemId: string | undefined;
}

/** One per-attack quality toggle in the weapon panel. */
interface SelectableQualityOption {
    id: string;
    label: string;
    isSelected: boolean;
}

interface SituationalModifierEntry {
    key: string;
    source: string;
    /** Owning item id — set by the actor's `getSituationalModifiers`. */
    itemId?: string;
    sourceType?: string;
    value: number;
    condition?: string;
    icon?: string;
    appliesToVariant?: string;
    /** The row's printed once-per-round limit (#101). */
    oncePerRound?: boolean;
    /** What failing the boosted test badly costs (#101). */
    failureConsequence?: SituationalFailureConsequence;
    /** A once-per-round row already used this combat round: shown, but not selectable. */
    spent?: boolean;
}

/**
 * Item document types whose situational modifiers are "gear the character is
 * carrying/wearing" rather than an innate talent/trait/condition (#480). Used
 * only to GROUP chips in the dialog; eligibility remains the data-driven key
 * match in `getSituationalModifiers`.
 */
const GEAR_SOURCE_TYPES: ReadonlySet<string> = new Set(['armour', 'cybernetic', 'gear']);

/** Minimal Foundry token shape the assistance walk reads off the token layer. */
interface AssistTokenLike {
    id?: string | null;
    actor?: ({ name?: string; system?: AssistSkillSource } & object) | null | undefined;
    document?: { disposition?: number } | undefined;
}

interface ConditionSource {
    statuses?: Iterable<string> | null;
    effects?: Iterable<{ name?: string | null; disabled?: boolean }> | null;
}

/**
 * Shared scroll-region container for the dialog's body parts. Grouping the body
 * parts (header → diceInput) into one bounded, overflow-y-auto div keeps the
 * footer part (the Roll button) pinned below it instead of being pushed
 * off-screen when the expandable sections open. See #230.
 */
const URD_BODY_CONTAINER = {
    id: 'urd-body',
    classes: ['tw-flex', 'tw-flex-col', 'tw-min-h-0', 'tw-overflow-y-auto', 'tw-overflow-x-hidden', 'tw-max-h-[60vh]'],
};

/** How long a Charge waits for its animated approach to arrive (#806). */
const CHARGE_ARRIVAL_MS = 5000;

/** The melee engagement around an attack (#804): the two tokens, the scene's tokens, the grid and the line's rules. */
interface EngagementState {
    attacker: EngagementToken;
    target: EngagementToken | null;
    tokens: EngagementToken[];
    grid: number;
    rules: MeleeEngagementRules;
}

/**
 * Unified dialog for configuring all roll types.
 */
export default class UnifiedRollDialog extends ApplicationV2Mixin(ApplicationV2) {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ApplicationV2 close options bag
    declare close: (options?: Record<string, unknown>) => Promise<this>;
    // These members are provided by ApplicationV2 at runtime; declared here so TypeScript can resolve them.
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ApplicationV2 render options bag and legacy v1 signature
    declare render: ((options?: Record<string, unknown>) => Promise<this>) & ((options: boolean, _options?: Record<string, unknown>) => Promise<this>);
    /** Typed access to the DOM root element (provided by ApplicationV2 base class). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- _el matches Foundry V2 accessor naming convention used by the rest of the codebase
    private get _el(): HTMLElement {
        // eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 exposes `element: HTMLElement` at runtime but the mixin types it loosely.
        return (this as unknown as { element: HTMLElement }).element;
    }
    declare actionData: ActionData;
    declare _selectedDifficultyIndex: number;
    declare _situationalModifiers: Record<string, boolean>;
    declare _customModifier: number;
    declare _manualRollTens: number | null;
    declare _manualRollUnits: number | null;
    declare _diceInputMode: 'two-dice' | 'single';
    declare _singleRollValue: number | null;
    declare _rollResult: { success: boolean; dos: number; dof: number; total: number } | null;
    declare _difficultyPickerOpen: boolean;
    declare _showCustomModifier: boolean;
    declare _contextExpanded: boolean;
    declare _previousTarget: number | null;
    declare _selectedRangeBracket: string | null;
    declare _attackModeKey: string;
    /** Selected skill test variant (#246), or null when none chosen / not applicable. */
    declare _selectedSkillVariant: string | null;
    /** Advantage / Disadvantage / Emphasis choice (homebrew `roll-keep-modes` setting). */
    declare _keepMode: RollKeepMode;
    declare _aimModeKey: string;
    declare _activeCombatSituationals: Set<string>;
    /** Situational keys auto-selected from the target's state (#393). Tracked
     *  separately from {@link _activeCombatSituationals} so a target change can
     *  refresh its own picks without clobbering keys the player toggled by hand;
     *  a manual toggle drops the key from this set, taking ownership of it. */
    declare _autoSituationals: Set<string>;
    declare _sizeModifierKey: string | null;
    declare _specialOptionsExpanded: boolean;
    declare _sizeExpanded: boolean;
    declare _rangeExpanded: boolean;
    declare _situationalExpanded: boolean;
    declare _initialized: boolean;
    declare _cachedSituationalModifiers: SituationalModifierEntry[] | null;
    declare _pickerOutsideHandler: ((e: PointerEvent) => void) | null;
    /** Foundry `targetToken` hook id while open, so the range/situational preview tracks target changes live (#233). */
    declare _targetHookId: number | null;
    /** The targeted token's id, so the roster dropdown shows that token rather than any copy of its actor (#764). */
    declare _targetTokenId: string | null;
    declare _psyMode: PsyMode;
    declare _pushLevel: number;
    /**
     * Token ids of the allies selected to assist (#60). Replaces the old bare
     * `_assistantCount` integer: a raw number let a player claim assistance from
     * allies who are not on the scene or do not know the skill, and gave the chat
     * card nothing to name. The bonus is derived from the selection size (still
     * capped by `DEFAULT_ASSISTANT_CAP`) and the names come along for free.
     */
    declare _selectedAssistantIds: Set<string>;
    /** Extended-test toggle (#59) — when true, rolled DoS accumulate against `_extendedThreshold`. */
    declare _extended: boolean;
    /** Threshold of cumulative DoS the extended test must reach (#59). */
    declare _extendedThreshold: number;
    /** Alt-characteristic override for skill rolls (#61). `null` = use the skill's listed characteristic. */
    declare _charOverride: string | null;
    /**
     * The base a skill roll shows in place of its own, with the base row's label: another
     * characteristic was picked, or the line refuses the skill untrained. `null` = the roll's own base.
     */
    declare _skillBase: { target: number; label: string } | null;
    /** Climbing-surface modifier for Athletics rolls (#146). Defaults to 'standard' (no modifier). */
    declare _climbSurface: ClimbingSurface;
    /**
     * The skill-use item picker to give keyboard focus after the next render (#535):
     * a re-render replaces the `<select>` the player was on, and choosing an
     * item-choice use moves them straight to its picker.
     */
    declare _itemPickerFocus: SkillUseItemSlotKey | null;

    /**
     * @param {ActionData} actionData  Any ActionData subclass (SimpleSkillData, WeaponActionData, etc.)
     * @param {object} [options={}]    Dialog options.
     */
    constructor(actionData: ActionData, options: Partial<ApplicationV2Config.DefaultOptions> = {}) {
        super(options);
        this.actionData = actionData;
        this._selectedDifficultyIndex = presetDifficultyIndex(UnifiedRollDialog.DIFFICULTIES, actionData.presetDifficulty);
        this._situationalModifiers = {};
        this._customModifier = 0;
        this._manualRollTens = null;
        this._manualRollUnits = null;
        this._diceInputMode = 'two-dice';
        this._singleRollValue = null;
        this._rollResult = null;
        this._difficultyPickerOpen = false;
        this._showCustomModifier = false;
        this._contextExpanded = true;
        this._previousTarget = null;
        this._selectedRangeBracket = null;
        this._targetTokenId = null;

        // Card-based weapon panel state
        this._attackModeKey = 'standard';
        this._selectedSkillVariant = null;
        this._keepMode = 'normal';
        this._aimModeKey = 'none';
        this._activeCombatSituationals = new Set();
        this._autoSituationals = new Set();
        this._sizeModifierKey = null; // null = use target actor size, string = user override
        this._specialOptionsExpanded = false;
        this._sizeExpanded = false;
        this._rangeExpanded = false;
        this._situationalExpanded = false;
        this._initialized = false;
        this._cachedSituationalModifiers = null;
        this._pickerOutsideHandler = null;
        this._targetHookId = null;
        this._itemPickerFocus = null;
        this._psyMode = 'unfettered';
        this._pushLevel = 1;
        this._selectedAssistantIds = new Set<string>();
        this._extended = false;
        this._extendedThreshold = 5;
        this._charOverride = null;
        this._skillBase = null;
        this._climbSurface = 'standard';
    }

    /* -------------------------------------------- */

    /** @override */
    static override DEFAULT_OPTIONS = {
        tag: 'form',
        classes: ['wh40k-rpg', 'dialog', 'unified-roll-dialog', 'standard-form'],
        actions: {
            toggleDifficultyPicker: UnifiedRollDialog.#onToggleDifficultyPicker,
            selectDifficulty: UnifiedRollDialog.#onSelectDifficulty,
            toggleSituational: UnifiedRollDialog.#onToggleSituational,
            toggleHitSpread: UnifiedRollDialog.#onToggleHitSpread,
            toggleSelectableQuality: UnifiedRollDialog.#onToggleSelectableQuality,
            customModUp: UnifiedRollDialog.#onCustomModUp,
            customModDown: UnifiedRollDialog.#onCustomModDown,
            toggleCustomModifier: UnifiedRollDialog.#onToggleCustomModifier,
            submitToChat: UnifiedRollDialog.#onSubmitToChat,
            systemRoll: UnifiedRollDialog.#onSystemRoll,
            clearManualRoll: UnifiedRollDialog.#onClearManualRoll,
            toggleDiceMode: UnifiedRollDialog.#onToggleDiceMode,
            toggleContextSection: UnifiedRollDialog.#onToggleContextSection,
            selectWeapon: UnifiedRollDialog.#onSelectWeapon,
            selectPower: UnifiedRollDialog.#onSelectPower,
            selectRangeBracket: UnifiedRollDialog.#onSelectRangeBracket,
            selectTarget: UnifiedRollDialog.#onSelectTarget,
            selectSkillVariant: UnifiedRollDialog.#onSelectSkillVariant,
            selectKeepMode: UnifiedRollDialog.#onSelectKeepMode,
            selectSkillUse: UnifiedRollDialog.#onSelectSkillUse,
            selectAttackMode: UnifiedRollDialog.#onSelectAttackMode,
            selectAimMode: UnifiedRollDialog.#onSelectAimMode,
            toggleCombatSituational: UnifiedRollDialog.#onToggleCombatSituational,
            selectSizeModifier: UnifiedRollDialog.#onSelectSizeModifier,
            toggleSpecialOptions: UnifiedRollDialog.#onToggleSpecialOptions,
            toggleGrappleAttempt: UnifiedRollDialog.#onToggleGrappleAttempt,
            toggleSizeSection: UnifiedRollDialog.#onToggleSizeSection,
            toggleRangeSection: UnifiedRollDialog.#onToggleRangeSection,
            toggleSituationalSection: UnifiedRollDialog.#onToggleSituationalSection,
            setPsyMode: UnifiedRollDialog.#onSetPsyMode,
            incrementPushLevel: UnifiedRollDialog.#onIncrementPushLevel,
            decrementPushLevel: UnifiedRollDialog.#onDecrementPushLevel,
            toggleAssistant: UnifiedRollDialog.#onToggleAssistant,
            setCharacteristicOverride: UnifiedRollDialog.#onSetCharacteristicOverride,
            setClimbSurface: UnifiedRollDialog.#onSetClimbSurface,
            toggleExtended: UnifiedRollDialog.#onToggleExtended,
            setExtendedThreshold: UnifiedRollDialog.#onSetExtendedThreshold,
            cancel: UnifiedRollDialog.#onCancel,
        },
        form: {
            handler: UnifiedRollDialog.#onFormSubmit,
            submitOnChange: true,
            closeOnSubmit: false,
        },
        position: {
            width: 460,
            // eslint-disable-next-line no-restricted-syntax -- boundary: ApplicationV2 position.height accepts 'auto' at runtime but is typed as number
            height: 'auto' as unknown as number,
        },
        window: {
            title: 'WH40K.Roll.Title' as const,
        },
    };

    /* -------------------------------------------- */

    /** @override */
    static override PARTS = {
        header: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/header.hbs',
            container: URD_BODY_CONTAINER,
        },
        targetDisplay: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/target-display.hbs',
            container: URD_BODY_CONTAINER,
        },
        modifiers: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/modifiers.hbs',
            container: URD_BODY_CONTAINER,
        },
        contextPanel: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/context-panel.hbs',
            container: URD_BODY_CONTAINER,
        },
        diceInput: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/dice-input.hbs',
            container: URD_BODY_CONTAINER,
        },
        footer: {
            template: 'systems/wh40k-rpg/templates/prompt/unified/footer.hbs',
        },
    };

    /* -------------------------------------------- */
    /*  Constants                                    */
    /* -------------------------------------------- */

    /** The difficulty ladder, derived from the canonical `WH40K.difficulties`
     * CONFIG map joined with shared presentation (icons/descriptions). A getter
     * so it resolves after CONFIG is populated and reflects any rebalance. */
    static get DIFFICULTIES(): DifficultyPreset[] {
        return buildDifficultyPresets();
    }

    /* -------------------------------------------- */
    /*  Properties                                   */
    /* -------------------------------------------- */

    /**
     * Detect the roll type from the action data.
     * @returns {"simple"|"weapon"|"psychic"|"forceField"}
     */
    get rollType(): 'simple' | 'weapon' | 'psychic' | 'forceField' {
        const rd = this.rollData;
        if (rd.constructor.name === 'WeaponRollData') return 'weapon';
        if (rd.constructor.name === 'PsychicRollData') return 'psychic';
        if (rd['forceField'] !== undefined && rd['forceField'] !== false && rd['forceField'] !== null) return 'forceField';
        return 'simple';
    }

    /** @returns {object} The action's roll data (every action carries one, the force-field roll included, #645) */
    // eslint-disable-next-line no-restricted-syntax -- boundary: rollData carries roll-type-specific extension fields read by templates
    get rollData(): RollData & Record<string, unknown> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: heterogeneous roll data bag; the subclass fields are read by key below
        return this.actionData.rollData as RollData & Record<string, unknown>;
    }

    /** Get the current difficulty preset */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- leading underscore is Foundry V2 convention for accessor-like members
    get _currentDifficulty(): (typeof UnifiedRollDialog.DIFFICULTIES)[number] {
        const ctor = this.constructor as typeof UnifiedRollDialog;
        const difficulty = ctor.DIFFICULTIES[this._selectedDifficultyIndex] ?? ctor.DIFFICULTIES[0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: DIFFICULTIES[0] may be undefined; guard is required at runtime
        if (difficulty === undefined) throw new Error('DIFFICULTIES is empty');
        return difficulty;
    }

    /** Get the applicable modifier list for the current roll type */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- leading underscore is Foundry V2 convention for accessor-like members
    get _applicableModifiers(): SituationalModifierEntry[] {
        // eslint-disable-next-line no-restricted-syntax -- boundary: _cachedSituationalModifiers is nullable state initialized to null, not a DataModel field
        return this._cachedSituationalModifiers ?? [];
    }

    /** Compute the manual roll total, or null if incomplete */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- leading underscore is Foundry V2 convention for accessor-like members
    get _manualRollTotal(): number | null {
        if (this._diceInputMode === 'two-dice') {
            if (this._manualRollTens === null || this._manualRollUnits === null) return null;
            const total = this._manualRollTens * 10 + this._manualRollUnits;
            return total === 0 ? 100 : total;
        } else {
            return this._singleRollValue;
        }
    }

    /* -------------------------------------------- */
    /*  Rendering                                    */
    /* -------------------------------------------- */

    /** @inheritDoc */
    // eslint-disable-next-line no-restricted-syntax, complexity -- boundary: ApplicationV2 _prepareContext has a loose Foundry signature; method is a single context-assembly pass that cannot be easily split
    override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
        // Initialize on first render
        if (!this._initialized && typeof this.rollData['initialize'] === 'function') {
            (this.rollData['initialize'] as () => void)();
            this._initialized = true;

            // Sync card state with initial rollData
            if (this.rollType === 'weapon') {
                const isRanged = this.rollData.weapon?.isRanged === true;
                this._attackModeKey = getAttackModeKeyForAction(this.rollData.action, isRanged);
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- rollData.modifiers may be absent at runtime on uninitialised weapon roll data
                this._aimModeKey = getAimKeyForModifier(this.rollData.modifiers?.['aim'] ?? 0);
                // An Aim already taken (from the action list) is used by this attack (#768).
                const carried = preselectedAim(this.#aimSituation());
                if (carried !== 'none') {
                    this._aimModeKey = carried;
                    this.rollData.modifiers['aim'] = getAimModifier(carried);
                }
                // Auto-calculate range from the user's current target (#233): if a ranged
                // weapon roll opens with a target already selected, resolve the distance from
                // the token positions so the range band/bonus are correct on open — the player
                // no longer has to press "select target" first. No-ops when nothing is targeted.
                if (isRanged) {
                    this.#applyTargetDistance(false);
                }

                // Auto-select situational modifiers from the target's position (#393 /
                // #406 / #407): higher ground and cover. The target's CONDITIONS
                // (Prone, Stunned, …) are applied by the roll itself from the
                // condition documents (`rules/targeted-conditions.ts`).
                this.#applyTargetSituationals();
            }
        }

        if (typeof this.rollData['update'] === 'function') {
            await (this.rollData['update'] as () => Promise<void>)();
        }

        // Re-shape the roll for the selected skill use (#432) on EVERY render, not
        // only when the pick changes: the RAW First-Aid difficulty scales with the
        // patient, so retargeting in-dialog must re-derive it.
        this.#skillUseHost()?.syncSkillUse();

        const context = await super._prepareContext(options);
        const rollData = this.rollData;
        const isForceField = this.rollType === 'forceField';

        // Collect situational modifiers from the actor
        if (!isForceField) {
            this._cachedSituationalModifiers = this._collectSituationalModifiers();
        }

        // The controls' own values (force fields have no modifiers). The target is
        // NOT summed from these: it is summed below from the committed record.
        const customMod = isForceField ? 0 : this._customModifier;
        const selectedAssistants = this._selectedAssistants();
        const assistanceMod = isForceField ? 0 : getAssistanceBonus(selectedAssistants.length);
        const tryAgainAdvice = isForceField ? null : this._tryAgainAdvice();
        const tryAgainPenalty = tryAgainAdvice?.cumulativePenalty ?? 0;

        // Skill panel — alt-characteristic dropdown + untrained-halving indicator (#61).
        // Reads `altCharacteristics` from the matching compendium/world skill item on the
        // source actor, then runs `resolveUntrainedTarget` so the dialog can swap the
        // characteristic and surface halving / blocked-advanced advisories. The override
        // characteristic mutates `baseTarget` so every downstream modifier ramp re-computes.
        let skillPanel: {
            visible: boolean;
            characteristic: string;
            characteristicLabel: string;
            altOptions: Array<{ value: string; label: string; isCurrent: boolean }>;
            halved: boolean;
            untrainedAdvanced: boolean;
        } | null = null;
        this._skillBase = null;
        if (this.rollType === 'simple' && rollData.type === 'Skill') {
            const sourceActor = (rollData.sourceActor ?? rollData['actor']) as
                | {
                      // eslint-disable-next-line no-restricted-syntax -- boundary: per-actor skill / characteristic bags are typed loosely on WH40KBaseActor; structural read suffices
                      skills?: Record<string, { label?: string; advance?: number; characteristic?: string; current?: number; basic?: boolean }>;
                      characteristics?: Record<string, { total?: number; label?: string; short?: string }>;
                      // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry items.find returns the matched document with `unknown` until cast at use site
                      items?: { find?: (cb: (i: { type?: string; name?: string; system?: { identifier?: string } }) => boolean) => unknown };
                  }
                | null
                | undefined;
            const rollKey = (rollData.rollKey as string | null | undefined) ?? null;
            const actorSkill = rollKey !== null ? sourceActor?.skills?.[rollKey] : undefined;
            // A character's skill stores the abbreviation ("Int"); the totals are keyed by the full name.
            const listedChar = characteristicFromAbbrev(actorSkill?.characteristic ?? '') ?? actorSkill?.characteristic ?? '';
            // Specialist-skill rolls target one entry; the document passes that entry's
            // effective rank + current via rollData.skillRank/baseTarget. Prefer those so
            // a trained specialisation isn't read as the parent skill's ~0 advance and
            // halved/blocked as "untrained" (#225). Falls back to the parent skill for
            // non-specialist rolls (skillRank absent).
            const rolledRank = rollData['skillRank'];
            const advance = rolledRank === undefined ? Number(actorSkill?.advance ?? 0) : Number(rolledRank);
            const skillCurrent = rolledRank === undefined ? Number(actorSkill?.current ?? rollData.baseTarget) : Number(rollData.baseTarget);
            const listedCharTotal = Number(sourceActor?.characteristics?.[listedChar]?.total ?? 0);
            const trainingBonus = skillCurrent - listedCharTotal;

            // Locate the matching skill item to read altCharacteristics off its DataModel.
            // eslint-disable-next-line no-restricted-syntax -- boundary: items.find is typed as returning unknown; per-system skill item schema is asserted via altCharacteristics presence
            const skillItem = sourceActor?.items?.find?.((i) => i.type === 'skill' && (i.system?.identifier === rollKey || i.name === rollKey)) as
                | { system?: { altCharacteristics?: string[]; isBasic?: boolean } }
                | undefined;
            const altCharacteristics = Array.isArray(skillItem?.system?.altCharacteristics) ? skillItem.system.altCharacteristics : [];
            // NPCs hold skills as the `system.skills` value-map and carry NO skill Items
            // (docs/pack-authoring.md: "Skills are not items"), so `skillItem` is undefined and
            // the NPC map entry has no `basic` flag. Falling through to a literal `false`
            // classified every NPC skill as Advanced and blocked even Basic ones (#476).
            // Resolve from the catalog via the leaf `isBasicSkill` helper — the fact still
            // lives once in SKILL_DEFINITIONS (#273), reached without importing a DataModel
            // into applications/ (3-layer rule) and without SkillKeyHelper's global.d.ts
            // edge, which closes 9 dependency cycles.
            const catalogBasic = rollKey !== null && rollKey !== '' ? isBasicSkill(rollKey) : undefined;
            const isBasic = skillItem?.system?.isBasic ?? actorSkill?.basic ?? catalogBasic ?? false;

            const charOverride = this._charOverride;
            const effectiveChar = charOverride ?? listedChar;
            const usingAlt = this._charOverride !== null && this._charOverride !== listedChar;
            rollData.characteristicOverride = usingAlt ? effectiveChar : '';
            const altCharTotal = usingAlt ? Number(sourceActor?.characteristics?.[effectiveChar]?.total ?? 0) : 0;

            // Which skills can't be tested untrained is each line's own rule (#757): an Advanced
            // skill on the career lines (DH1, RT, DW), a Specialist skill on DH2 and Only War,
            // the skills Black Crusade's table marks. The untrained base itself (−20, or half the
            // characteristic on the career lines) is already in skillCurrent from prepare time
            // (computeSkillTarget), so nothing is halved here.
            // `gameSystem` is a schema field on character/vehicle but NOT on npc — on the
            // NPC DataModel it exists only as a static on the model class. Reading just the
            // instance path yielded '' for every NPC (#476).
            // eslint-disable-next-line no-restricted-syntax -- boundary: the actor's system DataModel exposes gameSystem either as a schema field or as a static on its constructor; neither is on the shared union
            const actorSystemData = (sourceActor as { system?: { gameSystem?: string; constructor?: unknown } } | null | undefined)?.system;
            const staticGameSystem = (actorSystemData?.constructor as { gameSystem?: string } | undefined)?.gameSystem;
            const actorGameSystem = actorSystemData?.gameSystem ?? staticGameSystem ?? '';
            const untrainedRules = untrainedSkillRulesFor(actorGameSystem === '' ? undefined : actorGameSystem);
            // A skill missing from the catalog falls back to the Basic flag resolved above.
            const traits = (rollKey !== null && rollKey !== '' ? skillUntrainedTraits(rollKey) : undefined) ?? { advanced: !isBasic, hasEntries: false };
            const testedSpecialisation = rollData['skillSpecialisation'];
            const untrainedForbidden =
                untrainedRules !== null &&
                rollKey !== null &&
                untrainedTestForbidden(untrainedRules, traits, rollKey, typeof testedSpecialisation === 'string' ? testedSpecialisation : undefined);

            const resolved = resolveUntrainedTarget({
                advance,
                isBasic: !untrainedForbidden,
                characteristicTotal: listedCharTotal + trainingBonus,
                ...(usingAlt ? { altCharacteristicTotal: altCharTotal + trainingBonus } : {}),
                halveOnNonBasic: false,
                allowUntrainedAdvanced: false,
            });
            const charLabel = (c: string): string => {
                if (c === '') return '';
                const key = `WH40K.Characteristic.${capitalize(c)}`;
                const localized = game.i18n.localize(key);
                return localized === key ? c : localized;
            };
            // Only override the base when the characteristic changed or the rules did; otherwise the
            // roll keeps its own. The roll commits this base with its label (`_applyModifiersToRollData`),
            // so the card prints and the dice use the number shown here.
            if (usingAlt || resolved.halved || resolved.untrainedAdvanced) {
                const format = (key: string, data: Record<string, string>): string => game.i18n.format(key, data);
                const specialisation = typeof testedSpecialisation === 'string' && testedSpecialisation !== '' ? testedSpecialisation : null;
                const skillName = game.i18n.localize(actorSkill?.label ?? rollKey ?? '');
                const tested = testedSkillLabel({ skill: skillName, specialisation, untrained: advance <= 0 }, format);
                // The roll's own label still holds when only the number changed; an NPC's skill names no characteristic here.
                const keepsLabel = effectiveChar === '' || (!usingAlt && rollData.baseLabel !== '');
                const label = keepsLabel ? rollData.baseLabel : testedSkillBaseLabel(charLabel(effectiveChar), tested, format);
                this._skillBase = { target: resolved.target, label };
            }
            const altOptions: Array<{ value: string; label: string; isCurrent: boolean }> = [];
            altOptions.push({
                value: listedChar,
                label: game.i18n.format('WH40K.UntrainedSkill.DefaultOption', { name: charLabel(listedChar) }),
                isCurrent: !usingAlt,
            });
            for (const alt of altCharacteristics) {
                if (alt === listedChar) continue;
                altOptions.push({ value: alt, label: charLabel(alt), isCurrent: this._charOverride === alt });
            }

            const showPanel = altCharacteristics.length > 0 || resolved.halved || resolved.untrainedAdvanced;
            skillPanel = {
                visible: showPanel,
                characteristic: effectiveChar,
                characteristicLabel: charLabel(effectiveChar),
                altOptions,
                halved: resolved.halved,
                untrainedAdvanced: resolved.untrainedAdvanced,
            };
        }

        const baseTarget = isForceField ? Number(rollData['protectionRating']) || 0 : (this._skillBase?.target ?? rollData.baseTarget) || 0;

        // The target and its breakdown come from the SAME record and the SAME
        // component builder the chat card commits (#489): the roll's assembled
        // modifiers (collector buckets, attack specials, passive to-hit, range …)
        // with the dialog's pending modifiers merged over them. Every component the
        // card will print is a hoverable row here, and the ±60 cap applies here too.
        const breakdown = isForceField ? null : this._targetBreakdown(baseTarget);
        const finalTarget = breakdown?.finalTarget ?? Math.max(0, baseTarget);
        const targetComponents = breakdown?.components ?? [];
        // The passive bonuses already inside the base, each by its source (#781):
        // "Base 35 | Superior Chirurgeon +20" rather than "Base 55".
        const baseSplit = isForceField ? splitPassiveBase(baseTarget, []) : splitPassiveBase(baseTarget, this._passiveModifierRows());
        const targetTooltipData = prepareModifierTooltipData(game.i18n.localize('WH40K.Roll.TargetLabel'), [
            { name: game.i18n.localize('WH40K.CharacteristicSetup.Base'), value: baseSplit.own },
            ...baseSplit.components.map((component) => ({ name: component.label, value: component.value })),
            ...targetComponents.map((component) => ({ name: component.label, value: component.value })),
        ]);
        const isAthletics = this._isAthletics();
        const climbMod = this._climbModifier();

        // Dynamic color class based on success chance (tw-* arbitrary values for color + text-shadow)
        let targetColorClass: string;
        if (finalTarget <= 15) targetColorClass = 'tw-text-[#dc2626] tw-[text-shadow:0_0_20px_rgba(220,38,38,0.5),0_2px_8px_rgba(0,0,0,0.6)]';
        else if (finalTarget <= 30) targetColorClass = 'tw-text-[#f87171] tw-[text-shadow:0_0_20px_rgba(248,113,113,0.4),0_2px_8px_rgba(0,0,0,0.6)]';
        else if (finalTarget <= 45) targetColorClass = 'tw-text-[#fbbf24] tw-[text-shadow:0_0_25px_rgba(251,191,36,0.4),0_2px_8px_rgba(0,0,0,0.6)]';
        else if (finalTarget <= 60) targetColorClass = 'tw-text-gold tw-[text-shadow:0_0_30px_rgba(201,162,39,0.4),0_2px_8px_rgba(0,0,0,0.6)]';
        else if (finalTarget <= 80) targetColorClass = 'tw-text-[#4ade80] tw-[text-shadow:0_0_30px_rgba(74,222,128,0.5),0_2px_8px_rgba(0,0,0,0.6)]';
        else targetColorClass = 'tw-text-[#22d3ee] tw-[text-shadow:0_0_35px_rgba(34,211,238,0.5),0_0_60px_rgba(34,211,238,0.2),0_2px_8px_rgba(0,0,0,0.6)]';

        // Track previous target for animation
        // eslint-disable-next-line no-restricted-syntax -- boundary: _previousTarget is dialog state (number | null), not a DataModel field; null signals "first render"
        this._previousTarget = this._previousTarget ?? finalTarget;

        // Calculate roll result if manual roll is complete
        let rollResult = null;
        const manualTotal = this._manualRollTotal;
        if (manualTotal !== null) {
            // The count the line prints (#335): Gen 1 has no base degree.
            const method = resolveDegreesMethod(this.rollData.gameSystemId);
            const success = isD100Success(manualTotal, finalTarget);
            const degrees = printedDegrees(method, success, finalTarget, manualTotal);
            rollResult = success ? { success: true, dos: degrees, dof: 0, total: manualTotal } : { success: false, dos: 0, dof: degrees, total: manualTotal };
        }
        this._rollResult = rollResult;

        // Difficulty data
        const difficulty = this._currentDifficulty;

        // Build difficulty picker list (ordered relative to current)
        const ctor = this.constructor as typeof UnifiedRollDialog;
        const difficultyPicker = ctor.DIFFICULTIES.map((d, i) => ({
            ...d,
            index: i,
            isCurrent: i === this._selectedDifficultyIndex,
            modifierLabel: d.modifier >= 0 ? `+${d.modifier}` : `${d.modifier}`,
        }));

        // Situational modifiers with toggle state
        // eslint-disable-next-line no-restricted-syntax -- boundary: _cachedSituationalModifiers is dialog state (null = not yet collected), not a DataModel field
        const allSituationalModifiers = (this._cachedSituationalModifiers ?? []).map((m) => ({
            ...m,
            active: m.spent !== true && (this._situationalModifiers[`${m.key}_${m.source}`] ?? false),
            toggleKey: `${m.key}_${m.source}`,
            valueLabel: m.value >= 0 ? `+${m.value}` : `${m.value}`,
        }));
        // Split gear-sourced modifiers into their own labelled chip group (#480), so
        // "which of my items could help this roll" is answerable at a glance instead
        // of being mixed in with talent/trait/condition pills. Eligibility is still
        // the data-driven key match in `getSituationalModifiers` — this only groups
        // by the owning item's document type, never by item name.
        const gearModifiers = allSituationalModifiers.filter((m) => GEAR_SOURCE_TYPES.has(m.sourceType ?? ''));
        const situationalModifiers = allSituationalModifiers.filter((m) => !GEAR_SOURCE_TYPES.has(m.sourceType ?? ''));
        const hasSituationalModifiers = situationalModifiers.length > 0;
        const hasGearModifiers = gearModifiers.length > 0;

        // Test variants (#246) — homebrew-gated skill sub-tests.
        const skillVariants = this._getSkillVariants();

        // Roll type specific data
        const isWeapon = this.rollType === 'weapon';
        const isPsychic = this.rollType === 'psychic';
        const isSimple = this.rollType === 'simple';

        // Actor info
        const actor = rollData.sourceActor as { name?: string; img?: string } | null;
        const actorName = actor?.name ?? '';
        const actorImg = actor?.img ?? '';

        // Roll name
        /* eslint-disable @typescript-eslint/no-unnecessary-condition -- forceField and rollData.name may be absent at runtime; optional chain + ?? is defensive */
        const rollName = isForceField
            ? ((rollData['forceField'] as { name?: string } | null | undefined)?.name ?? '') || 'Force Field'
            : (rollData.name ?? '') || (rollData.nameOverride ?? '') || 'Test';
        /* eslint-enable @typescript-eslint/no-unnecessary-condition */
        /* eslint-disable @typescript-eslint/no-unnecessary-condition -- rollData.action may be absent at runtime on uninitialised roll data despite its type */
        // A test titled after something else names the skill it rolls (#677); `type` stays as the dialog logic reads it.
        const rollSubtitle = isForceField
            ? game.i18n.localize('WH40K.Chat.ForceField.Activation')
            : rollData.testedSkill !== ''
            ? rollData.testedSkill
            : (typeof rollData.type === 'string' && rollData.type.length > 0 ? rollData.type : null) ?? rollData.action ?? '';
        /* eslint-enable @typescript-eslint/no-unnecessary-condition */

        // `_gameSystemId` (for the per-system `{{themeClassFor}}` on the roll prompt) is
        // injected into `context` by ApplicationV2Mixin._prepareContext from the rolling
        // actor; it flows through the `...context` spread below (#422).
        return {
            ...context,
            rollData,
            actorName,
            actorImg,
            rollName,
            rollSubtitle,
            baseTarget,
            baseLabel: this._skillBase?.label ?? rollData.baseLabel,
            baseOwnTarget: baseSplit.own,
            basePassive: baseSplit.components,
            finalTarget,
            targetColorClass,
            // One hoverable row per component of the target, the card's rows (#489).
            targetComponents,
            targetTooltipData,
            targetCapFired: breakdown?.capFired ?? false,
            targetRawModifierTotal: breakdown?.rawModifierTotal ?? 0,
            targetModifierTotal: breakdown?.modifierTotal ?? 0,
            previousTarget: this._previousTarget,
            difficulty,
            customMod,
            difficultyPicker,
            difficultyPickerOpen: this._difficultyPickerOpen,
            situationalModifiers,
            hasSituationalModifiers,
            gearModifiers,
            hasGearModifiers,
            skillVariants,
            hasSkillVariants: skillVariants.length > 0,
            hasSuppressedSkillVariants: this._hasSuppressedSkillVariants(),
            selectedSkillVariant: this._selectedSkillVariant,
            // Advantage / Disadvantage / Emphasis selector (homebrew; hidden while the setting is off).
            keepModeOptions: WH40KSettings.isRollKeepModes() ? keepModeOptions(this._keepMode) : [],
            // Inline skill-use picker (#432) + the shared target selector it reveals
            // for a target-directed use. Both live in the `modifiers` part.
            ...this.#getSkillUseContext(),
            // Opposed test against a chosen opponent (#787): the same target selector.
            ...this.#getOpposedTestContext(),
            ...(this.#skillUseHost() !== null || this.#offersOpposedTest() ? this.#getTargetSelectorContext() : {}),
            showCustomModifier: this._showCustomModifier || this._customModifier !== 0,
            assistantCount: selectedAssistants.length,
            assistanceBonus: assistanceMod,
            assistantMax: DEFAULT_ASSISTANT_CAP,
            // One chip per ally on the scene who is friendly, not the roller, and
            // trained in the skill (#60). `atCap` disables unselected chips once the
            // RAW cap is reached rather than silently ignoring the extra pick.
            assistChips: this._assistCandidates().map((candidate) => ({
                id: candidate.id,
                name: candidate.name,
                isSelected: this._selectedAssistantIds.has(candidate.id),
                atCap: !this._selectedAssistantIds.has(candidate.id) && selectedAssistants.length >= DEFAULT_ASSISTANT_CAP,
            })),
            hasAssistChips: this._assistCandidates().length > 0,
            assistBonusPerAlly: ASSIST_BONUS_PER_ALLY,
            // Read-only passive modifiers already folded into the target (#484):
            // talent/trait/curse/drug/condition grants from `system.modifierSources`.
            // Display-only — they are NOT re-summed into finalTarget, because
            // `_applyModifiersToCharacteristics` / `…ToSkills` already baked them
            // into the base value this dialog starts from.
            passiveModifiers: this._passiveModifierRows(),
            hasPassiveModifiers: this._passiveModifierRows().length > 0,
            // The note names the base the rows are folded into (#525): a weapon
            // attack's base is a characteristic, not a skill.
            passiveModifierNoteKey: passiveModifierNoteKey(passiveBaseKind(rollData.type, rollData.rollKey)),
            extended: this._extended,
            extendedThreshold: this._extendedThreshold,
            tryAgainAdvice,
            tryAgainPenalty,
            tryAgainPenaltyLabel: tryAgainPenalty < 0 ? `${tryAgainPenalty}` : tryAgainPenalty > 0 ? `+${tryAgainPenalty}` : '0',
            rollResult,
            allowManualRoll: WH40KSettings.isManualRollEnabled(),
            manualRollTens: this._manualRollTens,
            manualRollUnits: this._manualRollUnits,
            singleRollValue: this._singleRollValue,
            diceInputMode: this._diceInputMode,
            isTwoDice: this._diceInputMode === 'two-dice',
            hasManualRoll: manualTotal !== null,
            manualRollTotal: manualTotal,
            contextExpanded: this._contextExpanded,
            // Roll type flags
            isWeapon,
            isPsychic,
            isForceField,
            // Skill alt-characteristic panel (#61)
            skillPanel,
            hasSkillPanel: skillPanel?.visible === true,
            isSimple,
            // Climbing-surface picker (#146 — errata). Visible only on Athletics rolls.
            isAthletics,
            climbSurface: this._climbSurface,
            climbSurfaceOptions: [
                { value: 'standard', label: game.i18n.localize('WH40K.Climbing.Standard'), isCurrent: this._climbSurface === 'standard' },
                { value: 'sheer', label: game.i18n.localize('WH40K.Climbing.Sheer'), isCurrent: this._climbSurface === 'sheer' },
                { value: 'easy', label: game.i18n.localize('WH40K.Climbing.Easy'), isCurrent: this._climbSurface === 'easy' },
            ],
            climbMod,
            hasContextPanel: isWeapon || isPsychic || isForceField || isAthletics || skillPanel?.visible === true,
            // Weapon data
            ...(isWeapon ? this._getWeaponContext() : {}),
            // Psychic data
            ...(isPsychic ? this._getPsychicContext() : {}),
            // Force field data
            ...(isForceField ? this._getForceFieldContext() : {}),
            // Base char
            baseChar: rollData.baseChar || '',
        };
    }

    /** @inheritDoc */
    override async _onRender(context: HandlebarsContext, options: ApplicationRenderOptions): Promise<void> {
        await super._onRender(context, options);

        // Keep the auto-range/situational preview live as the target changes (#233).
        // On open and via "select target" the range band/bonus already resolve from
        // the target distance, but retargeting a firearm while the dialog stays open
        // left the previewed range stale (`#applyTargetDistance` runs only on init).
        // Register a `targetToken` hook (weapon rolls only), re-resolving distance +
        // situationals and re-rendering when THIS user retargets; torn down in `_onClose`.
        if (this._targetHookId === null && this.rollType === 'weapon') {
            const onTarget = (user: { id?: string }): void => {
                if (user.id !== game.user.id) return;
                // A fresh target should follow the calculated bracket, not a stale manual override.
                this._selectedRangeBracket = null;
                this.#applyTargetDistance(false);
                this.#applyTargetSituationals();
                void this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
            };
            this._targetHookId = hooksOn('targetToken', onTarget);
        }

        // Give keyboard focus back to the skill-use item picker a re-render replaced,
        // or move it to the picker a newly chosen item-choice use opened (#535).
        if (this._itemPickerFocus !== null) {
            const pickerId = skillUseItemInputId(this.id, this._itemPickerFocus);
            this._itemPickerFocus = null;
            this._el.querySelector<HTMLSelectElement>(`#${CSS.escape(pickerId)}`)?.focus();
        }

        // Auto-select number inputs on focus
        this._el.querySelectorAll('input[type="number"], input[data-dtype="Number"]').forEach((input) => {
            input.addEventListener('focus', (e) => (e.target as HTMLInputElement).select());
        });

        // Set up two-dice input handlers
        const tensInput = this._el.querySelector<HTMLInputElement>('#manual-tens');
        const unitsInput = this._el.querySelector<HTMLInputElement>('#manual-units');
        if (tensInput) {
            tensInput.addEventListener('input', (e) => {
                const val = parseInt((e.target as HTMLInputElement).value, 10);
                this._manualRollTens = val >= 0 && val <= 9 ? val : null;
                if (this._manualRollTens !== null && unitsInput) {
                    unitsInput.focus();
                    unitsInput.select();
                }
                void this.render(false, { parts: ['diceInput', 'footer'] });
            });
        }
        if (unitsInput) {
            unitsInput.addEventListener('input', (e) => {
                const val = parseInt((e.target as HTMLInputElement).value, 10);
                this._manualRollUnits = val >= 0 && val <= 9 ? val : null;
                void this.render(false, { parts: ['diceInput', 'footer'] });
            });
        }

        // Single number input
        const singleInput = this._el.querySelector<HTMLInputElement>('#manual-single');
        if (singleInput) {
            singleInput.addEventListener('input', (e) => {
                const val = parseInt((e.target as HTMLInputElement).value, 10);
                this._singleRollValue = val >= 1 && val <= 100 ? val : null;
                void this.render(false, { parts: ['diceInput', 'footer'] });
            });
        }

        // Custom modifier input
        const customInput = this._el.querySelector<HTMLInputElement>('#unified-custom-modifier');
        if (customInput) {
            customInput.addEventListener('change', (e) => {
                this._customModifier = parseInt((e.target as HTMLInputElement).value, 10) || 0;
                void this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
            });
        }

        // Animate target number if changed
        const targetEl = this._el.querySelector<HTMLElement>('.urd-target__number');
        if (targetEl && this._previousTarget !== null) {
            const newTarget = parseInt(targetEl.dataset['value'] ?? '', 10) || 0;
            if (this._previousTarget !== newTarget) {
                this._animateTargetNumber(targetEl, this._previousTarget, newTarget);
                this._playTickSound();
            }
            this._previousTarget = newTarget;
        }

        // Click-outside to close difficulty picker
        if (this._pickerOutsideHandler) {
            document.removeEventListener('pointerdown', this._pickerOutsideHandler);
            this._pickerOutsideHandler = null;
        }
        if (this._difficultyPickerOpen) {
            const picker = this._el.querySelector('.urd-difficulty-picker');
            if (picker) {
                const handler: (e: PointerEvent) => void = (e) => {
                    const eTarget = e.target as Node | null;
                    if (!picker.contains(eTarget) && !(eTarget as HTMLElement | null)?.closest('[data-action="toggleDifficultyPicker"]')) {
                        this._difficultyPickerOpen = false;
                        document.removeEventListener('pointerdown', handler);
                        this._pickerOutsideHandler = null;
                        void this.render(false, { parts: ['targetDisplay'] });
                    }
                };
                this._pickerOutsideHandler = handler;
                setTimeout(() => document.addEventListener('pointerdown', handler), 0);
            }
        }

        // Keyboard: Enter submits, Escape closes picker
        this._el.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this._difficultyPickerOpen) {
                e.preventDefault();
                this._difficultyPickerOpen = false;
                void this.render(false, { parts: ['targetDisplay'] });
                return;
            }
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void this._submitToChat();
            }
        });
    }

    /** @inheritDoc */
    override _onClose(options: ApplicationRenderOptions): void {
        // Release the live target-tracking hook (#233) so it does not fire (and
        // render) against a closed dialog.
        if (this._targetHookId !== null) {
            // eslint-disable-next-line @typescript-eslint/no-deprecated -- framework boundary: Hooks.off is deprecated in the V14 typings; the runtime API is current
            Hooks.off('targetToken', this._targetHookId);
            this._targetHookId = null;
        }
        super._onClose(options);
    }

    /* -------------------------------------------- */
    /*  Context Helpers                              */
    /* -------------------------------------------- */

    // eslint-disable-next-line no-restricted-syntax -- boundary: context bag returned to Handlebars template; keys are heterogeneous by design
    _getWeaponContext(): Record<string, unknown> {
        const rd = this.rollData;

        // Apply range bracket override if user selected one
        if (this._selectedRangeBracket !== null && rd.weapon?.isRanged === true) {
            const bracket = RANGE_BRACKETS[this._selectedRangeBracket];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- bracket may be undefined due to noUncheckedIndexedAccess
            if (bracket) {
                rd.rangeName = game.i18n.localize(bracket.labelKey);
                rd.rangeBonus = bracket.modifier;
                rd.rangeBracket = this._selectedRangeBracket;
            }
        }

        // Build range bracket list for UI with meter values
        const maxRange = rd.maxRange || 0;
        const rangeBrackets =
            rd.weapon?.isRanged === true
                ? Object.entries(RANGE_BRACKETS).map(([key, b]) => {
                      let rangeText = '';
                      if (maxRange > 0) {
                          if (key === 'pointBlank') rangeText = '≤2m';
                          else if (key === 'short') rangeText = `≤${Math.floor(maxRange * 0.5)}m`;
                          else if (key === 'standard') rangeText = `≤${maxRange * 2}m`;
                          else if (key === 'long') rangeText = `≤${maxRange * 3}m`;
                          else if (key === 'extreme') rangeText = `>${maxRange * 3}m`;
                      }
                      return {
                          key,
                          label: game.i18n.localize(b.labelKey),
                          modifier: b.modifier,
                          modifierLabel: b.modifier >= 0 ? `+${b.modifier}` : `${b.modifier}`,
                          rangeText,
                          // eslint-disable-next-line no-restricted-syntax -- boundary: _selectedRangeBracket is dialog state (string | null), not a DataModel field
                          isSelected: (this._selectedRangeBracket ?? rd.rangeBracket) === key,
                      };
                  })
                : [];

        // Card-based attack modes
        const isRanged = rd.weapon?.isRanged === true;
        const attackModes = rd.weapon
            ? // eslint-disable-next-line no-restricted-syntax -- boundary: WH40KItem#system is the per-type DataModel union (only `weapon` carries attack.rateOfFire); read through the attack-mode surface
              getAvailableAttackModes(rd.weapon as unknown as AttackOptionWeapon, rd.gameSystemId).map((m) => ({
                  ...m,
                  ...this.#attackCardCost(m),
                  isSelected: this._attackModeKey === m.key,
                  modifierLabel: m.modifier >= 0 ? `+${m.modifier}` : `${m.modifier}`,
              }))
            : [];

        // Melee special options
        const meleeSpecialOptions =
            !isRanged && rd.weapon
                ? getMeleeSpecialOptions(rd.gameSystemId).map((m) => ({
                      ...m,
                      ...this.#attackCardCost({ ...m, available: true }),
                      isSelected: this._attackModeKey === m.key,
                      modifierLabel: m.modifier >= 0 ? `+${m.modifier}` : `${m.modifier}`,
                  }))
                : [];

        // Aim options. On the attacker's turn a Half Aim must fit the actions left beside the
        // attack, and a Full Aim must have been taken last turn; a stale selection drops.
        const canAim = rd['canAim'] !== false;
        const aimSituation = this.#aimSituation();
        if (!aimAvailability(this._aimModeKey, aimSituation).open) {
            this._aimModeKey = 'none';
            rd.modifiers['aim'] = 0;
        }
        const aimOptions = AIM_OPTIONS.map((a) => {
            const { open, points, reason } = aimAvailability(a.key, aimSituation);
            const alreadyTaken = aimSituation.carried?.kind === a.key && open && points === 0;
            return {
                key: a.key,
                icon: a.icon,
                label: t(a.labelKey),
                modifier: a.modifier,
                modifierLabel: a.modifier >= 0 ? `+${a.modifier}` : `${a.modifier}`,
                actionCost: a.costKey === null ? null : t(alreadyTaken ? 'WH40K.Combat.Aim.Taken' : a.costKey),
                isSelected: this._aimModeKey === a.key,
                disabled: (!canAim && a.key !== 'none') || !open,
                tooltip: t(reason ?? (alreadyTaken ? 'WH40K.Combat.Aim.TakenHint' : a.tooltipKey)),
            };
        });

        // Combat situational modifiers
        const combatSituationals = rd.weapon
            ? getSituationalModifiers(isRanged).map((s) => ({
                  ...s,
                  isActive: this._activeCombatSituationals.has(s.key),
                  modifierLabel: s.modifier >= 0 ? `+${s.modifier}` : `${s.modifier}`,
                  // Cover doesn't penalise the to-hit roll — it adds Armour at the hit
                  // location. Surface that AP instead of a misleading "+0" (#232).
                  coverAP: s.damageEffect?.coverAP ?? null,
              }))
            : [];

        // Size modifiers from config (values are plain strings like "Average (4)")
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- CONFIG.wh40k may be absent on early initialization
        const sizes = CONFIG.wh40k?.sizes ?? {};
        // eslint-disable-next-line no-restricted-syntax -- boundary: _sizeModifierKey is dialog state (string | null); null means "derive from target actor"
        const currentSizeMod = this._sizeModifierKey ?? this._getDefaultSizeKey(rd);
        const sizeOptions = Object.entries(sizes).map(([key, label]) => {
            const modifier = (parseInt(key, 10) - 4) * 10;
            return {
                key,
                label,
                modifier,
                modifierLabel: modifier >= 0 ? `+${modifier}` : `${modifier}`,
                isSelected: key === currentSizeMod,
            };
        });

        // Selected range summary for collapsed header
        // eslint-disable-next-line no-restricted-syntax -- boundary: _selectedRangeBracket is dialog state (string | null), not a DataModel field
        const currentRangeKey = this._selectedRangeBracket ?? rd.rangeBracket;
        const currentRangeBracket = rangeBrackets.find((b) => b.key === currentRangeKey) ?? rangeBrackets.find((b) => b.key === 'standard') ?? rangeBrackets[0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- currentRangeBracket may be undefined due to noUncheckedIndexedAccess
        const selectedRangeSummary = currentRangeBracket
            ? { label: currentRangeBracket.label, modifier: currentRangeBracket.modifier, modifierLabel: currentRangeBracket.modifierLabel }
            : { label: game.i18n.localize('WH40K.Prompt.Unified.StandardRange'), modifier: 0, modifierLabel: '+0' };

        // Selected situational summary for collapsed header
        const activeSituationals = combatSituationals.filter((s) => s.isActive);
        const sitTotal = activeSituationals.reduce((sum, s) => sum + s.modifier, 0);
        const selectedSituationalSummary = {
            hasActive: activeSituationals.length > 0,
            label: activeSituationals.length > 0 ? activeSituationals.map((s) => s.label).join(', ') : game.i18n.localize('WH40K.Common.None'),
            total: sitTotal,
            totalLabel: sitTotal >= 0 ? `+${sitTotal}` : `${sitTotal}`,
        };

        // Selected size summary for collapsed header
        const currentSizeOption = sizeOptions.find((s) => s.isSelected) ?? sizeOptions.find((s) => s.key === '4');
        const selectedSizeSummary = currentSizeOption
            ? { label: currentSizeOption.label, modifier: currentSizeOption.modifier, modifierLabel: currentSizeOption.modifierLabel }
            : { label: game.i18n.localize('WH40K.Prompt.Unified.SizeAverage'), modifier: 0, modifierLabel: '+0' };

        return {
            weapons: Array.isArray(rd['weapons']) ? rd['weapons'] : [],
            weapon: rd.weapon,
            weaponSelect: rd['weaponSelect'],
            isRanged,
            isMelee: !isRanged,
            // Target picker (#250): pick the defender from the active Combat's roster
            // (dropdown) or, with no combat, the native selectTarget button
            // (game.user.targets). Hoisted to a shared helper (#432) so the same
            // context feeds the shared target-selector partial for skill uses too.
            ...this.#getTargetSelectorContext(),
            // Card data
            attackModes,
            meleeSpecialOptions,
            specialOptionsExpanded: this._specialOptionsExpanded,
            grappleOption: grappleOptionFor(rd),
            aimOptions,
            // A melee attack shows its aim only when there is one to use (#768).
            showAim: isRanged || aimSituation.carried !== null,
            combatSituationals,
            hasCombatSituationals: combatSituationals.length > 0,
            sizeOptions,
            sizeExpanded: this._sizeExpanded,
            rangeExpanded: this._rangeExpanded,
            situationalExpanded: this._situationalExpanded,
            // Collapsed section summaries
            selectedRangeSummary,
            selectedSituationalSummary,
            selectedSizeSummary,
            // Range data
            rangeBrackets,
            // eslint-disable-next-line no-restricted-syntax -- boundary: _selectedRangeBracket is dialog state (string | null), not a DataModel field
            selectedRangeBracket: this._selectedRangeBracket ?? rd.rangeBracket,
            rangeModifiedBy: rd['rangeModifiedBy'],
            isMeltaRange: rd['isMeltaRange'],
            maxRange,
            // Burst hit-spreading (#513). Offered only when the choice is real: the
            // action must be a burst (a single hit has nothing to spread) AND the
            // scene must have supplied eligible neighbours — `spreadTargets` is
            // already filtered to those within RAW's two metres that are no harder
            // to hit. Showing the control otherwise would imply a choice that
            // allocation cannot act on.
            ...UnifiedRollDialog.#spreadContext(rd),
            // Per-attack firing options (Maximal, …): the weapon's qualities whose
            // compendium mechanics mark them `selectable`, each an opt-in toggle.
            selectableQualities: UnifiedRollDialog.#selectableQualityOptions(rd),
            // Existing data we still need
            fireRate: rd['fireRate'],
            usesAmmo: rd['usesAmmo'],
            ammoText: rd['ammoText'],
            isCalledShot: rd['isCalledShot'],
            calledShotLocation: rd['calledShotLocation'],
            locations: hitDropdown(),
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- rd.actions may be absent at runtime on uninitialised roll data despite its type
            actions: rd.actions ?? {},
            currentAction: rd.action,
        };
    }

    /**
     * Determine the default size key based on target actor.
     * @param {WeaponRollData} rd
     * @returns {string} Size key (e.g. "4" for Average)
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: rd is heterogeneous weapon roll data bag passed from Handlebars context
    _getDefaultSizeKey(rd: Record<string, unknown>): string {
        // #393: homebrew self-target skips the target-size defender modifier (a
        // size band against yourself is meaningless) — default to Average (0).
        if (this.#isHomebrewSelfTarget()) return '4';
        const targetActor = rd['targetActor'] as { system?: { size?: string | number | null } } | null | undefined;
        const size = targetActor?.system?.size;
        if (typeof size === 'string') return size;
        if (typeof size === 'number') return String(size);
        return '4'; // Average
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: context bag returned to Handlebars template; keys are heterogeneous by design
    _getPsychicContext(): Record<string, unknown> {
        const rd = this.rollData;
        const basePR = Number(rd['pr']) || 0;
        const psyModeBreakdown = resolvePsyMode({ mode: this._psyMode, basePR, pushLevel: this._pushLevel });
        return {
            psychicPowers: Array.isArray(rd['psychicPowers']) ? rd['psychicPowers'] : [],
            power: rd.power,
            powerSelect: rd['powerSelect'],
            pr: rd['pr'],
            maxPr: rd['maxPr'],
            hasFocus: rd['hasFocus'],
            hasDamage: rd['hasDamage'],
            distance: rd.distance,
            rangeName: rd.rangeName,
            maxRange: rd.maxRange,
            difficulties: rd.difficulties,
            psyMode: this._psyMode,
            pushLevel: this._pushLevel,
            isFettered: this._psyMode === 'fettered',
            isUnfettered: this._psyMode === 'unfettered',
            isPush: this._psyMode === 'push',
            psyModeBreakdown,
        };
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: context bag returned to Handlebars template; keys are heterogeneous by design
    _getForceFieldContext(): Record<string, unknown> {
        const rd = this.rollData;
        return {
            forceField: rd['forceField'],
            protectionRating: rd['protectionRating'],
        };
    }

    /* -------------------------------------------- */
    /*  Helper Methods                               */
    /* -------------------------------------------- */

    _collectSituationalModifiers(): SituationalModifierEntry[] {
        /* eslint-disable no-restricted-syntax -- boundary: rollData is a heterogeneous bag; actor may be on sourceActor or the legacy 'actor' key */
        const actor = this.rollData.sourceActor ?? (this.rollData as Record<string, unknown>)['actor'];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- boundary: actor is unknown; cast + type-guard pattern; optional chain guards real runtime possibility
        if (typeof (actor as { getSituationalModifiers?: unknown })?.getSituationalModifiers !== 'function') return [];
        /* eslint-enable no-restricted-syntax */
        const rd = this.rollData;
        const type = rd.type === 'Skill' ? 'skills' : rd.type === 'Characteristic' ? 'characteristics' : 'combat';
        const key = (rd.rollKey as string | null) ?? null;
        const rowSource = actor as {
            getSituationalModifiers: (type: string, key: string | null) => CollectedSituationalModifier[];
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Document#getFlag returns the stored flag untyped; readRoundUses narrows it
            getFlag?: (scope: string, key: string) => unknown;
        };
        // A once-per-round row already used this combat round stays visible but
        // spent (#101), so the player sees why it cannot be picked again.
        const uses = readRoundUses(rowSource.getFlag?.(SYSTEM_ID, SITUATIONAL_ROUND_USES_FLAG));
        const now = currentCombatRound(game.combat);
        return rowSource.getSituationalModifiers(type, key).map((row) => (isRowSpent(row, uses, now) ? { ...row, spent: true } : row));
    }

    /**
     * Test variants available for this roll (#246): a skill roll's declared
     * variants, surfaced only when homebrew refinements are on. Empty otherwise,
     * which keeps the selector hidden in RAW mode.
     */
    _getSkillVariants(): SkillVariant[] {
        return availableSkillVariants(this._collectSkillVariants(), WH40KSettings.isHomebrew() || WH40KSettings.isAwarenessSenseSplit());
    }

    /**
     * The skill's declared variants, BEFORE the refinement-setting gate. Split out
     * so {@link _getSkillVariants} and {@link _hasSuppressedSkillVariants} share one
     * lookup and cannot disagree about whether variants exist (#490).
     */
    _collectSkillVariants(): SkillVariant[] {
        const rd = this.rollData;
        if (rd.type !== 'Skill') return [];
        const rollKey = (rd.rollKey as string | null | undefined) ?? null;
        if (rollKey === null) return [];
        // eslint-disable-next-line no-restricted-syntax -- boundary: rollData carries a heterogeneous actor handle; per-system skill item schema is read structurally
        const sourceActor = (rd.sourceActor ?? rd['actor']) as
            | {
                  items?: {
                      find?: (
                          cb: (i: { type?: string; name?: string; system?: { identifier?: string; variants?: SkillVariant[] } }) => boolean,
                      ) => { system?: { variants?: SkillVariant[] } } | undefined;
                  };
              }
            | null
            | undefined;
        // Read via items.find (matching the alt-characteristics path above and the
        // Foundry Collection API) rather than for..of, so a non-iterable items
        // handle can't crash render with "object is not iterable".
        const skillItem = sourceActor?.items?.find?.(
            (item) =>
                item.type === 'skill' &&
                (normalizeSkillKey(item.system?.identifier ?? '') === normalizeSkillKey(rollKey) ||
                    normalizeSkillKey(item.name ?? '') === normalizeSkillKey(rollKey)),
        );
        const itemVariants: SkillVariant[] = Array.isArray(skillItem?.system?.variants) ? skillItem.system.variants : [];
        // A character's skills live in `system.skills` (a SchemaField built from
        // SKILL_DEFINITIONS), NOT as embedded Items — only origin/background grants
        // ever place a skill Item on an actor. So an owned Item is the exception,
        // and the compendium index is the real source (#440): reading Items alone
        // meant `variants` was almost always [] and the sense-channel selector
        // never rendered, however the toggle and content were set.
        const variants: SkillVariant[] =
            itemVariants.length > 0
                ? itemVariants
                : getSkillVariantsForKey(rollKey, (rd.sourceActor?.system as { gameSystem?: string } | undefined)?.gameSystem);
        return variants;
    }

    /**
     * True when this skill HAS variants but the refinement settings suppress them
     * (#490).
     *
     * Rendering nothing in that case is indistinguishable from the feature being
     * broken — which is exactly how it was reported. The dialog surfaces a hint
     * instead, so a table can tell "off" from "absent" and knows the toggle exists.
     */
    _hasSuppressedSkillVariants(): boolean {
        if (WH40KSettings.isHomebrew() || WH40KSettings.isAwarenessSenseSplit()) return false;
        return this._collectSkillVariants().length > 0;
    }

    /**
     * Run the post-roll resolution hooks a simple skill/characteristic ActionData
     * needs but which only the weapon/psychic pipeline (`performActionAndSendToChat`)
     * ran previously: the homebrew sense-channel gate (#440), the opposed contest
     * (`checkForOpposed` — Interrogation/Detection/Social, #435/#434/#433), and the
     * `descriptionText` auto-resolve (First Aid heal, DoS readout, disposition
     * shift — #432/#437/#438/#436), then `useResources` (a Malignancy Test spends its
     * owed test, #67). Base `ActionData` no-ops all three for a non-weapon roll, so a
     * plain characteristic/skill roll is unaffected. Order matters: the sense-gate may
     * force a failure that `descriptionText` must then read.
     */
    async _resolveSimpleActionHooks(): Promise<void> {
        this.#applySenseChannelGate();
        this.#applySituationalFailureConsequences();
        await this.actionData.checkForOpposed();
        await this.actionData.descriptionText();
        // Spend what the resolved test costs, as `performActionAndSendToChat` does for
        // weapons and powers. Without it a Malignancy Test never left the owed queue,
        // and a Fate re-roll (refund → re-run) added one back.
        await this.actionData.useResources();
    }

    /**
     * Homebrew Awareness sense-split (#440): when the selected sense channel is
     * gated by a condition the source actor currently carries (blinded → Visual,
     * deafened → Auditory), auto-fail the roll and surface why. The token↔channel
     * relationship is authored on the compendium variant (`blockedBy`), not here.
     */
    #applySenseChannelGate(): void {
        if (this.rollType !== 'simple' || this.rollData.type !== 'Skill') return;
        const variantName = this._selectedSkillVariant;
        if (variantName === null || variantName === '') return;
        const variant = this._getSkillVariants().find((v) => v.name === variantName);
        if (variant === undefined) return;
        const source = this.rollData.sourceActor;
        if (source === null) return;
        const conditions = UnifiedRollDialog.#collectConditionTokens(source);
        if (!variantAutoFails(variant, conditions)) return;
        this.actionData.rollData.success = false;
        this.actionData.rollData.dos = 0;
        this.actionData.addEffect(
            game.i18n.localize('WH40K.SkillUse.SenseBlocked.Label'),
            game.i18n.format('WH40K.SkillUse.SenseBlocked.Text', { channel: variant.name, condition: variant.blockedBy ?? '' }),
        );
    }

    /**
     * A toggled situational row's failure consequence (#101): when the boosted
     * test fails by the row's `minDof` or more, the card says which table to roll
     * and with what dice. Push the Limit (a DH2 supplement) authors this
     * on its Operate row (Motive Systems) and its Survival row (Impact – Leg). The
     * threshold, table and dice are all row data; nothing here names a talent.
     */
    #applySituationalFailureConsequences(): void {
        if (this.rollType !== 'simple') return;
        const rd = this.actionData.rollData;
        for (const row of this._activeSituationalRows()) {
            const consequence = row.failureConsequence;
            if (consequence === undefined || !failureConsequenceFires(consequence, { success: rd.success, dof: rd.dof })) continue;
            const table = uuidNameCache.getName(consequence.tableUuid);
            const effect =
                consequence.formula === ''
                    ? game.i18n.format('WH40K.Roll.SituationalFailure.EffectTable', { source: row.source, degrees: String(rd.dof), table })
                    : game.i18n.format('WH40K.Roll.SituationalFailure.Effect', {
                          source: row.source,
                          degrees: String(rd.dof),
                          formula: consequence.formula,
                          table,
                      });
            this.actionData.addEffect(row.source, effect);
        }
    }

    /**
     * Stamp every toggled once-per-round row as used this combat round (#101), so
     * the next roll this round shows it spent. Out of combat nothing is written.
     */
    async #stampRoundLimitedRows(): Promise<void> {
        const actor = this.rollData.sourceActor;
        if (actor === null) return;
        const next = stampRoundUses(
            readRoundUses(actor.getFlag(SYSTEM_ID, SITUATIONAL_ROUND_USES_FLAG)),
            this._activeSituationalRows(),
            currentCombatRound(game.combat),
        );
        if (next !== null) await actor.setFlag(SYSTEM_ID, SITUATIONAL_ROUND_USES_FLAG, next);
    }

    /**
     * The situational rows that count toward this roll: toggled on, not spent
     * this round, and gated by the selected test variant (#246). A variant-tagged
     * row only counts when its variant is the one being rolled.
     */
    _activeSituationalRows(): SituationalModifierEntry[] {
        // eslint-disable-next-line no-restricted-syntax -- boundary: _cachedSituationalModifiers is dialog state (null = not yet collected), not a DataModel field
        const active = (this._cachedSituationalModifiers ?? []).filter((mod) => mod.spent !== true && this._situationalModifiers[`${mod.key}_${mod.source}`]);
        return filterModifiersByVariant(active, this._selectedSkillVariant);
    }

    _calculateSituationalModifiers(): number {
        let total = 0;
        for (const mod of this._activeSituationalComponents()) {
            total += mod.value;
        }
        return total;
    }

    /**
     * The active situational modifiers as provenance-bearing components (#…): the
     * same active + variant-gated set {@link _calculateSituationalModifiers} sums,
     * mapped to `{ key, label, value, source }` so the chat card can expand the
     * lumped `situational` bucket into its individual sourced parts instead of one
     * `SITUATIONAL +N` row. Their values sum to `_calculateSituationalModifiers()`.
     */
    _activeSituationalComponents(): RollModifierComponent[] {
        return this._activeSituationalRows().map((mod) => ({
            key: `${mod.key}_${mod.source}`,
            // The owning item's name IS the provenance label (#480). This used to
            // read `mod.label`, a field `getSituationalModifiers` never returns, so
            // every situational row reached the chat card with `label: undefined`
            // and rendered unlabelled.
            label: mod.source,
            value: mod.value,
            source: mod.source,
        }));
    }

    /**
     * Fatigue test modifier for the active roll (#114). The per-system model
     * (halving / flat / condition, plus the world "fatigue mode" override) is
     * resolved once in the creature DataModel, which stores the flat/condition
     * penalty as the derived `system.fatigue.testModifier`; this reads it. It is 0
     * for the halving model (that effect lives in the effective characteristic
     * values), and 0 when the actor is unfatigued or has no fatigue track (NPCs).
     * @returns {number}
     */
    _calculateFatigueModifier(): number {
        // eslint-disable-next-line no-restricted-syntax -- boundary: rollData carries a heterogeneous actor handle (sourceActor or legacy 'actor'); the derived fatigue.testModifier is read structurally
        const actor = (this.rollData.sourceActor ?? this.rollData['actor']) as { system?: { fatigue?: { testModifier?: number } } } | null | undefined;
        return Number(actor?.system?.fatigue?.testModifier ?? 0);
    }

    /**
     * The melee engagement around this attack (#804): the attacker's and the chosen
     * target's tokens among the scene's, the grid size and the line's rules. Null
     * when the line doesn't track engagement or the attacker isn't on the scene.
     * The target is the token the dialog chose (#764), not the actor's first token,
     * so copies of one creature are told apart.
     */
    #engagementState(): EngagementState | null {
        const rules = meleeEngagementRulesFor(this.rollData.gameSystemId);
        const grid = sceneGridSize();
        if (rules === null || !rules.tracked || grid <= 0) return null;
        const { sourceToken, targetToken } = this.#activeTokenPair();
        const tokens = sceneEngagementTokens();
        const attacker = tokens.find((token) => token.id === sourceToken?.id);
        if (attacker === undefined) return null;
        const chosenId: string | null = this._targetTokenId;
        const targetId = chosenId ?? targetToken?.id ?? null;
        const target = tokens.find((token) => token.id === targetId) ?? null;
        return { attacker, target, tokens, grid, rules };
    }

    /**
     * Ganging Up for the active melee attack (#804, RAW): the two sides of the melee
     * and the bonus their ratio gives, plus the attacker's outnumbering talents.
     * Null for a ranged attack, or with no engagement to read.
     */
    _gangUpReading(): GangUpReading | null {
        if (this.rollData.weapon?.isRanged === true) return null;
        const state = this.#engagementState();
        if (state?.target == null) return null;
        return gangUp(state.attacker, state.target, state.tokens, state.grid, state.rules);
    }

    /** Ganging Up's total to-hit bonus (the tiers plus talents), 0 when it doesn't apply. */
    _calculateGangUpModifier(): number {
        const reading = this._gangUpReading();
        return reading === null ? 0 : reading.bonus + reading.talentBonus;
    }

    /** Whether the attacker took a Reaction since its last turn (spending a carried Full Aim). */
    #attackerReacted(): boolean {
        const actorId = (this.rollData.sourceActor as { id?: string | null } | null | undefined)?.id ?? null;
        if (actorId === null) return false;
        return reactedSinceLastTurn(actorId, this.#activeTokenPair().sourceToken?.id ?? null);
    }

    /** The chosen target's stance this turn (a Defensive Stance), or none. */
    #targetStance(): CombatStance {
        const actorId = (this.rollData.targetActor as { id?: string | null } | null | undefined)?.id ?? null;
        if (actorId === null) return NO_STANCE;
        const candidates = [this._targetTokenId, this.#activeTokenPair().targetToken?.id ?? null];
        const tokenId = candidates.find((id): id is string => id !== null) ?? null;
        return stanceForActor(actorId, tokenId);
    }

    /** The attacker's actor and token ids, for its combatant; null when the roll has no actor. */
    #attackerIds(): { actorId: string; tokenId: string | null } | null {
        const actorId = (this.rollData.sourceActor as { id?: string | null } | null | undefined)?.id ?? null;
        return actorId === null ? null : { actorId, tokenId: this.#activeTokenPair().sourceToken?.id ?? null };
    }

    /** Action points the attacker has left, or null when it is not its turn in a started combat (#768). */
    #pointsLeft(): number | null {
        const ids = this.#attackerIds();
        return ids === null ? null : turnBudgetForActor(ids.actorId, ids.tokenId)?.halfRemaining ?? null;
    }

    /** The free attack (Move and Shoot, the other weapon's follow-up) an attack with `actionName` would be, or null. */
    #freeAttack(actionName: string): FreeAttack | null {
        const ids = this.#attackerIds();
        const { weapon, sourceActor } = this.rollData;
        if (ids === null || weapon?.id == null || sourceActor === null || this.#pointsLeft() === null) return null;
        const { effectiveWeaponClass: weaponClass = '' } = weapon.system as { effectiveWeaponClass?: string };
        return freeAttackFor({
            items: sourceActor.items as Iterable<DynamicModifierItemLike>,
            talents: ownedTalents(sourceActor),
            weapon: {
                id: weapon.id,
                weaponClass,
                isMelee: !weapon.isRanged,
            },
            action: actionName,
            moved: ids.tokenId !== null && movedThisTurn(ids.tokenId),
            attacks: turnAttacksForActor(ids.actorId, ids.tokenId),
        });
    }

    /** What an attack card costs now: free when a rule makes it so, and shut when a player's actions can't pay for it. */
    #attackCardCost(card: { actionName: string; actionCost: string | null; tooltip: string; available: boolean }): {
        actionCost: string | null;
        tooltip: string;
        available: boolean;
    } {
        const free = this.#freeAttack(card.actionName);
        if (free !== null) {
            const tooltip = free.name === null ? t('WH40K.Combat.FreeAttack.OffHand') : t('WH40K.Combat.FreeAttack.Granted', { name: free.name });
            return { actionCost: t('WH40K.Combat.FreeAttack.Cost'), tooltip, available: card.available };
        }
        const affordable = canAfford(attackPoints(actionCostOfLabel(card.actionCost)), this.#pointsLeft());
        return {
            actionCost: card.actionCost,
            tooltip: affordable ? card.tooltip : t('WH40K.Combat.NotEnoughActions'),
            available: card.available && (affordable || game.user.isGM),
        };
    }

    /** The chosen attack's card: its action name and printed cost. */
    #chosenAttack(): { actionName: string; actionCost: string | null } {
        const rd = this.rollData;
        // eslint-disable-next-line no-restricted-syntax -- boundary: WH40KItem#system is the per-type DataModel union; read through the attack-mode surface, as the cards are
        const modes = rd.weapon ? getAvailableAttackModes(rd.weapon as unknown as AttackOptionWeapon, rd.gameSystemId) : [];
        const cards = [...modes, ...getMeleeSpecialOptions(rd.gameSystemId)];
        // By the action rolled; a Throw is listed under the Standard Attack card.
        const chosen = cards.find((mode) => mode.actionName === rd.action) ?? cards.find((mode) => mode.key === this._attackModeKey);
        return chosen ?? { actionName: rd.action, actionCost: null };
    }

    /** What the aim options depend on: the Aim carried, the actions left and the chosen attack's cost. */
    #aimSituation(): AimSituation {
        const ids = this.#attackerIds();
        const { actionName, actionCost } = this.#chosenAttack();
        return {
            carried: ids === null ? null : carriedAimForActor(ids.actorId, ids.tokenId),
            pointsLeft: this.#pointsLeft(),
            attackPoints: this.#freeAttack(actionName) === null ? attackPoints(actionCostOfLabel(actionCost)) : 0,
            reacted: this.#attackerReacted(),
            isGM: game.user.isGM,
        };
    }

    /** What rolling the chosen attack spends and records, and whether the actions left pay for it. */
    #attackPlan(): { plan: AttackPlan; affordable: boolean } {
        const { weapon } = this.rollData;
        const { actionName, actionCost } = this.#chosenAttack();
        const free = this.#freeAttack(actionName);
        const aim: AimAvailability = aimAvailability(this._aimModeKey, this.#aimSituation());
        const spend = attackSpend(actionCostOfLabel(actionCost), aim.points, free !== null);
        const points = spend.reduce((sum, kind) => sum + (kind === 'full' ? 2 : 1), 0);
        return {
            plan: { spend, freeKey: free?.key ?? null, weaponId: weapon?.id ?? '', action: actionName, isMelee: weapon?.isRanged !== true },
            affordable: canAfford(points, this.#pointsLeft()),
        };
    }

    /** Spend the attack's actions as it is rolled (#768). A GM may attack past the budget, and is told so. */
    async #spendAttack({ plan, affordable }: { plan: AttackPlan; affordable: boolean }): Promise<void> {
        const ids = this.#attackerIds();
        if (ids === null) return;
        if (!affordable) ui.notifications.info(t('WH40K.Combat.AttackOverBudget', { actor: this.rollData.sourceActor?.name ?? '' }));
        const spent = await recordAttackForActor(ids.actorId, ids.tokenId, plan);
        if (this.rollData instanceof WeaponRollData) this.rollData.attackSpent = spent;
    }

    /** Whether the chosen target's combatant Ran since its last turn (#805). */
    #targetRan(): boolean {
        const tokenId = this._targetTokenId;
        return tokenId !== null && ranSinceLastTurn(tokenId);
    }

    /** Whether the attacker and the chosen target are engaged in melee with each other (#804). */
    #engagedWithTarget(): boolean {
        const state = this.#engagementState();
        return state?.target != null && engaged(state.attacker, state.target, state.grid);
    }

    /**
     * Why an engaged attacker may not make this ranged attack (#804, RAW, operator:
     * strict): only a Pistol-class weapon fires while engaged; in Deathwatch nothing
     * ranged does. Null when the attack may go ahead.
     */
    _rangedRefusal(): 'pistol-only' | 'melee-only' | null {
        const weapon = this.rollData.weapon;
        if (weapon?.isRanged !== true) return null;
        const state = this.#engagementState();
        if (state === null) return null;
        const attackerEngaged = engagedFoes(state.attacker, state.tokens, state.grid).length > 0;
        const weaponClass = (weapon.system as { class?: string }).class;
        return rangedAttackWhileEngaged(attackerEngaged, typeof weaponClass === 'string' ? weaponClass : '', state.rules);
    }

    /**
     * Try-Again advisory (#62) — only for Skill rolls with a known rollKey. Reads
     * the actor's `try-again` flag (a per-skill attempt counter populated by
     * chat-card emission). Null when the skill has not been attempted, or when
     * the retry is neither blocked by convention nor penalised.
     */
    _tryAgainAdvice(): RetryAdvice | null {
        const rd = this.rollData;
        if (rd.type !== 'Skill') return null;
        const skillKey = (rd.rollKey as string | null | undefined) ?? null;
        // eslint-disable-next-line no-restricted-syntax -- boundary: rollData carries a heterogeneous actor handle (sourceActor or legacy 'actor'); getFlag is Foundry Document API
        const actorRef = (rd.sourceActor ?? rd['actor']) as { getFlag?: (scope: string, key: string) => unknown } | null | undefined;
        if (skillKey === null || typeof actorRef?.getFlag !== 'function') return null;
        const flagBag = actorRef.getFlag('wh40k-rpg', 'try-again');
        // eslint-disable-next-line no-restricted-syntax -- boundary: getFlag returns unknown; the per-skill counter bag is Record<string, number> by construction
        const attempts = flagBag != null && typeof flagBag === 'object' ? Number((flagBag as Record<string, unknown>)[skillKey] ?? 0) : 0;
        if (attempts <= 0) return null;
        const advice = getTryAgainAdvice(skillKey, attempts);
        return advice.blocksByConvention || advice.cumulativePenalty !== 0 ? advice : null;
    }

    /** Whether this is an Athletics skill test, the only test a climbing surface modifies (#146). */
    _isAthletics(): boolean {
        const rd = this.rollData;
        const rollKey = (rd.rollKey as string | null | undefined) ?? null;
        return this.rollType === 'simple' && rd.type === 'Skill' && rollKey === 'athletics';
    }

    /** Climbing surface modifier (#146 — errata), applied on Athletics rolls only. */
    _climbModifier(): number {
        return this._isAthletics() ? getClimbingModifier({ surfaceType: this._climbSurface }) : 0;
    }

    /**
     * Every modifier the dialog owns, with the sourced parts of its lumped buckets
     * (#489) — derived ONCE, so the target the dialog shows and the record
     * {@link _applyModifiersToRollData} commits cannot drift. Keys follow the roll's
     * own modifier keys, so a component labels identically on the card.
     *
     * Fatigue (#415), Ganging Up (#417), the Try-Again penalty (#62) and the
     * climbing surface (#146) used to move the dialog's number without ever being
     * committed, so the card's target differed from the one the player accepted.
     */
    _dialogModifierContributions(): { modifiers: Record<string, number>; expandedBuckets: Record<string, RollModifierComponent[]> } {
        const isWeapon = this.rollType === 'weapon';
        const difficulty = this._currentDifficulty;
        const assistants = this._selectedAssistants();
        const modifiers: Record<string, number> = {
            'difficulty': difficulty.modifier,
            'situational': this._calculateSituationalModifiers(),
            'modifier': this._customModifier,
            'assistance': getAssistanceBonus(assistants.length),
            'fatigue': this._calculateFatigueModifier(),
            'try-again': this._tryAgainAdvice()?.cumulativePenalty ?? 0,
            'climb-surface': this._climbModifier(),
        };
        const expandedBuckets: Record<string, RollModifierComponent[]> = {
            // The difficulty band's own label is its provenance; situational entries
            // carry their originating item; each assistant is named.
            situational: this._activeSituationalComponents(),
            difficulty:
                difficulty.modifier === 0
                    ? []
                    : [
                          {
                              key: 'difficulty',
                              label: game.i18n.localize('WH40K.Roll.ModifierSource.Difficulty'),
                              value: difficulty.modifier,
                              source: difficulty.label,
                          },
                      ],
            assistance: assistants.map((assistant) => ({
                key: `assistance_${assistant.id}`,
                label: assistant.name,
                value: ASSIST_BONUS_PER_ALLY,
                source: assistant.name,
            })),
        };
        if (this.rollType === 'psychic') {
            modifiers['psy-mode'] = resolvePsyMode({ mode: this._psyMode, basePR: Number(this.rollData['pr']) || 0, pushLevel: this._pushLevel }).focusModifier;
        }
        if (isWeapon) {
            const isRanged = this.rollData.weapon?.isRanged === true;
            const combatSitSource = game.i18n.localize('WH40K.Roll.ModifierSource.CombatSituational');
            const combatSitComponents: RollModifierComponent[] = getSituationalModifiers(isRanged)
                .filter((s) => this._activeCombatSituationals.has(s.key))
                .map((s) => ({ key: s.key, label: s.label, value: s.modifier, source: combatSitSource }));
            modifiers['combat-situational'] = combatSitComponents.reduce((total, c) => total + c.value, 0);
            expandedBuckets['combat-situational'] = combatSitComponents;
            // Ganging Up (#804): the ratio's bonus and the outnumbering talents as their own rows.
            const gang = this._gangUpReading();
            const gangSource = game.i18n.localize('WH40K.Roll.ModifierSource.GangUp');
            const gangComponents: RollModifierComponent[] = [];
            if (gang !== null && gang.bonus > 0) {
                gangComponents.push({
                    key: 'gang-up',
                    label: game.i18n.format('WH40K.Roll.GangUp.Ratio', { attackers: String(gang.attackers), defenders: String(gang.defenders) }),
                    value: gang.bonus,
                    source: gangSource,
                });
            }
            if (gang !== null && gang.talentBonus > 0) {
                gangComponents.push({
                    key: 'gang-up-talents',
                    label: game.i18n.localize('WH40K.Roll.GangUp.Talents'),
                    value: gang.talentBonus,
                    source: gangSource,
                });
            }
            modifiers['gang-up'] = this._calculateGangUpModifier();
            expandedBuckets['gang-up'] = gangComponents;
        }
        return { modifiers, expandedBuckets };
    }

    /**
     * The target number and its component rows as the card will commit them
     * (#489): the roll's assembled record (`assembleFinalModifiers`, which folds in
     * collector buckets, attack specials, passive to-hit and range) over the
     * roll's modifiers with the dialog's pending ones merged in, summed through
     * the shared ±60-capped aggregator and itemised by the shared builder.
     * @param baseTarget  The base the dialog shows (an alternate characteristic or
     *                    an untrained halving may override the roll's own).
     */
    _targetBreakdown(baseTarget: number): {
        finalTarget: number;
        components: RollModifierComponent[];
        capFired: boolean;
        rawModifierTotal: number;
        modifierTotal: number;
    } {
        const rd = this.rollData;
        const pending = this._dialogModifierContributions();
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- rollData.modifiers always present per type; runtime data may be uninitialised; ?? {} is defensive
        const record = rd.assembleFinalModifiers({ ...(rd.modifiers ?? {}), ...pending.modifiers });
        const components = buildModifierComponents(record, { ...rd.expandedBuckets, ...pending.expandedBuckets });
        const { total, raw, capFired } = aggregateModifierTotal(record);
        return { finalTarget: Math.max(0, baseTarget + total), components, capFired, rawModifierTotal: raw, modifierTotal: total };
    }

    _stepDifficulty(direction: number): void {
        const newIndex = this._selectedDifficultyIndex + direction;
        const ctor = this.constructor as typeof UnifiedRollDialog;
        if (newIndex < 0 || newIndex >= ctor.DIFFICULTIES.length) return;
        this._selectedDifficultyIndex = newIndex;
        this._difficultyPickerOpen = false;
        void this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    /**
     * Animate the target number counting from old to new value.
     */
    _animateTargetNumber(el: HTMLElement, from: number, to: number): void {
        const duration = 400;
        const start = performance.now();
        const diff = to - from;
        const step = (now: number): void => {
            const elapsed = now - start;
            const progress = Math.min(elapsed / duration, 1);
            const eased = 1 - (1 - progress) ** 3; // ease-out cubic
            const current = Math.round(from + diff * eased);
            el.textContent = String(current);
            if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        // Flash color
        el.classList.remove('urd-target-increase', 'urd-target-decrease');
        void el.offsetWidth; // force reflow
        el.classList.add(to > from ? 'urd-target-increase' : 'urd-target-decrease');
    }

    /**
     * Play a subtle tick sound when target changes.
     */
    _playTickSound(): void {
        const src = 'sounds/dice.wav';
        void foundry.audio.AudioHelper.play({ src, volume: 0.15, loop: false }, false);
    }

    /* -------------------------------------------- */
    /*  Form Handler                                 */
    /* -------------------------------------------- */

    static async #onFormSubmit(this: UnifiedRollDialog, _event: SubmitEvent, form: HTMLFormElement, formData: FormDataExtended): Promise<void> {
        // eslint-disable-next-line no-restricted-syntax -- boundary: FormDataExtended.object is typed loosely by Foundry; cast is the documented pattern
        const formObject = (formData as unknown as { object: Record<string, unknown> }).object;
        // The item pickers (#535) and the opposed-test controls (#787) must be taken
        // before the form merges into the roll data.
        const changedItemSlot = this.#takeSkillUseItemPicks(formObject);
        this.#takeOpposedTestFields(formObject);
        if (changedItemSlot !== null) this._itemPickerFocus = changedItemSlot;
        const data = foundry.utils.expandObject(formObject);
        // Sync the <select> dialog-state pickers. ApplicationV2 binds [data-action]
        // to click only, so the climbSurface / characteristicOverride selects'
        // change events arrive HERE via submitOnChange — not via the (dead)
        // #onSetClimbSurface / #onSetCharacteristicOverride action handlers.
        const climbSurface = formObject['climbSurface'];
        if (typeof climbSurface === 'string') {
            this._climbSurface = climbSurface === 'sheer' || climbSurface === 'easy' ? climbSurface : 'standard';
        }
        if ('characteristicOverride' in formObject) {
            const override = formObject['characteristicOverride'];
            this._charOverride = typeof override === 'string' && override !== '' ? override : null;
        }
        // Target combatant dropdown (#250) — bind the chosen defender + recompute range.
        // Every submit carries the dropdown's value, so it retargets only when the
        // dropdown itself moved off the row it was rendered with (carried on the
        // element, so a submit racing a re-render compares like with like): otherwise
        // any other control would reset a canvas or Select Target choice (#764).
        if ('targetCombatantId' in formObject) {
            const combatantId = formObject['targetCombatantId'];
            const picked = typeof combatantId === 'string' ? combatantId : '';
            const rendered = form.querySelector<HTMLSelectElement>('select[name="targetCombatantId"]')?.dataset['renderedCombatant'] ?? '';
            if (picked !== rendered) this.#applyTargetCombatant(picked);
        }
        // Update roll data fields from form
        const rd = this.rollData;
        foundry.utils.mergeObject(rd, data, { recursive: true });
        if (typeof rd['update'] === 'function') {
            await (rd['update'] as () => Promise<void>)();
        }
        // Re-render dependent parts (e.g., Called Shot location dropdown, range info).
        // The skill path also needs `modifiers`: it hosts the use picker and the target
        // selector, and a target change can move a target-scaled RAW difficulty (#432).
        // A new item pick also renames the roll in the header (#535).
        const parts = ['contextPanel', 'targetDisplay', 'diceInput'];
        if (this.#skillUseHost() !== null || this.#offersOpposedTest()) parts.push('modifiers');
        if (changedItemSlot !== null) parts.push('header');
        await this.render(false, { parts });
    }

    /* -------------------------------------------- */
    /*  Action Handlers                              */
    /* -------------------------------------------- */

    static async #onToggleDifficultyPicker(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._difficultyPickerOpen = !this._difficultyPickerOpen;
        await this.render(false, { parts: ['targetDisplay'] });
    }

    static async #onSelectDifficulty(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const index = parseInt(target.dataset['difficultyIndex'] ?? '', 10);
        const ctor = this.constructor as typeof UnifiedRollDialog;
        if (Number.isInteger(index) && index >= 0 && index < ctor.DIFFICULTIES.length) {
            this._selectedDifficultyIndex = index;
            this._difficultyPickerOpen = false;
            await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
        }
    }

    static async #onToggleSituational(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['toggleKey'];
        if (key === undefined) return;
        // A spent once-per-round row (#101) cannot be switched back on this round.
        if (this._applicableModifiers.some((mod) => mod.spent === true && `${mod.key}_${mod.source}` === key)) return;
        this._situationalModifiers[key] = !this._situationalModifiers[key];
        await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    /**
     * Toggle whether a burst's extra hits may spread onto nearby enemies (#513).
     *
     * RAW (DH2) makes this the attacker's choice — hits after the first
     * may stay on the target or move to an eligible enemy within 2 m — so it is a
     * per-roll decision rather than a setting. `rollData.spreadTargets` is already
     * filtered to the eligible ones; this only picks which allocation strategy
     * `allocateHits` runs.
     */
    /**
     * Weapon-panel context for the burst hit-spread control (#513).
     *
     * Extracted rather than inlined so `_getWeaponContext` stays under the
     * complexity ceiling, which this pushed it over.
     * @param {SpreadContextSource} rd  The dialog's roll-data view, narrowed to the slots this reads.
     * @returns {object}  Whether the control applies, its state, and what it would spread onto.
     */
    static #spreadContext(rd: SpreadContextSource): { canSpreadHits: boolean; spreadHits: boolean; spreadTargetCount: number; spreadTargetNames: string } {
        const targets = rd.spreadTargets ?? [];
        return {
            canSpreadHits: isBurstAction(rd.action ?? '') && targets.length > 0,
            spreadHits: rd.hitAllocation === 'spread',
            spreadTargetCount: targets.length,
            spreadTargetNames: targets.map((target) => target.name).join(', '),
        };
    }

    static async #onToggleHitSpread(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        const rd = this.rollData;
        rd['hitAllocation'] = rd['hitAllocation'] === 'spread' ? 'original' : 'spread';
        await this.render(false, { parts: ['weaponPanel'] });
    }

    /**
     * Weapon-panel toggles for the weapon's selectable qualities — firing options
     * such as Maximal that RAW leaves to the attacker shot by shot. Which qualities
     * are selectable is read from their compendium mechanics; each label is the
     * quality's own localized name.
     * @param {SelectableQualitySource} rd  The dialog's roll-data view, narrowed to the slots this reads.
     * @returns {SelectableQualityOption[]}  One toggle per selectable quality the weapon carries.
     */
    static #selectableQualityOptions(rd: SelectableQualitySource): SelectableQualityOption[] {
        const selected = rd.selectedQualities ?? [];
        return selectableQualityIds(rd.weapon?.system.effectiveSpecial, rd.gameSystemId).map((id) => ({
            id,
            label: CONFIG.wh40k.getQualityLabel(id),
            isSelected: selected.includes(id),
        }));
    }

    /**
     * Opt into (or out of) one selectable quality for this attack only. The roll is
     * re-prepared so the choice reaches the attack specials and everything derived
     * from them — range, ammunition per shot, the displayed target.
     */
    static async #onToggleSelectableQuality(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const qualityId = target.dataset['qualityId'];
        if (qualityId === undefined || qualityId === '') return;
        const rd = this.rollData;
        const current = Array.isArray(rd['selectedQualities']) ? rd['selectedQualities'].filter((id): id is string => typeof id === 'string') : [];
        rd['selectedQualities'] = toggleQualityChoice(current, qualityId);
        if (typeof rd['update'] === 'function') {
            await (rd['update'] as () => Promise<void>)();
        }
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onCustomModUp(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._customModifier += 5;
        await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onCustomModDown(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._customModifier -= 5;
        await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onToggleCustomModifier(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._showCustomModifier = !this._showCustomModifier;
        if (!this._showCustomModifier) this._customModifier = 0;
        await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onSubmitToChat(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        await this._submitToChat();
    }

    static async #onSystemRoll(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        await this._systemRoll();
    }

    static async #onClearManualRoll(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._manualRollTens = null;
        this._manualRollUnits = null;
        this._singleRollValue = null;
        this._rollResult = null;
        await this.render(false, { parts: ['diceInput', 'footer'] });
    }

    static async #onToggleDiceMode(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._diceInputMode = this._diceInputMode === 'two-dice' ? 'single' : 'two-dice';
        this._manualRollTens = null;
        this._manualRollUnits = null;
        this._singleRollValue = null;
        this._rollResult = null;
        await this.render(false, { parts: ['diceInput', 'footer'] });
    }

    static async #onToggleContextSection(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._contextExpanded = !this._contextExpanded;
        await this.render(false, { parts: ['contextPanel'] });
    }

    static async #onSelectWeapon(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const weaponId = target.dataset['weaponId'] ?? (target as HTMLInputElement).name;
        const rd = this.rollData;
        if (typeof rd['selectWeapon'] === 'function') {
            (rd['selectWeapon'] as (id: string) => void)(weaponId);
            if (typeof rd['update'] === 'function') await (rd['update'] as () => Promise<void>)();
            await this.render();
        }
    }

    static async #onSelectPower(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const powerId = target.dataset['powerId'] ?? (target as HTMLInputElement).name;
        const rd = this.rollData;
        if (typeof rd['selectPower'] === 'function') {
            (rd['selectPower'] as (id: string) => void)(powerId);
            if (typeof rd['update'] === 'function') await (rd['update'] as () => Promise<void>)();
            await this.render();
        }
    }

    static async #onCancel(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        await this.close();
    }

    /* ---- Psychic Push / Fettered / Unfettered selector handlers (#69) ---- */

    static async #onSetPsyMode(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const mode = target.dataset['psyMode'];
        if (mode !== 'fettered' && mode !== 'unfettered' && mode !== 'push') return;
        this._psyMode = mode;
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onIncrementPushLevel(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        if (this._pushLevel >= 3) return;
        this._pushLevel += 1;
        if (this._psyMode !== 'push') this._psyMode = 'push';
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    static async #onDecrementPushLevel(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        if (this._pushLevel <= 1) return;
        this._pushLevel -= 1;
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    /* ---- Assistance chips (#60) ----                                                    */
    /* +10 per selected ally up to DEFAULT_ASSISTANT_CAP ("Assistance").                    */

    /**
     * Allies on the active scene eligible to assist this test: friendly, not the
     * roller, and trained in the skill being rolled. Empty for characteristic
     * tests and force-field activations (no skill to be trained in).
     */
    _assistCandidates(): AssistCandidate[] {
        const rd = this.rollData;
        if (rd.type !== 'Skill') return [];
        const selfActor = rd.sourceActor;
        // eslint-disable-next-line no-restricted-syntax -- boundary: `canvas` is a Foundry runtime global; its token layer is not on the fvtt-types surface at this seam
        const placeables = (globalThis as unknown as { canvas?: { tokens?: { placeables?: AssistTokenLike[] } } }).canvas?.tokens?.placeables ?? [];
        const candidates: AssistCandidate[] = [];
        for (const token of placeables) {
            const id = token.id;
            const actor = token.actor;
            if (typeof id !== 'string' || id === '' || actor == null) continue;
            candidates.push({
                id,
                name: actor.name ?? '',
                disposition: token.document?.disposition ?? 0,
                isSelf: actor === selfActor,
                actor: actor.system,
            });
        }
        return eligibleAssistants(candidates, rd.rollKey);
    }

    /** The eligible candidates currently toggled on, with stale ids dropped. */
    _selectedAssistants(): AssistCandidate[] {
        return retainEligibleSelection(this._selectedAssistantIds, this._assistCandidates());
    }

    /**
     * Passive / always-on modifiers contributing to this test, for read-only
     * display (#484). Sourced from `system.modifierSources`, which
     * `creature.ts _applyItemModifiers` populates from talents, traits,
     * conditions and equipped gear with `{ name, type, value }` provenance.
     *
     * These are NOT toggleable and NOT re-summed: unlike the opt-in situational
     * pills and assist chips, they are already folded into the characteristic /
     * skill value the dialog uses as its base target. Surfacing them answers
     * "why is my target this number" without double-counting.
     */
    _passiveModifierRows(): PassiveModifierRow[] {
        return this.rollData.passiveBaseRows();
    }

    static async #onToggleAssistant(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const id = target.dataset['assistantId'];
        if (id === undefined || id === '') return;
        if (this._selectedAssistantIds.has(id)) {
            this._selectedAssistantIds.delete(id);
        } else {
            // Enforce the RAW cap at selection time so the visible chip state always
            // matches the bonus actually applied.
            if (this._selectedAssistants().length >= DEFAULT_ASSISTANT_CAP) return;
            this._selectedAssistantIds.add(id);
        }
        await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
    }

    /* ---- Alternate characteristic override for skill rolls (#61) ---- */

    static async #onSetCharacteristicOverride(this: UnifiedRollDialog, event: Event, _target: HTMLElement): Promise<void> {
        const select = event.target as HTMLSelectElement | null;
        const value = select?.value ?? '';
        // Empty string sentinel means "no override" — fall back to the skill's listed characteristic.
        this._charOverride = value === '' ? null : value;
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    /* ---- Climbing surface picker for Athletics rolls (#146) ----              */
    /* Errata — sheer surfaces add Hard (-20) to the Athletics test.             */

    static async #onSetClimbSurface(this: UnifiedRollDialog, event: Event, _target: HTMLElement): Promise<void> {
        const select = event.target as HTMLSelectElement | null;
        const value = select?.value ?? 'standard';
        const next: ClimbingSurface = value === 'sheer' || value === 'easy' ? value : 'standard';
        if (next === this._climbSurface) return;
        this._climbSurface = next;
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    /* ---- Extended Test toggle (#59) ----                                                 */
    /* When enabled, the rolled DoS feeds into an ExtendedTestData ladder on the chat card. */

    static async #onToggleExtended(this: UnifiedRollDialog): Promise<void> {
        // The control is a toggle button (#699): each press flips the state.
        this._extended = !this._extended;
        await this.render(false, { parts: ['modifiers'] });
    }

    static async #onSetExtendedThreshold(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const input = target instanceof HTMLInputElement ? target : target.querySelector<HTMLInputElement>('input[type="number"]');
        const raw = input?.valueAsNumber;
        const next = Number.isFinite(raw) ? Math.max(1, Math.trunc(raw as number)) : this._extendedThreshold;
        if (next === this._extendedThreshold) return;
        this._extendedThreshold = next;
        await this.render(false, { parts: ['modifiers'] });
    }

    /* ---- Card-based Weapon Panel Handlers ---- */

    static async #onSelectAttackMode(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['modeKey'];
        if (key === undefined) return;
        this._attackModeKey = key;

        // Map card key to combat action name and set on rollData
        const rd = this.rollData;
        const isRanged = rd.weapon?.isRanged === true;
        const actionName = getActionNameForMode(key, isRanged);
        if (actionName !== null) {
            rd.action = actionName;
        }

        // If selecting a special option, auto-expand that section
        if (isMeleeSpecialOption(key)) {
            this._specialOptionsExpanded = true;
        }

        // If aim is disabled by this mode (e.g., All Out Attack), reset aim
        if (typeof rd['update'] === 'function') await (rd['update'] as () => Promise<void>)();
        if (rd['canAim'] === false && this._aimModeKey !== 'none') {
            this._aimModeKey = 'none';
            rd.modifiers['aim'] = 0;
        }

        // The header's subtitle names the action, so it re-renders with the pick.
        await this.render(false, { parts: ['header', 'contextPanel', 'targetDisplay', 'diceInput'] });
    }

    static async #onSelectAimMode(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['aimKey'];
        if (key === undefined) return;
        this._aimModeKey = key;
        const rd = this.rollData;
        rd.modifiers['aim'] = getAimModifier(key);
        if (typeof rd['update'] === 'function') await (rd['update'] as () => Promise<void>)();
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    static async #onToggleCombatSituational(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['situationalKey'];
        if (key === undefined) return;
        // A manual toggle takes ownership of the key: drop it from the
        // auto-selected set so a later target change won't recycle it (#393).
        this._autoSituationals.delete(key);
        if (this._activeCombatSituationals.has(key)) {
            this._activeCombatSituationals.delete(key);
        } else {
            this._activeCombatSituationals.add(key);
        }
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    static async #onSelectSizeModifier(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const key = target.dataset['sizeKey'];
        if (key === undefined) return;
        this._sizeModifierKey = key;
        this.rollData.modifiers['target-size'] = (parseInt(key, 10) - 4) * 10;
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    /** Grapple instead of dealing damage (#450); `WeaponRollData.update` keeps it only where it may apply. */
    static async #onToggleGrappleAttempt(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        const rd = this.rollData;
        if (!(rd instanceof WeaponRollData)) return;
        rd.grappleAttempt = !rd.grappleAttempt;
        rd.update();
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    static async #onToggleSpecialOptions(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._specialOptionsExpanded = !this._specialOptionsExpanded;
        await this.render(false, { parts: ['contextPanel'] });
    }

    static async #onToggleSizeSection(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._sizeExpanded = !this._sizeExpanded;
        await this.render(false, { parts: ['contextPanel'] });
    }

    static async #onToggleRangeSection(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._rangeExpanded = !this._rangeExpanded;
        await this.render(false, { parts: ['contextPanel'] });
    }

    static async #onToggleSituationalSection(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        this._situationalExpanded = !this._situationalExpanded;
        await this.render(false, { parts: ['contextPanel'] });
    }

    static async #onSelectRangeBracket(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const bracket = target.dataset['bracket'];
        if (bracket === undefined) return;
        this._selectedRangeBracket = bracket;
        const bracketData = RANGE_BRACKETS[bracket];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- bracketData may be undefined due to noUncheckedIndexedAccess
        if (bracketData) {
            const rd = this.rollData;
            rd.rangeName = game.i18n.localize(bracketData.labelKey);
            rd.rangeBonus = bracketData.modifier;
            rd.rangeBracket = bracket;
        }
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    /**
     * Resolve the distance to the user's current target from the source token and
     * write it (plus the target actor) onto rollData so the range band/bonus
     * recompute (#233). Returns false when there is no source token or no target;
     * when `notify` is true the player is told why (the manual "select target"
     * button passes true — the auto-calc on dialog open stays silent).
     */
    #applyTargetDistance(notify: boolean): boolean {
        const rd = this.rollData;
        const actor = rd.sourceActor;
        if (!actor) return false;
        type ActorToken = foundry.canvas.placeables.Token;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor exposes loose token accessors not yet in typings.
        const actorWithTokens = actor as unknown as { token?: ActorToken | null; getActiveTokens: () => ActorToken[] };
        const sourceToken: ActorToken | undefined = actorWithTokens.token ?? actorWithTokens.getActiveTokens()[0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- sourceToken may be undefined at runtime (noUncheckedIndexedAccess); guard is defensive
        if (!sourceToken) {
            if (notify) ui.notifications.warn(game.i18n.localize('WH40K.Roll.NoTokenForActor'));
            return false;
        }
        const targets = game.user.targets;
        if (targets.size === 0) {
            if (notify) ui.notifications.info(game.i18n.localize('WH40K.Roll.TargetFirst'));
            return false;
        }
        const targetToken = [...targets.values()][0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: [0] may be undefined; guard is defensive
        if (!targetToken) return false;
        rd.distance = calculateTokenDistance(sourceToken, targetToken);
        rd.targetActor = targetToken.actor;
        this._targetTokenId = targetToken.id;
        rd.engagedWithTarget = this.#engagedWithTarget();
        this.#applyTargetSize();
        return true;
    }

    /**
     * Take the target-size modifier from the current target, dropping any size the
     * player picked for an earlier target: a retarget must never keep the previous
     * target's size (a Puny creature's −20 stayed on a human).
     */
    #applyTargetSize(): void {
        this._sizeModifierKey = null;
        if (this.rollData instanceof WeaponRollData) this.rollData.applyTargetSize();
    }

    /**
     * Read the active, non-disabled condition tokens off an actor — Active-Effect
     * names and Foundry status ids — normalised to lower-case, for the homebrew
     * sense-channel gate's `blockedBy` match. Both surfaces are optional:
     * `statuses` / `effects` are loosely-typed Foundry framework collections not
     * declared on the system's actor type.
     */
    static #collectConditionTokens(actor: ConditionSource): Set<string> {
        const tokens = new Set<string>();
        if (actor.statuses != null) {
            for (const status of actor.statuses) tokens.add(status.toLowerCase());
        }
        if (actor.effects != null) {
            for (const effect of actor.effects) {
                if (effect.disabled === true) continue;
                const name = effect.name;
                if (name != null && name !== '') tokens.add(name.toLowerCase());
            }
        }
        return tokens;
    }

    /**
     * Auto-select the situational modifiers the current target's POSITION implies
     * (#393): higher ground and, when enabled, cover. Drops the previous auto-picks
     * first so a target change refreshes cleanly. Keys the player toggled by hand
     * are left untouched — only this method's own picks are recycled. Weapon rolls
     * only. The target's conditions are not selected here: their `system.targeted`
     * modifiers are collected by the roll (`rules/targeted-conditions.ts`) with
     * provenance, so a condition is never applied twice.
     */
    #applyTargetSituationals(): void {
        if (this.rollType !== 'weapon') return;

        // Recycle the prior auto-picks; a manual toggle already removed its key
        // from `_autoSituationals`, so those survive.
        for (const key of this._autoSituationals) this._activeCombatSituationals.delete(key);
        this._autoSituationals.clear();

        const rd = this.rollData;
        const target = rd.targetActor;
        if (target === null) return;

        // #393: homebrew self-target uses point-blank range (from the zero
        // self-distance) and skips the enemy-defence situationals — target size,
        // cover, and target-state — because they don't apply to oneself.
        if (this.#isHomebrewSelfTarget()) return;

        const isRanged = rd.weapon?.isRanged === true;

        // #407: RAW Higher Ground — when the attacker's token is above the
        // target's and the line's high-ground mode matches the attack type,
        // auto-select the +10 (melee `higherGround` / ranged `highGround`).
        const highGround = this.#deriveHighGroundKey(isRanged);
        if (highGround !== null) {
            this._activeCombatSituationals.add(highGround);
            this._autoSituationals.add(highGround);
        }

        // Brace Heavy Weapon: a Heavy weapon fired without bracing since the firer last moved takes -30.
        const weaponClass = (rd.weapon?.system as { effectiveWeaponClass?: string } | undefined)?.effectiveWeaponClass ?? '';
        // eslint-disable-next-line no-restricted-syntax -- boundary: the source Token placeable's document read through the BraceToken slice
        const firerToken = (this.#activeTokenPair().sourceToken?.document ?? null) as unknown as BraceToken | null;
        if (firesUnbracedHeavy(weaponClass, isRanged, isBraced(firerToken))) {
            this._activeCombatSituationals.add('unbracedHeavy');
            this._autoSituationals.add('unbracedHeavy');
        }

        // A target in a Defensive Stance: -20 to Weapon Skill tests to attack it.
        if (!isRanged && this.#targetStance().defensiveStance) {
            this._activeCombatSituationals.add('defensiveStance');
            this._autoSituationals.add('defensiveStance');
        }

        // #805: a target that Ran since its last turn: ranged −20, melee +20 (every line's Run).
        if (this.#targetRan()) {
            this._activeCombatSituationals.add('runningTarget');
            this._autoSituationals.add('runningTarget');
        }

        // #804: shooting at a target engaged in melee with someone else takes the
        // line's penalty, unless the line waives it for a defenceless participant.
        if (isRanged) {
            const state = this.#engagementState();
            if (state !== null && state.target !== null && shootingIntoMelee(state.attacker, state.target, state.tokens, state.grid, state.rules) < 0) {
                this._activeCombatSituationals.add('engagedInMelee');
                this._autoSituationals.add('engagedInMelee');
            }
        }

        // #406: opt-in auto line-of-sight + cover from the scene's walls. Off by
        // default (the canvas geometry needs live/e2e verification), so this is a
        // no-op unless the GM enables the setting.
        if (WH40KSettings.isAutoCoverLos()) {
            const coverKey = this.#detectTargetCoverKey();
            if (coverKey !== null) {
                this._activeCombatSituationals.add(coverKey);
                this._autoSituationals.add(coverKey);
            }
        }
    }

    /**
     * Resolve the RAW Higher Ground situational key (#407) from the attacker's
     * and target's token elevations and the active line's high-ground mode, or
     * null when it doesn't apply (line without the rule, missing tokens, attacker
     * level/below the target, or the wrong attack type for the mode).
     */
    #deriveHighGroundKey(isRanged: boolean): 'higherGround' | 'highGround' | null {
        const mode = highGroundMode((this.rollData.sourceActor?.system as { gameSystem?: string } | undefined)?.gameSystem);
        if (mode === 'none') return null;
        const { sourceToken, targetToken } = this.#activeTokenPair();
        if (sourceToken === null || targetToken === null) return null;
        // The band (#407) defaults to 0 = RAW. It pairs to Levels for free: a
        // token's elevation under Levels IS its floor's base height, so this
        // comparison already compares floors — no Levels API needed, and the
        // same code runs unchanged without the module.
        return appliesHighGround(mode, isRanged, tokenElevation(sourceToken), tokenElevation(targetToken), WH40KSettings.getHighGroundBand())
            ? highGroundKey(mode)
            : null;
    }

    /**
     * Auto-detect the target's cover situational key from the attacker→target
     * wall geometry (#406, opt-in). Returns the coverMedium/coverHeavy key, or
     * null when there is no cover, either token is off-scene, or the canvas
     * collision backend is unavailable (graceful degradation).
     */
    #detectTargetCoverKey(): 'coverMedium' | 'coverHeavy' | null {
        const { sourceToken, targetToken } = this.#activeTokenPair();
        if (sourceToken === null || targetToken === null) return null;
        return detectTargetVisibility(sourceToken, targetToken)?.coverKey ?? null;
    }

    /**
     * Resolve the attacker's and target's placed tokens (linked or first active),
     * or nulls when either is off-scene. Shared by the elevation (#407) and cover
     * (#406) geometry checks.
     */
    #activeTokenPair(): { sourceToken: foundry.canvas.placeables.Token | null; targetToken: foundry.canvas.placeables.Token | null } {
        const rd = this.rollData;
        type ActorToken = foundry.canvas.placeables.Token;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor exposes loose token accessors not on the fvtt-types surface here.
        const source = rd.sourceActor as unknown as { token?: ActorToken | null; getActiveTokens: () => ActorToken[] } | null;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor exposes loose token accessors not on the fvtt-types surface here.
        const targetActor = rd.targetActor as unknown as { token?: ActorToken | null; getActiveTokens: () => ActorToken[] } | null;
        return {
            sourceToken: source?.token ?? source?.getActiveTokens()[0] ?? null,
            targetToken: targetActor?.token ?? targetActor?.getActiveTokens()[0] ?? null,
        };
    }

    /**
     * Whether the homebrew self-target treatment applies (#393): the world
     * setting is on and the chosen target actor is the attacker themselves. When
     * true the dialog skips the enemy-defence situationals and the target-size
     * modifier — point-blank range still follows naturally from the zero
     * self-distance.
     */
    #isHomebrewSelfTarget(): boolean {
        return shouldSkipSelfTargetDefenderMods(
            WH40KSettings.isHomebrewSelfTargeting(),
            (this.rollData.targetActor as { id?: string } | null | undefined)?.id ?? null,
            (this.rollData.sourceActor as { id?: string } | null | undefined)?.id ?? null,
        );
    }

    /**
     * Reticle a chosen combatant's token on the canvas for the current user
     * (releasing any prior target), so the dropdown selection is visible on the
     * map (#401). No-op when the token has no canvas placeable (off-scene) or the
     * setTarget API is unavailable (headless).
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: receives the loose combatant token handle (Token | null from combatant.token?.object); narrowed to the setTarget surface below.
    static #highlightCanvasTarget(token: unknown): void {
        const placeable = token as { setTarget?: (targeted: boolean, options?: { releaseOthers?: boolean }) => void } | null;
        if (typeof placeable?.setTarget === 'function') placeable.setTarget(true, { releaseOthers: true });
    }

    /**
     * Bind the user's first canvas-targeted token as this roll's target, without
     * touching range (#432). Used by non-weapon rolls, where a target is a WHO and
     * not a distance — so, unlike {@link #applyTargetDistance}, it does not require
     * the roller to have a placed token of their own. Returns false (having told the
     * user) when nothing is targeted.
     */
    #bindCanvasTarget(): boolean {
        const targetToken = [...game.user.targets.values()][0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- noUncheckedIndexedAccess: [0] may be undefined; guard is required
        if (!targetToken) {
            ui.notifications.info(game.i18n.localize('WH40K.Roll.TargetFirst'));
            return false;
        }
        this.rollData.targetActor = targetToken.actor;
        this._targetTokenId = targetToken.id;
        return true;
    }

    /** Drop the current user's canvas targets when the dropdown target is cleared,
     *  keeping the map reticle in sync with the dialog (#401). */
    static #clearCanvasTargets(): void {
        // eslint-disable-next-line no-restricted-syntax -- boundary: User#updateTokenTargets is not surfaced on the fvtt-types game.user handle at this layer.
        const user = game.user as unknown as { updateTokenTargets?: (ids: string[]) => void } | null;
        if (typeof user?.updateTokenTargets === 'function') user.updateTokenTargets([]);
    }

    /**
     * Bind the combatant chosen from the #250 target dropdown as the attack
     * target, computing range from the source token to the combatant's token.
     * An empty id clears the target. Sources the defender from the active Combat
     * roster rather than canvas token-targeting.
     */
    #applyTargetCombatant(combatantId: string): void {
        const rd = this.rollData;
        if (combatantId === '') {
            rd.targetActor = null;
            this._targetTokenId = null;
            rd.engagedWithTarget = false;
            // Clearing the target drops its auto-selected situationals (#393)…
            this.#applyTargetSituationals();
            // …and its canvas reticle (#401).
            UnifiedRollDialog.#clearCanvasTargets();
            return;
        }
        // A row is a combatant, or a scene token outside the encounter.
        const combatant = game.combat?.combatants.get(combatantId);
        const picked = combatantId.startsWith(UnifiedRollDialog.#TOKEN_ROW)
            ? canvas.tokens?.get(combatantId.slice(UnifiedRollDialog.#TOKEN_ROW.length)) ?? null
            : combatant?.token?.object ?? null;
        if (picked === null) return;
        rd.targetActor = picked.actor ?? null;
        this._targetTokenId = picked.id;
        this.#applyTargetSize();
        // Refresh auto-selected situational modifiers for the new target (#393).
        this.#applyTargetSituationals();
        const actor = rd.sourceActor;
        const targetToken = picked;
        // #401: reticle the chosen defender on the canvas so the player sees who
        // they're attacking; keeps game.user.targets in sync with the dropdown.
        UnifiedRollDialog.#highlightCanvasTarget(targetToken);
        if (actor != null) {
            type ActorToken = foundry.canvas.placeables.Token;
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor exposes loose token accessors not yet in typings.
            const actorWithTokens = actor as unknown as { token?: ActorToken | null; getActiveTokens: () => ActorToken[] };
            const sourceToken = actorWithTokens.token ?? actorWithTokens.getActiveTokens()[0];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- parser mismatch: noUncheckedIndexedAccess (tsconfig.json) makes getActiveTokens()[0] possibly undefined; the lint parser disagrees
            if (sourceToken != null) {
                rd.distance = calculateTokenDistance(sourceToken, targetToken);
                rd.engagedWithTarget = this.#engagedWithTarget();
                this._selectedRangeBracket = null;
            }
        }
    }

    /**
     * Build the #250 target-dropdown rows from the active Combat's combatants:
     * every non-empty-id entry, with the currently-targeted actor marked
     * selected. Rows are ordered by disposition — hostile → neutral → friendly →
     * self (the attacker's own token, always last) — and each carries the group's
     * text-colour class (red / white / green / yellow, #400). Pure, order-stable
     * within a group (unit-tested).
     */
    static buildCombatantTargets(
        combatants: ReadonlyArray<RosterCombatant>,
        targetActorId: string | null,
        sourceActorId: string | null,
        targetTokenId: string | null = null,
    ): RosterRow[] {
        return buildTargetRoster(combatants, { actorId: targetActorId, tokenId: targetTokenId }, sourceActorId);
    }

    /**
     * The action data as a skill-use host, or null when this roll has no inline use
     * picker (a weapon/psychic roll, or a skill without Special Uses). Structural
     * rather than an `instanceof` so the dialog stays decoupled
     * from the concrete `SkillUseActionData` in the rolls layer.
     */
    #skillUseHost(): SkillUseHost | null {
        // eslint-disable-next-line no-restricted-syntax -- boundary: ActionData is the heterogeneous roll-action union; the inline-use surface is duck-typed
        const candidate = this.actionData as unknown as Partial<SkillUseHost>;
        if (!Array.isArray(candidate.skillUseOptions)) return null;
        if (typeof candidate.selectSkillUse !== 'function' || typeof candidate.syncSkillUse !== 'function') return null;
        if (typeof candidate.selectSkillUseItem !== 'function' || typeof candidate.prepareSkillUseRoll !== 'function') return null;
        // eslint-disable-next-line no-restricted-syntax -- boundary: verified above by the shape checks
        return candidate as SkillUseHost;
    }

    /**
     * Inline skill-use picker context (#432). One row per RAW use the skill offers,
     * plus whether the CURRENT pick is target-directed — which is what makes the
     * shared target selector render on the skill path. Empty for every other roll
     * type, so the panel simply does not appear.
     */
    #getSkillUseContext(): {
        hasSkillUsePicker: boolean;
        skillUses: Array<{ id: string; label: string; isSelected: boolean; needsTarget: boolean; modifier: number; modifierLabel: string }>;
        skillUseNeedsTarget: boolean;
        skillUseItemPickers: SkillUseItemPickerContext[];
    } {
        const host = this.#skillUseHost();
        // A lone "general test" is not a choice — no picker for it.
        if (host === null || host.skillUseOptions.length <= 1) {
            return { hasSkillUsePicker: false, skillUses: [], skillUseNeedsTarget: false, skillUseItemPickers: [] };
        }
        const selected = host.skillUseOptions.find((use) => use.id === host.selectedSkillUseId);
        return {
            skillUseItemPickers: UnifiedRollDialog.buildSkillUseItemPickers(host.skillUseItemPickers, this.id),
            hasSkillUsePicker: true,
            skillUses: host.skillUseOptions.map((use) => ({
                id: use.id,
                label: game.i18n.localize(use.labelKey),
                isSelected: use.id === host.selectedSkillUseId,
                needsTarget: use.needsTarget,
                modifier: use.difficultyMod,
                modifierLabel: formatSigned(use.difficultyMod),
            })),
            skillUseNeedsTarget: selected?.needsTarget ?? false,
        };
    }

    /**
     * Whether this roll may be made an opposed test against a chosen opponent (#787):
     * a plain skill or characteristic test (the entry point opted in), and, for a
     * skill with Special Uses, only while the plain test is the pick — a Special Use
     * resolves its own opposition.
     */
    #offersOpposedTest(): boolean {
        // eslint-disable-next-line no-restricted-syntax -- boundary: ActionData is the heterogeneous roll-action union; the opt-in flag lives on SimpleSkillData only
        if ((this.actionData as unknown as { offersOpposedTest?: boolean }).offersOpposedTest !== true) return false;
        const host = this.#skillUseHost();
        // The plain test is the use every skill lists first, id `general` (rules/skill-uses.ts).
        return host === null || host.selectedSkillUseId === 'general';
    }

    /**
     * The opposed-test panel's context (#787): the toggle, and while it is on, the
     * "Opposed by" select (the line's skills and the characteristics) with the
     * chosen test selected. The target selector rides alongside it.
     */
    #getOpposedTestContext(): {
        offersOpposedTest: boolean;
        opposedTestEnabled: boolean;
        opposedTestInputId: string;
        opposedTestOptions: ReturnType<typeof opposingTestOptions> | null;
    } {
        const offered = this.#offersOpposedTest();
        const opposing = offered ? this.rollData.opposedTest : null;
        return {
            offersOpposedTest: offered,
            opposedTestEnabled: opposing !== null,
            opposedTestInputId: `${this.id}-opposing-test`,
            opposedTestOptions: opposing === null ? null : opposingTestOptions(this.rollData.gameSystemId, opposing),
        };
    }

    /**
     * Take the opposed-test toggle and "Opposed by" pick (#787) off the submitted form
     * so they never merge into the roll data. Turning the toggle on picks the rolled
     * test's default opposition; the select then changes it.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: this is Foundry's FormDataExtended.object, a loose field-name map; each field is narrowed by typeof below
    #takeOpposedTestFields(formObject: Record<string, unknown>): void {
        const enabled = formObject['opposedTestEnabled'];
        const picked = formObject['opposingTest'];
        delete formObject['opposedTestEnabled'];
        delete formObject['opposingTest'];
        if (typeof enabled !== 'boolean') return;
        const rd = this.rollData;
        if (!enabled || !this.#offersOpposedTest()) {
            rd.opposedTest = null;
            return;
        }
        const chosen = typeof picked === 'string' ? decodeOpposingTest(picked) : null;
        rd.opposedTest = chosen ?? rd.opposedTest ?? defaultOpposingTest(rd.type === 'Characteristic' ? 'characteristic' : 'skill', rd.rollKey);
        // As an attack does, take the token already targeted on the canvas as the opponent.
        if (rd.targetActor === null && game.user.targets.size > 0) this.#bindCanvasTarget();
    }

    /**
     * Shape the host's item pickers (#535) for the skill-use panel: the localized
     * label and hint, an id per slot that is unique to this dialog so the `<label for>`
     * and `aria-describedby` resolve, and the selected option.
     */
    static buildSkillUseItemPickers(pickers: readonly SkillUseItemPickerView[], dialogId: string): SkillUseItemPickerContext[] {
        return pickers.map((picker) => {
            const inputId = skillUseItemInputId(dialogId, picker.key);
            return {
                key: picker.key,
                fieldName: `${SKILL_USE_ITEM_FIELD}.${picker.key}`,
                inputId,
                hintId: `${inputId}-hint`,
                label: game.i18n.localize(picker.labelKey),
                hint: game.i18n.localize(picker.hintKey),
                emptyLabel: game.i18n.localize(picker.emptyKey),
                isEmpty: picker.options.length === 0,
                options: picker.options.map((option) => ({ id: option.id, name: option.name, isSelected: option.id === picker.selectedId })),
            };
        });
    }

    /**
     * Hand the item pickers' values (#535) to the skill-use host and drop them from
     * the submitted form, so they never merge into the roll data. Returns the slot
     * whose pick changed, or null.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: this is Foundry's FormDataExtended.object, a loose field-name map; each pick is narrowed by isSkillUseItemSlotKey and typeof below
    #takeSkillUseItemPicks(formObject: Record<string, unknown>): SkillUseItemSlotKey | null {
        const host = this.#skillUseHost();
        let changed: SkillUseItemSlotKey | null = null;
        for (const [field, value] of Object.entries(formObject)) {
            if (!field.startsWith(`${SKILL_USE_ITEM_FIELD}.`)) continue;
            delete formObject[field];
            const slot = field.slice(SKILL_USE_ITEM_FIELD.length + 1);
            if (host === null || !isSkillUseItemSlotKey(slot) || typeof value !== 'string') continue;
            const before = host.skillUseItemPickers.find((picker) => picker.key === slot)?.selectedId ?? null;
            if (before === value) continue;
            host.selectSkillUseItem(slot, value);
            changed = slot;
        }
        return changed;
    }

    /**
     * The pre-roll step of a skill-use roll (#535). True when the dice may be rolled.
     * A missing target or item keeps the dialog open; a test launched in this one's place (the
     * xenos Forbidden Lore step) closes it.
     */
    async #skillUseReadyToRoll(): Promise<boolean> {
        const host = this.#skillUseHost();
        if (host === null) return true;
        const readiness = await host.prepareSkillUseRoll();
        if (readiness === 'redirected') await this.close();
        return readiness === 'ready';
    }

    /**
     * Shared target-selector context (#432) for the `target-selector.hbs` partial —
     * the current defender's display name plus the active Combat's roster rows. The
     * weapon panel spreads it today; once the use selector is inline, target-directed
     * skill uses reuse the identical picker from this one source.
     */
    #getTargetSelectorContext(): {
        combatants: RosterRow[];
        renderedCombatantId: string;
        hasCombat: boolean;
        hasTarget: boolean;
        targetName: string | null;
    } {
        const targetActorForDisplay = this.rollData.targetActor as { name?: string } | null | undefined;
        const combatants = this.#getCombatantTargets();
        return {
            combatants,
            renderedCombatantId: combatants.find((row) => row.isSelected)?.id ?? '',
            hasCombat: combatants.length > 0,
            hasTarget: targetActorForDisplay != null,
            targetName: targetActorForDisplay?.name ?? null,
        };
    }

    /** Resolve the active Combat's combatants into #250 target-dropdown rows,
     *  disposition-ordered and colour-tagged, marking the currently-targeted
     *  actor selected. An opposed test or a skill use may be made against anyone present,
     *  so its list also holds the scene's tokens outside the encounter; an attack's does
     *  only when the encounter has nobody in it. */
    #getCombatantTargets(): RosterRow[] {
        const targetActorId = (this.rollData.targetActor as { id?: string } | null | undefined)?.id ?? null;
        const sourceActorId = (this.rollData.sourceActor as { id?: string } | null | undefined)?.id ?? null;
        const combat = game.combat;
        // Outside combat the same dropdown lists the scene's tokens this user can see
        // (a Medicae test, any targeted skill use), so no one has to click the map.
        if (!combat) return UnifiedRollDialog.buildCombatantTargets(this.#sceneTokenRoster(), targetActorId, sourceActorId, this._targetTokenId);
        // A GM sees every token; a player is offered only the ones on its canvas it can see,
        // and one whose name it may not know shows by its disposition, never by its name.
        const seenBy = (c: { tokenId: string | null }): boolean => game.user.isGM || (c.tokenId !== null && canvas.tokens?.get(c.tokenId)?.visible === true);
        const documentOf = (c: { tokenId: string | null }): TokenDocument | undefined =>
            c.tokenId === null ? undefined : canvas.tokens?.get(c.tokenId)?.document;
        const combatants = Array.from(combat.combatants).map((c) => ({
            id: c.id,
            name: UnifiedRollDialog.#rosterName(documentOf(c), c.name, c.hidden),
            actorId: c.actorId,
            tokenId: c.tokenId,
            // eslint-disable-next-line no-restricted-syntax -- boundary: Combatant#token is a TokenDocument whose numeric `disposition` is not surfaced on the fvtt-types Combatant handle.
            disposition: (c as { token?: { disposition?: number | null } | null }).token?.disposition ?? null,
            seen: seenBy(c),
        }));
        const anyonePresent = combatants.length === 0 || this.#skillUseHost() !== null || this.#offersOpposedTest();
        const offered = anyonePresent ? withTokensOutsideCombat(combatants, this.#sceneTokenRoster()) : combatants;
        const rows = UnifiedRollDialog.buildCombatantTargets(offered, targetActorId, sourceActorId, this._targetTokenId);
        return this.#markChargeReach(rows, combatants);
    }

    /** A target row's label: the token's name when this user may know it, else its disposition ("Hostile"). */
    static #rosterName(token: TokenDocument | undefined, name: string | null | undefined, hiddenInTurnOrder: boolean): string | null {
        const modes = CONST.TOKEN_DISPLAY_MODES;
        const publicNameplate = token !== undefined && (token.displayName === modes.HOVER || token.displayName === modes.ALWAYS);
        const viewer = { isGM: game.user.isGM, isOwner: token?.isOwner === true };
        if (targetNameKnown(viewer, { hiddenInTurnOrder, publicNameplate })) return name ?? null;
        const group = targetDispositionGroup(token?.disposition ?? null, false);
        if (group === 'friendly') return game.i18n.localize('WH40K.Combat.UnknownTarget.Friendly');
        if (group === 'hostile') return game.i18n.localize('WH40K.Combat.UnknownTarget.Hostile');
        return game.i18n.localize('WH40K.Combat.UnknownTarget.Neutral');
    }

    /** Prefix of a dropdown row that names a scene token rather than a combatant. */
    static readonly #TOKEN_ROW = 'token:';

    /** The viewed scene's tokens with an actor that this user can see, as target rows. */
    #sceneTokenRoster(): RosterCombatant[] {
        const placeables = canvas.tokens?.placeables ?? [];
        return placeables.flatMap((token) => {
            if (token.actor === null || (!game.user.isGM && (token.document.hidden || !token.visible))) return [];
            return [
                {
                    id: `${UnifiedRollDialog.#TOKEN_ROW}${token.id}`,
                    name: UnifiedRollDialog.#rosterName(token.document, token.document.name, false),
                    actorId: token.actor.id,
                    tokenId: token.id,
                    disposition: token.document.disposition,
                    seen: true,
                },
            ];
        });
    }

    /**
     * Charge (#806): move the attacker into contact with the target before the attack,
     * if the target is in charge range. False (with a notice) when the charge can't be
     * made, or its move was held (leaving melee pauses it for the free attacks).
     */
    async #performChargeMove(): Promise<boolean> {
        if (!this.#isCharge()) return true;
        const state = this.#engagementState();
        const { sourceToken } = this.#activeTokenPair();
        const targetToken = state?.target == null ? null : canvas.tokens?.get(state.target.id) ?? null;
        if (state?.target == null || sourceToken === null || targetToken === null) {
            ui.notifications.warn(game.i18n.localize('WH40K.Roll.Charge.NoTarget'));
            return false;
        }
        const reach = chargeReach(calculateTokenDistance(sourceToken, targetToken), this.#chargeMove());
        if (reach !== 'in-range') {
            ui.notifications.warn(game.i18n.localize(reach === 'too-close' ? 'WH40K.Roll.Charge.TooClose' : 'WH40K.Roll.Charge.TooFar'));
            return false;
        }
        const to = chargeContactPosition(state.attacker, state.target, state.grid);
        const doc = sourceToken.document;
        const arrived = (): boolean => doc.x === to.x && doc.y === to.y;
        if (!arrived()) await moveDeclared(doc, to);
        // V14 animates the move: wait for the token to arrive. One held by leaving melee never does.
        for (let waited = 0; !arrived() && waited < CHARGE_ARRIVAL_MS; waited += 100) {
            // eslint-disable-next-line no-await-in-loop -- polling the animated move, one step at a time
            await new Promise<void>((resolve) => {
                setTimeout(resolve, 100);
            });
        }
        if (!arrived()) {
            ui.notifications.warn(game.i18n.localize('WH40K.Roll.Charge.MoveHeld'));
            return false;
        }
        // Charge is a Full Action: no further move this turn beyond what it allows.
        await writeDeclared(game.combat?.combatants.find((c) => c.tokenId === sourceToken.id) ?? null, 'full');
        this.rollData.distance = calculateTokenDistance(sourceToken, targetToken);
        this.rollData.engagedWithTarget = true;
        return true;
    }

    /** Whether the attack is a Charge with a melee weapon (#806). */
    #isCharge(): boolean {
        // By the roll's action, which every way of choosing Charge sets (the mode card,
        // or an attack opened as a Charge), not the mode key the dialog took at open.
        const isRanged = this.rollData.weapon?.isRanged === true;
        return this.rollType === 'weapon' && !isRanged && getAttackModeKeyForAction(this.rollData.action, isRanged) === 'charge';
    }

    /** The attacker's Charge Move, in metres. */
    #chargeMove(): number {
        // eslint-disable-next-line no-restricted-syntax -- boundary: rollData's actor handle is loose; the derived movement rates are read structurally
        const movement = (this.rollData.sourceActor as { system?: { movement?: { charge?: number } } } | null)?.system?.movement;
        return movement?.charge ?? 0;
    }

    /**
     * With Charge selected, grey out the targets a charge can't reach (#806): closer
     * than 4 m or beyond the attacker's Charge Move.
     */
    #markChargeReach(rows: RosterRow[], combatants: ReadonlyArray<{ id: string | null; tokenId: string | null }>): RosterRow[] {
        if (!this.#isCharge()) return rows;
        const { sourceToken } = this.#activeTokenPair();
        if (sourceToken === null) return rows;
        const chargeMove = this.#chargeMove();
        return rows.map((row) => {
            const tokenId = combatants.find((c) => c.id === row.id)?.tokenId ?? null;
            const token = tokenId === null ? null : canvas.tokens?.get(tokenId) ?? null;
            if (token === null || token.id === sourceToken.id) return row;
            const reach = chargeReach(calculateTokenDistance(sourceToken, token), chargeMove);
            if (reach === 'in-range') return row;
            return { ...row, disabled: true, note: game.i18n.localize(reach === 'too-close' ? 'WH40K.Roll.Charge.TooClose' : 'WH40K.Roll.Charge.TooFar') };
        });
    }

    static async #onSelectTarget(this: UnifiedRollDialog, _event: Event, _target: HTMLElement): Promise<void> {
        // A skill use only needs WHO the target is — not how far away they are. Range
        // (and therefore a placed source token) is a weapon concern, so binding the
        // canvas target must not require one on the skill path (#432).
        if (this.rollType !== 'weapon') {
            if (!this.#bindCanvasTarget()) return;
            await this.render(false, { parts: ['targetDisplay', 'modifiers', 'diceInput'] });
            return;
        }
        if (!this.#applyTargetDistance(true)) return;
        const rd = this.rollData;
        // Recalculate range with the new distance, then clear any manual bracket
        // override so the calculated bracket takes effect.
        if (typeof rd['update'] === 'function') await (rd['update'] as () => Promise<void>)();
        this._selectedRangeBracket = null;
        // Refresh auto-selected situational modifiers for the new target (#393).
        this.#applyTargetSituationals();
        await this.render(false, { parts: ['contextPanel', 'targetDisplay', 'diceInput'] });
    }

    static async #onSelectKeepMode(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const mode = target.dataset['keepMode'] ?? '';
        this._keepMode = isRollKeepMode(mode) ? mode : 'normal';
        await this.render(false, { parts: ['modifiers'] });
    }

    static async #onSelectSkillVariant(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const variant = target.dataset['variant'] ?? null;
        // Re-selecting the active variant clears it (back to the un-gated test).
        this._selectedSkillVariant = variant !== null && variant === this._selectedSkillVariant ? null : variant;
        await this.render(false, { parts: ['modifiers', 'contextPanel', 'targetDisplay', 'diceInput'] });
    }

    /**
     * Pick which RAW use of the skill this roll is (#432) — the inline replacement
     * for the old pre-dialog `promptSkillUse` pop-up. The host action re-shapes the
     * roll (label, RAW difficulty, opposition) for the new pick; `modifiers` is
     * re-rendered because it hosts the picker AND the target selector that appears
     * with a target-directed use.
     */
    static async #onSelectSkillUse(this: UnifiedRollDialog, _event: Event, target: HTMLElement): Promise<void> {
        const useId = target.dataset['useId'];
        if (useId === undefined) return;
        const host = this.#skillUseHost();
        host?.selectSkillUse(useId);
        // An item-choice use (#535) takes the player straight to its first item picker.
        this._itemPickerFocus = host?.skillUseItemPickers.at(0)?.key ?? null;
        // The header names the use (and its item), so it re-renders with the pick.
        await this.render(false, { parts: ['header', 'targetDisplay', 'modifiers', 'diceInput'] });
    }

    /* -------------------------------------------- */
    /*  Roll Methods                                 */
    /* -------------------------------------------- */

    /**
     * Submit the roll to chat - either with manual roll or just target info.
     */
    async _submitToChat(): Promise<void> {
        // The same double-click guard as a system roll: one click, one card.
        if (this.#rolling) return;
        this.#rolling = true;
        try {
            await this.#submitToChatOnce();
        } finally {
            this.#rolling = false;
        }
    }

    async #submitToChatOnce(): Promise<void> {
        const rollType = this.rollType;
        // A target-only post is not an attempt, so only an entered roll runs the pre-roll step.
        if (this._manualRollTotal !== null && !(await this.#skillUseReadyToRoll())) return;

        // Apply modifiers to roll data
        this._applyModifiersToRollData();

        const manualTotal = this._manualRollTotal;

        if (manualTotal !== null) {
            // Create a fake Roll object for manual rolls
            const fakeRoll = new Roll(`${manualTotal}`);
            await fakeRoll.evaluate();
            this.rollData.roll = fakeRoll;
            this.rollData['isManualRoll'] = true;
        }

        if (rollType === 'weapon') {
            await this._submitWeaponRoll(manualTotal);
        } else if (rollType === 'psychic') {
            await this._submitPsychicRoll(manualTotal);
        } else if (rollType === 'forceField') {
            await this._submitForceFieldRoll(manualTotal);
        } else {
            await this._submitSimpleRoll(manualTotal);
        }
        // A target-only post is not a use of a once-per-round row (#101); a rolled test is.
        if (manualTotal !== null) await this.#stampRoundLimitedRows();

        // #401: the attack resolved — drop the target reticle from the canvas.
        UnifiedRollDialog.#clearCanvasTargets();
        await this.close();
    }

    /**
     * Use Foundry's digital roll.
     */
    /** True while a roll is resolving: a second click (a double click) must not roll again. */
    #rolling = false;

    /**
     * Roll at once with the values the dialog would open on, without showing it: every
     * situational and condition modifier it preselects still applies.
     */
    async rollUnprompted(): Promise<void> {
        await this._prepareContext({});
        await this._systemRoll();
    }

    /**
     * Roll once, even on a double click. A weapon, psychic or force-field roll closes
     * the dialog as soon as it is committed (validated, any charge move made), so the
     * player is not left looking at an open dialog while the dice and the card resolve.
     */
    async _systemRoll(): Promise<void> {
        if (this.#rolling) return;
        this.#rolling = true;
        try {
            await this.#systemRollOnce();
        } finally {
            this.#rolling = false;
        }
    }

    async #systemRollOnce(): Promise<void> {
        if (!(await this.#skillUseReadyToRoll())) return;
        this._applyModifiersToRollData();

        const rollType = this.rollType;
        if (rollType === 'weapon') {
            if (!this._validateWeaponRoll()) return;
            const attack = this.#attackPlan();
            if (!(await this.#performChargeMove())) return;
            await this.#spendAttack(attack);
            await this.close();
            await (this.rollData['finalize'] as () => Promise<void>)();
            await this.actionData.performActionAndSendToChat();
        } else if (rollType === 'psychic') {
            await this.close();
            await (this.rollData['finalize'] as () => Promise<void>)();
            await this.actionData.performActionAndSendToChat();
        } else if (rollType === 'forceField') {
            if (!this._validateForceFieldRoll()) return;
            await this.close();
            await (this.rollData['finalize'] as () => Promise<void>)();
            await this.actionData.performActionAndSendToChat();
        } else {
            await this.rollData.calculateTotalModifiers();
            await this.actionData.calculateSuccessOrFailure();
            await this._resolveSimpleActionHooks();
            await this.#postSimpleAction();
        }
        await this.#stampRoundLimitedRows();

        // #401: the roll resolved — drop the target reticle from the canvas.
        UnifiedRollDialog.#clearCanvasTargets();
        if (this.rendered) await this.close();
    }

    _applyModifiersToRollData(): void {
        const rd = this.rollData;
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- rd.modifiers may be absent at runtime on uninitialised roll data despite its type
        if (!rd.modifiers) return;
        // The base the dialog shows when it isn't the roll's own (another characteristic,
        // or a skill the line refuses untrained).
        if (this._skillBase !== null) {
            rd.baseTarget = this._skillBase.target;
            rd.baseLabel = this._skillBase.label;
        }
        // Every dialog-owned modifier and its sourced parts, from the one
        // derivation the live target uses (#489), so the card commits exactly the
        // target and rows the player saw.
        const pending = this._dialogModifierContributions();
        Object.assign(rd.modifiers, pending.modifiers);
        Object.assign(rd.expandedBuckets, pending.expandedBuckets);
        // The selected test variant (Visual / Auditory …), read by the condition
        // auto-fail resolution in `ActionData._calculateHit`.
        const selectedVariant = this._selectedSkillVariant;
        rd.testVariant = selectedVariant ?? '';
        // Roll-twice-keep-one mode; `_calculateHit` honours it only while the setting is on.
        rd.keepMode = this._keepMode;

        // Psychic Push / Fettered / Unfettered selector (#69): its focus modifier is
        // in the contributions; the power's other effects ride on the roll data.
        if (this.rollType === 'psychic') {
            const basePR = Number(rd['pr']) || 0;
            const breakdown = resolvePsyMode({ mode: this._psyMode, basePR, pushLevel: this._pushLevel });
            rd['psyMode'] = this._psyMode;
            rd['psyEffectivePR'] = breakdown.effectivePR;
            rd['psyForcePhenomena'] = breakdown.forcePhenomena;
            rd['psyPhenomenaModifier'] = breakdown.phenomenaModifier;
            if (this._psyMode === 'push') rd['psyPushLevel'] = this._pushLevel;
        }

        if (this.rollType === 'weapon') {
            const isRanged = rd.weapon?.isRanged === true;
            // Propagate damage-side effects (Cover AP, forced hit location)
            // from active situationals onto WeaponRollData so AssignDamageData
            // sees them at apply time.
            const damage = aggregateSituationalDamageEffects(this._activeCombatSituationals, isRanged);
            const weaponRollData = rd as { coverAP?: number; isCalledShot?: boolean; calledShotLocation?: string };
            weaponRollData.coverAP = damage.coverAP ?? 0;
            if (damage.forceLocation !== undefined) {
                weaponRollData.isCalledShot = true;
                weaponRollData.calledShotLocation = resolveHitLocationId(damage.forceLocation) ?? damage.forceLocation;
            }
        }
    }

    async _submitSimpleRoll(manualTotal: number | null): Promise<void> {
        await this.rollData.calculateTotalModifiers();

        if (manualTotal !== null) {
            // Manual roll - skip _calculateHit, compute success ourselves
            const target = this.rollData.modifiedTarget;
            const method = resolveDegreesMethod(this.rollData.gameSystemId);
            this.rollData.success = isD100Success(manualTotal, target);
            if (this.rollData.success) {
                this.rollData.dof = 0;
                this.rollData.dos = 1 + getDegreeForMode(method, target, manualTotal) + this.rollData.unnaturalDegrees();
            } else {
                this.rollData.dos = 0;
                this.rollData.dof = 1 + getDegreeForMode(method, manualTotal, target);
            }
            // The card prints the line's own count and how it was reached (#335).
            this.rollData.degreesMethod = method;
            this.rollData.resultFormula = degreesResultFormula(
                {
                    method,
                    success: this.rollData.success,
                    count: this.rollData.success ? this.rollData.dos : this.rollData.dof,
                    roll: manualTotal,
                    target,
                    unnatural: this.rollData.success ? this.rollData.unnaturalDegrees() : 0,
                },
                (key, data) => game.i18n.format(key, data),
            );
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Roll.render() is not typed in the system typings; cast is required
            this.rollData.render = await (this.rollData.roll as unknown as { render: () => Promise<string> }).render();
            // A real (manual) roll resolved — run the skill-use resolution hooks so
            // opposed contests and auto-resolve/readout effects fire on this path too.
            await this._resolveSimpleActionHooks();
            // Only a resolved roll advances the ladder; a target-only post is not an attempt.
            await this._advanceExtendedTest();
        } else {
            // No roll entered - post target info only
            this.rollData.isTargetOnly = true;
        }

        await this.#postSimpleAction();
    }

    /**
     * Post a skill or characteristic test's card, then play its cue (#594). A plain
     * test cues nothing, but a successful Dodge or Parry plays on the defender. These
     * tests never pass through `performActionAndSendToChat`, the attack path that cues
     * weapons and powers, so they are cued here.
     */
    async #postSimpleAction(): Promise<void> {
        // An opposed test against a chosen opponent (#787) is held for the answer and prompts the opponent.
        await this.actionData.sendSimpleTestToChat();
        cueAttackResolved(this.actionData);
    }

    /**
     * Advance the Extended Test ladder for this roll (#59) and hand its state to
     * the chat card.
     *
     * Every piece of this feature already existed and none of them were connected:
     * the dialog's `_extended` / `_extendedThreshold` toggle set state nothing read,
     * `rolls/extended-test-data.ts` had no production consumer at all, and
     * `chat/partial/extended-test-progress.hbs` is included by `simple-roll-chat.hbs`
     * but was never given an `extendedTest` context — so it rendered nothing.
     * Toggling "Extended Test" was inert.
     *
     * The ladder is persisted on the ACTOR rather than on the dialog or the card
     * because the mechanic is defined across rolls ("progress carries over between
     * rolls instead of each attempt standing alone") and a dialog instance does not
     * outlive its own roll. Keyed by roll key so two concurrent Extended Tests on
     * different skills keep separate ladders.
     *
     * A completed or blown test clears its flag, so the next toggle starts fresh
     * instead of resuming a finished ladder — the card still shows the final state
     * for the attempt that ended it.
     */
    async _advanceExtendedTest(): Promise<void> {
        if (!this._extended) return;
        const actor = this.rollData.sourceActor;
        if (actor === null) return;

        // Roll key identifies WHICH test is accumulating. Fall back to a shared
        // bucket rather than dropping the attempt when the path has no key.
        const rollKey = typeof this.rollData.rollKey === 'string' && this.rollData.rollKey !== '' ? this.rollData.rollKey : 'unkeyed';

        // The ladder arithmetic is rules logic and lives in rolls/extended-test-data.ts;
        // this method owns only the actor I/O around it.
        const outcome = advanceExtendedTest(actor.getExtendedTest(rollKey), {
            threshold: this._extendedThreshold,
            success: this.rollData.success,
            dos: this.rollData.dos,
            rollKey,
        });

        if (outcome.nextState === null) {
            await actor.clearExtendedTest(rollKey);
        } else {
            await actor.setExtendedTest(rollKey, outcome.nextState);
        }

        // Flattened onto the ActionData so `postFlattenedInstanceToChat` surfaces it
        // at top level, which is where `simple-roll-chat.hbs` reads `extendedTest`.
        this.actionData.extendedTest = outcome.chatContext;
    }

    async _submitWeaponRoll(manualTotal: number | null): Promise<void> {
        if (!this._validateWeaponRoll()) return;
        const attack = this.#attackPlan();
        if (!(await this.#performChargeMove())) return;
        await this.#spendAttack(attack);

        if (manualTotal !== null) {
            await (this.rollData['finalize'] as () => Promise<void>)();
            this.rollData['isManualRoll'] = true;
            // Let the normal flow handle it - _calculateHit will check isManualRoll
            await this.actionData.performActionAndSendToChat();
        } else {
            // Target-only post
            await (this.rollData['finalize'] as () => Promise<void>)();
            this.rollData.isTargetOnly = true;
            this.rollData.render = '';
            this.rollData.template = this.actionData.template;
            await sendActionDataToChat(this.actionData);
        }
    }

    async _submitPsychicRoll(manualTotal: number | null): Promise<void> {
        if (manualTotal !== null) {
            await (this.rollData['finalize'] as () => Promise<void>)();
            this.rollData['isManualRoll'] = true;
            await this.actionData.performActionAndSendToChat();
        } else {
            await (this.rollData['finalize'] as () => Promise<void>)();
            this.rollData.isTargetOnly = true;
            this.rollData.render = '';
            this.rollData.template = this.actionData.template;
            await sendActionDataToChat(this.actionData);
        }
    }

    async _submitForceFieldRoll(manualTotal: number | null): Promise<void> {
        if (!this._validateForceFieldRoll()) return;
        const rd = this.rollData;

        if (manualTotal !== null) {
            // Manual roll - compute results without finalize() (which calls roll1d100)
            // rd.roll is already set by _submitToChat() as a fake Roll object
            const rollTotal = (rd.roll as Roll).total ?? 0;
            // The same resolution the digital roll makes (#645): protection rating and overload band.
            (rd as { resolve?: (total: number) => void }).resolve?.(rollTotal);
            rd['isManualRoll'] = true;
        } else {
            // Target-only - no roll, no finalize
            rd.isTargetOnly = true;
        }

        await this.actionData.performActionAndSendToChat();
    }

    _validateWeaponRoll(): boolean {
        // #804, RAW (operator: strict): an engaged attacker fires only a Pistol-class
        // weapon, and in Deathwatch makes melee attacks only.
        const refusal = this._rangedRefusal();
        if (refusal !== null) {
            ui.notifications.warn(game.i18n.localize(refusal === 'pistol-only' ? 'WH40K.Roll.Engagement.PistolOnly' : 'WH40K.Roll.Engagement.MeleeOnly'));
            return false;
        }
        if (this.rollData['fireRate'] === 0) {
            ui.notifications.warn(game.i18n.localize('WH40K.Roll.NotEnoughAmmo'));
            return false;
        }
        if (!game.user.isGM && !this.#attackPlan().affordable) {
            ui.notifications.warn(t('WH40K.Combat.NotEnoughActions'));
            return false;
        }
        return true;
    }

    _validateForceFieldRoll(): boolean {
        const ff = this.rollData['forceField'] as { system?: { state?: { activated?: boolean; overloaded?: boolean } } } | null | undefined;
        if (ff?.system?.state?.activated !== true) {
            ui.notifications.warn(game.i18n.localize('WH40K.Roll.ForceFieldNotActivated'));
            return false;
        }
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- ff is cast as (obj | null | undefined); optional chains guard against null/absent forceField at runtime
        if (ff?.system?.state?.overloaded === true) {
            ui.notifications.warn(game.i18n.localize('WH40K.Roll.ForceFieldOverloaded'));
            return false;
        }
        return true;
    }
}

/* -------------------------------------------- */
/*  Helper Function                             */
/* -------------------------------------------- */

/**
 * Open a unified roll dialog, or roll its defaults when the action skips the prompt.
 * @param {ActionData} actionData  Any ActionData subclass.
 */
export function prepareUnifiedRoll(actionData: ActionData): void {
    const prompt = new UnifiedRollDialog(actionData);
    if (actionData.skipPrompt !== null) {
        void prompt.rollUnprompted().finally(actionData.skipPrompt);
        return;
    }
    void prompt.render({ force: true });
}
