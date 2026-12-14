/**
 * @file Structured weapon-quality mechanical payload shape (#303).
 *
 * The shape of the `mechanics` field on the weaponQuality DataModel
 * (`weapon-quality.ts`). It lives in this dependency-free leaf module so both the
 * DataModel (data layer) and the boot-index resolver (`rules/weapon-quality-payloads.ts`)
 * can import the type without forming an import cycle through the rules → data → rules
 * edge that `data/item/weapon-quality.ts` already participates in via `ItemDataModel`.
 *
 * Every field is optional/sentinel — a given quality only sets the keys its rule
 * uses; the rest stay at their "absent" default (`null` / `false` / `''`).
 */

import type { HitTestData } from '../../rules/hit-test.ts';

/**
 * Where an area template's size comes from: the weapon's range (Spray's cone runs out
 * to the weapon's range), the quality's `(X)` level (Blast (X) is X metres), or a dice
 * formula the book prints (`sizeFormula`: a smokescreen 3d10 metres across).
 */
export const WEAPON_QUALITY_TEMPLATE_DISTANCE_SOURCES = ['', 'range', 'level', 'formula'] as const;
/** Whether an area's size is its radius (Blast) or its diameter (a smokescreen "metres across", #758). */
export const WEAPON_QUALITY_TEMPLATE_MEASURES = ['', 'radius', 'diameter'] as const;

/** Where an area template sits: on the firer (Spray's cone) or the point of impact (Blast). */
export const WEAPON_QUALITY_TEMPLATE_ANCHORS = ['', 'firer', 'impact'] as const;

/**
 * What an area does to each creature inside it: they test to avoid one hit (`avoid`,
 * Spray), or they are hit (`hit`, Blast). Blank for a template that only marks ground
 * (Smoke).
 */
export const WEAPON_QUALITY_TEMPLATE_RESOLUTIONS = ['', 'avoid', 'hit'] as const;

/**
 * Area-template payload (Blast / Smoke / Spray, #599). Everything the attack flow needs
 * to place the template and resolve the creatures inside it is content data here, so
 * the engine never name-matches a quality (Direction #7).
 */
export interface WeaponQualityTemplate {
    /** `cone`, `sphere` (drawn as a circle), or a non-targeting shape such as `concealment-cloud`. */
    shape: string;
    /** Cone opening in degrees (30 for Spray). */
    angle: number | null;
    distanceSource: (typeof WEAPON_QUALITY_TEMPLATE_DISTANCE_SOURCES)[number];
    anchor: (typeof WEAPON_QUALITY_TEMPLATE_ANCHORS)[number];
    resolution: (typeof WEAPON_QUALITY_TEMPLATE_RESOLUTIONS)[number];
    /** Difficulty modifier of the avoidance test (Challenging = 0). */
    avoidModifier: number | null;
    /** Bonus to the avoidance test when the wielder lacks the weapon's training. */
    avoidUntrainedBonus: number | null;
    /** Bonus to the avoidance test when the weapon is Heavy and fired unbraced. */
    avoidUnbracedHeavyBonus: number | null;
    /** Hit location every hit from the area strikes (`body` for Spray), or blank to roll it. */
    hitLocation: string;
    /** The area blocks sight through it (a smokescreen, #758). */
    blocksSight: boolean;
    /** The size as a dice formula in metres, for `distanceSource: 'formula'` (`3d10`). */
    sizeFormula: string;
    /** Whether the size is the area's radius or its diameter; blank reads as radius. */
    measure: (typeof WEAPON_QUALITY_TEMPLATE_MEASURES)[number];
    /** How many rounds the area lasts, as a dice formula (`1d10+10`); blank lasts until removed. */
    duration: string;
}

/**
 * Die-level operation kinds a quality may declare (#303).
 *
 * - `keepHighest` — append `extraDice` dice to each damage Die term and keep the
 *   ORIGINAL number of dice, highest first (Tearing: "roll one extra die, discard
 *   the lowest").
 * - `floor` — a die rolling below the threshold counts as the threshold (Proven (X)).
 * - `cap` — a die rolling above the threshold counts as the threshold (Primitive (X)).
 */
export const WEAPON_QUALITY_DIE_OP_KINDS = ['keepHighest', 'floor', 'cap'] as const;

/** {@link WEAPON_QUALITY_DIE_OP_KINDS} as a union — the schema's `choices` and the type share one source. */
export type WeaponQualityDieOpKind = (typeof WEAPON_QUALITY_DIE_OP_KINDS)[number];

/**
 * When a die operation runs relative to `Roll#evaluate()`.
 *
 * - `preEvaluate` — term surgery on the unevaluated Roll (the only phase in which
 *   the dice pool itself can still be changed).
 * - `postEvaluate` — a per-die adjustment against already-rolled results, emitted as
 *   a signed delta into the hit's modifier map so the chat card keeps its provenance.
 */
export const WEAPON_QUALITY_DIE_OP_PHASES = ['preEvaluate', 'postEvaluate'] as const;

/** {@link WEAPON_QUALITY_DIE_OP_PHASES} as a union — the schema's `choices` and the type share one source. */
export type WeaponQualityDieOpPhase = (typeof WEAPON_QUALITY_DIE_OP_PHASES)[number];

/**
 * One structured die operation on the damage roll (#303). Declared as content on the
 * weaponQuality compendium document so the engine never name-matches `'Tearing'` /
 * `'Proven'` / `'Primitive'` in `src/` (Direction #7).
 */
export interface WeaponQualityDieOp {
    op: WeaponQualityDieOpKind;
    phase: WeaponQualityDieOpPhase;
    /** `keepHighest` only: how many extra dice to append to each damage Die term. */
    extraDice: number | null;
    /** `floor` / `cap`: the fixed threshold, used when `usesLevel` is false. */
    threshold: number | null;
    /** `floor` / `cap`: take the threshold from the quality's `(X)` level instead of `threshold`. */
    usesLevel: boolean;
    /** Modifier-map key the resulting adjustment accumulates under; defaults to the quality identifier when blank. */
    modifierKey: string;
}

/** Range-banded damage/penetration deltas (Scatter). */
interface WeaponQualityRangeBands {
    pointBlank: number | null;
    shortRange: number | null;
    standardRange: number | null;
    longRange: number | null;
    extremeRange: number | null;
}

/**
 * Structured mechanical payload for a weapon quality (#303). Lives on the
 * compendium document so quality mechanics + effect text are content data, not
 * an in-`src/` registry (Direction #7). The boot-time index in
 * `module/rules/weapon-quality-payloads.ts` reads these off the packs and the
 * resolvers consume them by identifier.
 */
export interface WeaponQualityMechanics {
    type: string;
    /**
     * The attacker opts into this quality per attack rather than it being always
     * on (Maximal: a firing option chosen shot by shot). A weapon carrying a
     * selectable quality offers it as a toggle in the roll dialog, and the quality
     * reaches the roll's attack specials only when the attacker chose it for that
     * roll. Content-declared, so the engine never name-matches which qualities
     * are optional (Direction #7).
     */
    selectable: boolean;
    /**
     * The attack makes no attack roll (Spray: no Ballistic Skill test). The card then
     * states the area's mechanic instead of a roll, target and degrees (#600).
     */
    noAttackRoll: boolean;
    /**
     * Effects a {@link selectable} quality applies while the attacker has chosen it
     * for the attack — Maximal: +10 m range, 3 rounds per shot, +2 to Blast, and in
     * Deathwatch the Overheats quality. Per line, since the books differ.
     * `chosenRangeBonus` adds metres, `chosenAmmoMultiplier` multiplies rounds per
     * shot, `chosenBlastBonus` raises an existing Blast rating, and
     * `chosenAddedQualities` lists quality ids that join the attack.
     */
    chosenRangeBonus: number | null;
    chosenAmmoMultiplier: number | null;
    chosenBlastBonus: number | null;
    chosenAddedQualities: string[];
    aimBonus: number | null;
    parryBonus: number | null;
    enemyParryPenalty: number | null;
    parryPenalty: number | null;
    attackBonus: number | null;
    rfThreshold: number | null;
    razorSharpDoubleOnDoS: number | null;
    haywireRadiusPerLevel: number | null;
    maximalPenetrationBonus: number | null;
    cannotParry: boolean;
    cannotBeParried: boolean;
    requiresPsyker: boolean;
    requiresEldar: boolean;
    bonusVsDaemons: boolean;
    ignoresNonWardedArmor: boolean;
    cancelsAim: boolean;
    bonusHitOnTwoDoS: boolean;
    doublesAdditionalHits: boolean;
    reliable: boolean;
    unreliable: boolean;
    /**
     * The weapon is destroyed on an unmodified 00 (a `rollTotal` of 100) attack
     * roll — it falls apart. Enforced in `rolls/action-data.ts` via the pure
     * `rules/weapon-destroy.ts` helper, which sets `system.state.broken`
     * (cleared by the Repair action). Content-declared (Scavenged); the engine
     * never name-matches the quality in `src/` (Direction #7).
     */
    destroyOnCriticalFail: boolean;
    ignoresDaemonResistance: boolean;
    powerFieldDestroysOnParry: boolean;
    overheats: boolean;
    recharge: boolean;
    triggersRecharge: boolean;
    cripplingPenaltyPerActionVariable: boolean;
    gravitonAddsArmourAsDamage: boolean;
    allowsIndirectFire: boolean;
    indirectPenaltyVariable: boolean;
    corrosiveArmourDice: string;
    maximalDamageDice: string;
    sprayAvoidanceCharacteristic: string;
    /**
     * The tests a hit with this quality demands of its target (#769): Toxic's Toughness
     * test or extra damage, Concussive's Toughness test or Stunned and its Prone when the
     * damage beat the Strength Bonus, Snare's Agility test. Empty for a quality that asks
     * nothing of its target. Stored on each line's quality doc as `system.hitTests`, not in
     * the shared `mechanics`; the payload index joins the line's own tests in here.
     */
    hitTests: HitTestData[];
    template: WeaponQualityTemplate;
    rangeBands: WeaponQualityRangeBands;
    /**
     * Die-level operations this quality applies to the damage roll (#303). Empty for
     * every quality that does not touch the dice pool.
     */
    dieOps: WeaponQualityDieOp[];
}
