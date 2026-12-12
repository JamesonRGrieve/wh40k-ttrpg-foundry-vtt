/**
 * @file Type definitions for the game system configuration hierarchy.
 * All WH40K RPG game lines share these interfaces.
 */

import type { FactionFieldView } from '../../rules/faction-ref.ts';

/**
 * Canonical game system identifiers, in display order — the single source of
 * truth for "all seven systems". {@link GameSystemId} is derived from this tuple
 * so a new system is added in exactly one place and the homologation sweeps in
 * tests (`it.each(ALL_SYSTEM_IDS)`) can never silently omit one.
 */
export const ALL_SYSTEM_IDS = ['rt', 'dh1', 'dh2', 'bc', 'ow', 'dw', 'im'] as const;

/** Canonical game system identifier. */
export type GameSystemId = (typeof ALL_SYSTEM_IDS)[number];

/** Skill rank definition for display and computation */
export interface SkillRankDef {
    /** 1-based ordinal (1 = first rank, 4 = highest for DH2e/BC/OW) */
    level: number;
    /** Data field key for backward compat: 'trained', 'plus10', 'plus20', 'plus30' */
    key: string;
    /** Langpack key for the short display label ('T', '+10', 'Kn', 'Tr', …). Localize via `getLocalizedSkillRanks()`. */
    label: string;
    /** Langpack key for the full rank name ('Trained', 'Known', 'Experienced', …). */
    tooltip: string;
    /** Test bonus at this rank: 0, 10, 20, 30 */
    bonus: number;
}

/** Characteristic advancement tier definition */
export interface CharacteristicTierDef {
    /** Tier key: 'simple', 'intermediate', 'trained', 'proficient', 'expert' */
    key: string;
    /** Localization key for display */
    label: string;
}

/** Origin path step definition */
export interface OriginStepDef {
    /** Step key: 'homeWorld', 'birthright', 'race', 'regiment', etc. */
    key: string;
    /** Origin path data model step field value (same as key) */
    step: string;
    /** FontAwesome icon class */
    icon: string;
    /** Localization key suffix for description */
    descKey: string;
    /** 1-based display order in the builder */
    stepIndex: number;
}

/** An origin-path grant field that only some lines print (shown on the origin sheet only where declared). */
export type OriginGrantField = 'fateThreshold' | 'blessedByEmperor';

/** Full origin step configuration for a game system */
export interface OriginStepConfig {
    coreSteps: OriginStepDef[];
    optionalStep: OriginStepDef | null;
    /**
     * Other `system.step` values this line's origin documents carry outside the
     * builder's core flow (DH2 divinations, OW regiment-creation steps, …), so the
     * origin sheet's step select offers every step the line's packs use.
     */
    additionalSteps?: string[];
    /** The line-specific grant fields this line's origins carry (Fate threshold, the Emperor's Blessing). */
    grantFields?: OriginGrantField[];
    /**
     * Optional starting-gear step. The packs the builder reads for origins and for
     * this step are the ones whose manifest flags rank them for the line (`line-packs.ts`).
     */
    equipmentStep?: OriginStepDef | null;
}

/**
 * The parts of the character (and NPC) sheet a line shows beyond the shared
 * sheet (#715). Templates gate on `capabilities.<flag>`, never on the line's id.
 */
export interface CharacterSheetCapabilities {
    /** The Influence / Requisition / Throne Gelt steppers, which the line's ruleset variant shapes. */
    readonly influenceResources: boolean;
    /** The party Subtlety pool and the subtlety adjusters behind it. */
    readonly subtletyPool: boolean;
    /** Shock and Pinning under Fatigue in the vitals. */
    readonly shockAndPinning: boolean;
    /** Daemonology rituals, for a character with Forbidden Lore (Daemonology). */
    readonly daemonologyRituals: boolean;
    /** Black Crusade's engine panels: psychic, rituals, gifts, supplements, Daemon Prince, alignment. */
    readonly blackCrusadePanels: boolean;
    /** Deathwatch's engine panels: Astartes, distinctions, ammo, cohesion, modes, renown, requisition, oaths, missions. */
    readonly deathwatchPanels: boolean;
    /** Only War's engine panels: regiment, craftsmanship, drawbacks, comrade, logistics, orders, mission gear, mounts. */
    readonly onlyWarPanels: boolean;
    /** Imperium Maledictum's NPC stat block. */
    readonly imperiumStatBlock: boolean;
    /** The Dynasty tab: Profit Factor, acquisitions, endeavours and colonies. */
    readonly dynastyTab: boolean;
}

/** What a line's character creation offers beyond the shared builder flow (#715). */
export interface CreationCapabilities {
    /** The builder can walk the origin path backward as well as forward. */
    readonly directionToggle: boolean;
}

/** Result of computing an advancement cost */
export interface AdvanceCostResult {
    /** XP cost */
    cost: number;
    /** Tier key for display */
    tier: string;
    /** Resolved localized label (optional) */
    tierLabel?: string;
}

/** A single advance offering (skill, talent, or characteristic) */
export interface AdvanceOption {
    name: string;
    cost: number;
    type: 'skill' | 'talent';
    specialization?: string;
    /** How many times it may be taken (the books' "may be taken up to N times"); once when absent. */
    multiplier?: number;
    /** The player picks the specialisation when buying it; `specialization` is then the printed prompt ("Any One"). */
    chooseSpecialization?: boolean;
    /** A skill advance's rank: 1 trained, 2 +10, 3 +20, 4 +30 (1 when absent). */
    level?: number;
    prerequisites?: Prerequisite[];
    /** Set on an advance of a rank an Alternate Rank replaced: that rank. It is bought as an Elite Advance, with the GM's approval, at its listed cost plus the missed-rank surcharge. */
    missedRank?: number;
}

/**
 * Prerequisite structure.
 * - `characteristic`: `key` a characteristic, `value` its minimum total.
 * - `skill` / `talent` / `trait`: `key` the skill, talent or trait name (a DH1
 *   advance that needs Mechanicus Implants).
 * - `influence`: `value` the minimum Influence (`key` unused).
 * - `origin` / `notOrigin`: `key` the compendium UUID of an origin-path document
 *   (an elite advance, a background) the character must, or must not, own.
 * - `insanity` / `corruption`: `max` the most Insanity or Corruption Points the
 *   character may hold (`key` unused).
 */
export interface Prerequisite {
    type: 'characteristic' | 'skill' | 'talent' | 'trait' | 'influence' | 'psyRating' | 'origin' | 'notOrigin' | 'insanity' | 'corruption';
    key: string;
    value?: number;
    /** The highest value allowed, for a ceiling (`insanity`, `corruption`). */
    max?: number;
}

/** Chaos alignment values for Black Crusade */
export type ChaosAlignment = 'khorne' | 'nurgle' | 'slaanesh' | 'tzeentch' | 'unaligned';

/**
 * Per-system color tokens. Values are Tailwind palette names (e.g. `'bronze'`,
 * `'gold-raw'`, `'crimson'`, `'amber-700'`) — NOT raw hex strings — so the
 * `themeClassFor(role)` helper in `index.ts` can emit `tw-<utility>-<token>`
 * directly.
 *
 * Roles are intentionally semantic so templates ask for `'border'` or
 * `'accent'` rather than naming a specific color, and palette changes don't
 * require touching every template.
 */
export interface SystemTheme {
    /** Dominant brand color — header background, primary accents. */
    primary: string;
    /** Secondary accent — hover states, active indicators, callouts. */
    accent: string;
    /** The accent drawn on a light chat card: chat messages are parchment whatever
     *  the sheet theme, so a darker shade of {@link accent} (>=4.5:1 on parchment).
     *  Dark chat cards (`data-wh40k-surface="dark"`) keep {@link accent}. */
    chatAccent: string;
    /** Border / divider tint for shells, headers, tab strips. */
    border: string;
}

/** Roles a template can request from `themeClassFor`. */
export type SystemThemeRole = keyof SystemTheme;

/**
 * Which fatigue mechanic a game line uses (#114). The seven FFG/C7 lines split
 * three ways at RAW:
 *   - `halving`   — DH1/DH2: each characteristic whose bonus < fatigue level
 *                   counts as half value (round up); threshold TB+WPB; death at 2×.
 *   - `flat`      — RT/DW/OW/BC: a single flat penalty for *any* fatigue (extra
 *                   levels add nothing); threshold TB; no death.
 *   - `condition` — IM: a two-tier Fatigued Condition (Minor/Major), no levels.
 */
export type FatigueModel = 'halving' | 'flat' | 'condition';

/** How a line derives its fatigue threshold. `none` = no numeric threshold (IM). */
type FatigueThresholdFormula = 'tb' | 'tb+wpb' | 'none';

/** What happens to a character's fatigue level when they wake from fatigue-unconsciousness. */
type FatigueWakeBehavior = 'revert-to-tb' | 'drop-one-level' | 'none';

/**
 * The per-line fatigue rule set (#114). A game-system config returns its RAW
 * default via `getFatigueModel()`; the world "fatigue mode" setting can override
 * the active model to any of the three (so any table can run any mode).
 */
export interface FatigueModelDef {
    /** The effect mechanic. */
    model: FatigueModel;
    /** Threshold formula for unconsciousness / death. */
    threshold: FatigueThresholdFormula;
    /** Flat test penalty while fatigued (used by the `flat` model, e.g. -10). */
    flatPenalty: number;
    /** Whether exceeding 2× threshold kills the character (halving-model RAW). */
    deathAtDoubleThreshold: boolean;
    /** Fatigue level on waking from fatigue-unconsciousness. */
    wakeBehavior: FatigueWakeBehavior;
    /** Hours of continuous rest that clears ALL fatigue. */
    fullRecoveryHours: number;
}

/**
 * How a game line models an NPC's Disposition toward the player characters (#73).
 * The lines split three ways at RAW:
 *   - `characteristic` — DH2: an NPC characteristic on the 0–100
 *                        scale, tested with a d100 like any characteristic; how
 *                        Interaction skills move it comes from the NPC's Personality.
 *   - `ladder`         — DH1, RT, BC, DW,
 *                        OW: seven steps from Very Hard (−30) through
 *                        Indifferent to Easy (+30); the step sets the base
 *                        difficulty of Interaction tests and moves with their degrees.
 *   - `none`           — IM: no Disposition rule.
 */
type DispositionModel = 'characteristic' | 'ladder' | 'none';

/** The per-line Disposition rule set (#73), returned by a game-system config's `getDispositionModel()`. */
export interface DispositionModelDef {
    model: DispositionModel;
    /** Lowest value the scale holds. */
    min: number;
    /** Highest value the scale holds. */
    max: number;
    /** The value an NPC starts with when the GM has set none. */
    initial: number;
    /** Ladder only: the Interaction-test modifier each step from Indifferent is worth. */
    stepModifier: number;
    /** Ladder only: steps a successful Interaction test gains before its degrees of success. */
    successBaseSteps: number;
    /** Whether Disposition itself is tested (a d100 against the value). */
    testable: boolean;
}

/**
 * A canonical Fate Point spend option as surfaced by the Fate Uses reference
 * dialog. Each entry's `label` and `description` are localization keys under
 * the `WH40K.*` namespace, resolved by the dialog at render time.
 */
export interface FatePointUseDef {
    /** Stable internal key (e.g. 'reroll'). */
    key: string;
    /** Localization key for the short heading. */
    label: string;
    /** Localization key for the body description. */
    description: string;
    /** Optional FontAwesome icon class (e.g. 'fa-dice-d10'). */
    icon?: string;
    /**
     * Whether this use permanently burns a fate point (max decreases).
     * Burned uses get a distinct visual treatment in the dialog.
     */
    burn?: boolean;
}

/** An owned item, as far as the line configs read it. */
interface SystemConfigActorItem {
    readonly name: string;
    readonly isOriginPath: boolean;
    readonly system: object;
}

/**
 * The part of an actor the line configs read: the origin path, rank, aptitudes,
 * player name and owned origin-path items. Declared structurally, not as the
 * actor document class, so the configs stay out of the documents import graph.
 * `documents/base-actor.ts` reaches the configs back through the roll layer,
 * and naming it here put every config in that import cycle.
 */
export interface SystemConfigActor {
    readonly system: {
        bio?: { playerName?: string | undefined } | undefined;
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry DataModel `system.originPath` open sub-object, narrowed per key by the readers
        originPath?: Readonly<Record<string, unknown>> | undefined;
        // eslint-disable-next-line no-restricted-syntax -- boundary: only the character DataModels declare `rank`; the others carry it under their open index signature
        rank?: unknown;
        // eslint-disable-next-line no-restricted-syntax -- boundary: only the character DataModels declare `careerBranches`; the others carry it under their open index signature
        careerBranches?: unknown;
        // eslint-disable-next-line no-restricted-syntax -- boundary: only the character DataModels declare `alternativeCareers`; the others carry it under their open index signature
        alternativeCareers?: unknown;
        // eslint-disable-next-line no-restricted-syntax -- boundary: only the character DataModels declare `rankOverride`; the others carry it under their open index signature
        rankOverride?: unknown;
        experience?: { total?: number | undefined } | undefined;
        aptitudes?: Set<string> | string[] | undefined;
    };
    readonly items: { some: (predicate: (item: SystemConfigActorItem) => boolean) => boolean };
}

/** Sidebar header field row used by the player sheet identity panel. */
export interface SidebarHeaderField {
    label: string;
    name: string;
    type: 'text' | 'number' | 'select' | 'faction';
    value: string | number;
    /** A faction field's link view (#796); set for `type: 'faction'`. */
    faction?: FactionFieldView;
    placeholder?: string;
    options?: Record<string, string>;
    min?: number;
    max?: number;
    icon?: string;
    rowClass?: string;
    inputClass?: string;
    borderColor?: string;
    valueLabel?: string;
    valueClass?: string;
    valueColor?: string;
    /** Shown but not editable by this user (a GM-only field seen by a player). */
    disabled?: boolean;
}
