import type { AreaTemplateRef } from '../canvas/area-template-canvas.ts';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import type { WH40KItem } from '../documents/item.ts';
import { aimModifiers } from '../rules/aim.ts';
import { calculateAmmoAttackBonuses, calculateAmmoInformation } from '../rules/ammo.ts';
import {
    type AreaTargetResult,
    type AreaTemplateSpec,
    type AvoidanceWielder,
    attackHasNoAttackRoll,
    resolveAreaTemplate,
    resolveSmokeCloud,
    type SmokeCloudSpec,
} from '../rules/area-template.ts';
import { bridgeWeaponQualities, calculateAttackSpecialAttackBonuses, updateAttackSpecials } from '../rules/attack-specials.ts';
import type { BurstCapComponent } from '../rules/auto-fire.ts';
import type { AttackSpend } from '../rules/card-undo.ts';
import { CALLED_SHOT_ACTION, calculateCombatActionModifier, updateAvailableCombatActions } from '../rules/combat-actions.ts';
import { activeConditionMechanics, type ConditionBearer } from '../rules/condition-registry.ts';
import { WH40K } from '../rules/config.ts';
import type { DamageProfileContext, ResolvedDamageProfile } from '../rules/damage-profile.ts';
import { rollDifficulties } from '../rules/difficulties.ts';
import {
    buildCharBonus,
    collectDynamicComponents,
    type DynamicModifierContext,
    type DynamicModifierItemLike,
    type DynamicModifierSituation,
    ownsActivatableHook,
} from '../rules/dynamic-modifiers.ts';
import { canAttemptGrapple } from '../rules/grapple.ts';
import type { AllocationStrategy, AllocationTarget } from '../rules/hit-allocation.ts';
import type { OpposingTest } from '../rules/opposed-test.ts';
import { COMRADE_ORDER_BUCKET, sumComradeOrderComponents } from '../rules/ow-orders.ts';
import type { PinningCall } from '../rules/pinning.ts';
import { calculatePsychicPowerRange, calculateWeaponRange } from '../rules/range.ts';
import { actorEnvironmentContext, collectEnvironmentAttackModifiers, ENVIRONMENT_BUCKET, sumEnvironmentComponents } from '../rules/scene-environment.ts';
import { AIM_STATE, collectActorStates, collectTargetTags, rangeBandOf, type TargetTagSource } from '../rules/situation-tags.ts';
import { shouldSkipSelfTargetDefenderMods } from '../rules/target-situationals.ts';
import { targetSizeModifier } from '../rules/target-size.ts';
import {
    collectTargetedConditionModifiers,
    sumTargetedComponents,
    TARGET_CONDITION_BUCKET,
    type TargetedAttackContext,
    type TargetedConditionComponent,
} from '../rules/targeted-conditions.ts';
import { resolveCalledShotSubstitution, type SubstitutionItemLike, type SubstitutionSkills } from '../rules/test-substitution.ts';
import { unnaturalDegrees } from '../rules/unnatural-characteristic.ts';
import { incomingVehicleModifiers, VEHICLE_TRAIT_BUCKET } from '../rules/vehicle-damage.ts';
import { calculateWeaponModifiersAttackBonuses, updateWeaponModifiers } from '../rules/weapon-modifiers.ts';
import { checkWeaponTraining, getWeaponTrainingModifier } from '../rules/weapon-training.ts';
import type { WH40KBaseActorDocument, WH40KPsy } from '../types/global.d.ts';
import type { I18nKey } from '../types/i18n-keys.d.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { aggregateModifierTotal, aggregateRollTarget } from './aggregate-target.ts';
import { comradeOrderModifiersFor } from './comrade-order-modifiers.ts';
import type { HitCeilingCard } from './hit-ceiling.ts';
import {
    type PassiveBaseComponent,
    passiveCombatModifiers,
    type PassiveModifierRow,
    selectPassiveModifierRows,
    skillFatigueRows,
    splitPassiveBase,
} from './passive-modifiers.ts';
import { actorGameSystemId, type DegreesMethod, printedDegreesFromCount } from './roll-helpers.ts';
import type { RollKeepMode } from './roll-keep.ts';
import type { VehicleTargetProfile } from './vehicle-strike.ts';

// Re-exported for existing consumers (chat-card cap surfacing, tests) that
// import the cap primitives from this module. The canonical definitions now
// live in `aggregate-target.ts` alongside the pure target-sum helpers.
export { clampModifierToCap, ROLL_MODIFIER_CAP } from './aggregate-target.ts';

/**
 * One provenance-bearing component of a roll's target-number formula. The chat
 * card renders `base ± each component = target`, each row hoverable to its
 * `source` (the talent / quality / action / difficulty band / manual entry it
 * came from). Built at commit by {@link RollData.buildModifierSources}; the sum
 * of every component's `value` equals `modifierTotal` (before the ±60 cap).
 */
export interface RollModifierComponent {
    /** Stable id (a bucket key like `situational`, or a named modifier / source key). */
    key: string;
    /** Localised label for the card row. */
    label: string;
    /** Signed contribution to the target number. */
    value: number;
    /** Provenance — where the modifier came from (shown in the hover tooltip). */
    source: string;
    /**
     * Pre-serialised `wh40k-tooltip` "modifier" payload
     * (`{title, sources:[{name, value}]}`) for the hoverable card row. Built by
     * {@link RollData.buildModifierSources}; the template emits it verbatim as
     * `data-wh40k-tooltip-data`. Optional on hand-built (dialog) components until
     * the builder attaches it.
     */
    tooltipData?: string;
}

/**
 * Localisation suffix (`WH40K.Roll.Modifier.<suffix>`) for each known named /
 * bucket modifier key the target number is summed from. Keys absent here fall
 * back to a title-cased display of the key itself (attack-special / weapon-mod
 * names, which are already their own provenance). Lumped buckets
 * (`situational`, `combat-situational`, `difficulty`) are expanded into their
 * individual sourced parts via {@link RollData.expandedBuckets} instead.
 */
const MODIFIER_KEY_META: Record<string, string> = {
    'modifier': 'Manual',
    'assistance': 'Assistance',
    'aim': 'Aim',
    'range': 'Range',
    'attack': 'WeaponAttack',
    'weapon-training': 'WeaponTraining',
    'target-size': 'TargetSize',
    'combat-action': 'CombatAction',
    'psy-mode': 'PsyMode',
    'difficulty': 'Difficulty',
    'situational': 'Situational',
    'combat-situational': 'CombatSituational',
    'corruption-track': 'CorruptionTrack',
    'craftsmanship-repair': 'CraftsmanshipRepair',
    'xenos-lore': 'XenosLore',
    'xenos-repair': 'XenosRepair',
    'xenos-lore-insight': 'XenosLoreInsight',
    'modification-availability': 'ModificationAvailability',
    'fatigue': 'Fatigue',
    'gang-up': 'GangUp',
    'try-again': 'TryAgain',
    'climb-surface': 'ClimbSurface',
    'useDifficulty': 'UseDifficulty',
    [TARGET_CONDITION_BUCKET]: 'TargetConditions',
};

/** The localiser surface the roll data reads; absent under unit tests. */
type RuntimeI18n = { localize?: (key: string) => string; format?: (key: string, data: Record<string, string>) => string };

/** `game.i18n` when booted. Roll data is also built under unit tests, where `game` is absent. */
function runtimeI18n(): RuntimeI18n | undefined {
    // eslint-disable-next-line no-restricted-syntax -- boundary: `game` is the Foundry runtime global; roll data also runs under unit tests where it is absent, so it is read defensively
    return (globalThis as { game?: { i18n?: RuntimeI18n } }).game?.i18n;
}

/**
 * Path B: the modifiers a TARGET's active conditions impose on an attack
 * (`system.targeted` on each condition document, resolved for the target's
 * line), filtered to melee / ranged and the range band. Empty with no target, and
 * for a homebrew self-target (#393), where defender modifiers do not apply to
 * oneself.
 * @param {(ConditionBearer & {id?: string | null}) | null} target  The attack's target.
 * @param {string | null} sourceActorId  The attacker's id.
 * @param {boolean} homebrewSelfTargeting  Whether the homebrew self-target rule is on.
 * @param {TargetedAttackContext} attack  The attack.
 * @returns {TargetedConditionComponent[]}  One sourced component per applicable entry.
 */
export function collectTargetConditionRows(
    target: (ConditionBearer & { id?: string | null }) | null,
    sourceActorId: string | null,
    homebrewSelfTargeting: boolean,
    attack: TargetedAttackContext,
): TargetedConditionComponent[] {
    if (target === null) return [];
    if (shouldSkipSelfTargetDefenderMods(homebrewSelfTargeting, target.id ?? null, sourceActorId)) return [];
    return collectTargetedConditionModifiers(activeConditionMechanics(target), attack);
}

/** Title-case a raw modifier key for display (`combat-action` → `Combat Action`). */
function prettyModifierKey(key: string): string {
    return key
        .toLowerCase()
        .split(/[-_ ]+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

/**
 * The provenance-bearing components a modifier record sums to (#489): one row per
 * non-zero modifier, lumped buckets replaced by their sourced `expandedBuckets`
 * parts (a summed `SITUATIONAL +30` renders as its "+10 Aim / +20 Deadeye / …"
 * parts). Named keys resolve a localised label via {@link MODIFIER_KEY_META},
 * falling back to a title-cased display. Each row carries its hover payload in the
 * shared wh40k-tooltip "modifier" shape.
 *
 * The ONE builder both the chat card ({@link RollData.buildModifierSources}) and
 * the roll dialog's target breakdown read, so a component on the card is a row
 * in the dialog too. Content-agnostic: no modifier value is invented here; the
 * returned objects are fresh, so the caller's `expandedBuckets` arrays are never
 * mutated.
 * @param modifiers        The modifier record the target is summed from.
 * @param expandedBuckets  Sourced parts of lumped buckets, keyed by bucket.
 */
export function buildModifierComponents(
    modifiers: Readonly<Record<string, number>>,
    expandedBuckets: Readonly<Record<string, readonly RollModifierComponent[]>>,
): RollModifierComponent[] {
    const sources: RollModifierComponent[] = [];
    const i18n = runtimeI18n();
    for (const [key, value] of Object.entries(modifiers)) {
        if (!Number.isFinite(value) || value === 0) continue;
        const expansion = expandedBuckets[key];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.test.json (flag off, eslint's program) types expandedBuckets[key] as always present; tsconfig.json (flag on) types it `| undefined` and requires this guard
        if (expansion !== undefined && expansion.length > 0) {
            sources.push(...expansion);
            continue;
        }
        const suffix = MODIFIER_KEY_META[key];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.test.json (flag off) types MODIFIER_KEY_META[key] as always present; tsconfig.json (flag on) types it `| undefined` and requires this guard
        const label = suffix !== undefined ? i18n?.localize?.(`WH40K.Roll.ModifierSource.${suffix}`) ?? prettyModifierKey(key) : prettyModifierKey(key);
        sources.push({ key, label, value, source: label });
    }
    return sources.map((c) => ({
        ...c,
        tooltipData: JSON.stringify({ title: c.label, sources: [{ name: c.source, value: c.value }] }),
    }));
}

/** How the attack card's subtitle lists its qualities and mods: "Balanced, Tearing" (#698). */
const EFFECT_LIST_SEPARATOR = ', ';

/**
 * Base class for all roll-related data
 */
export class RollData {
    difficulties: Record<string, string> = rollDifficulties();
    aims: Record<string, string> = aimModifiers();
    lasModes: string[] = (WH40K['combat'] as { las_fire_modes?: string[] }).las_fire_modes ?? [];

    // Chat Controls
    ignoreModifiers: boolean = false;
    ignoreDegrees: boolean = false;
    ignoreSuccess: boolean = false;
    ignoreControls: boolean = false;
    ignoreDamage: boolean = false;

    sourceActor: WH40KBaseActor | null = null;
    targetActor: WH40KBaseActor | null = null;

    maxRange: number = 0;
    distance: number = 0;
    /** The attacker and target are engaged in melee with each other (#804): Point Blank's bonus then doesn't apply. */
    engagedWithTarget: boolean = false;
    rangeName: string = '';
    /**
     * The computed range bracket key (`pointBlank` / `short` / … / `melee`), as
     * opposed to the display `rangeName`. Written by `rules/range.ts` and read by
     * the dynamic-modifier situation builders, which slug it into `rangeBand`.
     * Declared here rather than only assigned through a cast, so the readers can
     * see it without one.
     */
    rangeBracket: string = '';
    rangeBonus: number = 0;

    // eslint-disable-next-line no-restricted-syntax -- boundary: combat action info populated by per-system rule modules
    combatActionInformation: Record<string, unknown> = {};
    // eslint-disable-next-line no-restricted-syntax -- boundary: actions populated by per-system rule modules
    actions: Record<string, unknown> = {};
    action: string = '';

    baseTarget: number = 0;
    baseChar: string = '';
    /**
     * Provenance label for the base row of the card's target formula when the
     * base is not the default (a test substituted for another — Field
     * Vivisection's Medicae for WS/BS). Empty → the card's generic "Base".
     */
    baseLabel: string = '';
    /**
     * The base target's own value, without the passive bonuses folded into it, and
     * those bonuses as sourced rows: the card prints "Base 35 / Superior Chirurgeon
     * +20" rather than "Base 55" (#781). Set at commit by {@link buildModifierSources}.
     */
    baseOwnTarget: number = 0;
    basePassive: PassiveBaseComponent[] = [];
    /**
     * The skill a test rolled, for a test titled after something else (a vehicle's
     * trait test, #677): "Operate (Surface), untrained". Shown as the dialog's and
     * card's subtitle in place of `type`, which stays the field the dialog logic
     * reads. Empty → the subtitle is `type`.
     */
    testedSkill: string = '';
    /**
     * The characteristic key (`'ballisticSkill'`, `'weaponSkill'`, …) the base
     * target was read from, when a roll has no `rollKey` of its own (a weapon
     * attack). Lets the dialog show the passive modifiers baked into that base.
     */
    baseCharacteristicKey: string = '';

    // Unified-roll metadata (set by `WH40KBaseActor._buildSimpleSkillRoll`): the
    // displayed roll category ('Characteristic' | 'Skill' | 'Attack' | …) and the
    // underlying stat key ('willpower' | 'awareness' | …). Read by the situational-
    // modifier and re-roll-variant collectors to scope options to this test.
    type: string = '';
    rollKey: string = '';
    /**
     * The selected test variant (`Visual`, `Auditory`, …; `''` = none), set by the
     * roll dialog. A condition whose `system.autoFail` names it fails the test.
     */
    testVariant: string = '';
    /**
     * Roll-twice-keep-one mode chosen in the roll dialog (rolls/roll-keep.ts);
     * honoured only while the `roll-keep-modes` world setting is on.
     */
    keepMode: RollKeepMode = 'normal';
    /** Card line for a keep-mode roll ("Advantage: rolled 34 and 71, kept 34"); '' for a normal roll. */
    keepModeNote: string = '';
    /**
     * True when fatigue slows this task instead of halving its characteristic
     * (#772: halving model, narrative time). The card notes it takes twice as long.
     */
    fatigueSlowed: boolean = false;

    /** The characteristic picked in the dialog in place of the skill's own (#61); '' = the skill's own. */
    characteristicOverride: string = '';
    /**
     * True when this attack's target bears a `helplessTarget` condition: the hit
     * was automatic and damage is rolled twice and added. Set at resolution
     * by `ActionData.applyConditionOutcomeRules`, read by the damage roll.
     */
    targetHelpless: boolean = false;

    isOpposed: boolean = false;
    opposedTarget: number = 0;
    opposedChar: string = '';
    opposedSuccess: boolean = false;
    opposedDof: number = 0;
    opposedDos: number = 0;
    opposedRoll: Roll | null = null;
    /** Winner's degrees of victory from the opposed resolution (#449); consumers scale on it. */
    opposedMargin: number = 0;
    /**
     * The test the chosen opponent resists a plain skill or characteristic test with,
     * when the roller made it an opposed test (#787); null for an unopposed test.
     * The opponent rolls it on a prompt rather than this client rolling it for them.
     */
    opposedTest: OpposingTest | null = null;

    baseAim: number = 0;
    modifiers: Record<string, number> = {
        difficulty: 0,
        modifier: 0,
        aim: 0,
    };
    specialModifiers: Record<string, number> = {};

    /**
     * Data-driven to-hit modifiers (#519), keyed by each hook's label so each lands
     * on the roll card named and attributed rather than as an unexplained total.
     *
     * Cached rather than recomputed where the modifiers are assembled: a hook's
     * magnitude may be a dice formula needing `await roll.evaluate()`, while the
     * weapon path's assembler runs on every render to refresh `displayTarget` and
     * must stay synchronous. {@link applyDynamicAttackModifiers} fills this during
     * `finalize()`.
     *
     * On the base class so weapon AND psychic attacks both get it — scoping it to
     * the weapon subclass would have left psychic rolls silently unmodified, which
     * is the same shape as the defect this fixes.
     */
    dynamicAttackModifiers: Record<string, number> = {};
    modifierTotal: number = 0;
    /** The un-clamped sum of modifiers (un-capped). Equals `modifierTotal`
     *  except when the ±60 cap fired, in which case this exposes what the
     *  raw accumulator would have been so chat cards can surface "cap
     *  absorbed X" to the GM (DH2 rules). */
    rawModifierTotal: number = 0;
    /** True when the ±60 cap clamped `rawModifierTotal` down to
     *  `modifierTotal`. The chat-card layer reads this to render a
     *  visual indicator. */
    modifierCapFired: boolean = false;
    /**
     * Per-component derivation of the target number, with provenance, for the
     * transparency readout on the chat card. Built at commit by
     * {@link buildModifierSources}; the component `value`s sum to
     * `rawModifierTotal`. Empty until the roll is committed.
     */
    modifierSources: RollModifierComponent[] = [];
    /**
     * Sourced expansions for lumped modifier buckets (`situational`,
     * `combat-situational`, `difficulty`), stashed by the roll dialog so
     * {@link buildModifierSources} replaces the bucket total with its individual
     * provenance-bearing parts. A bucket absent here renders as a single row.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: dialog-populated provenance map keyed by modifier bucket; values sum to the bucket total
    expandedBuckets: Record<string, RollModifierComponent[]> = {};
    hasEyeOfVengeanceAvailable: boolean = false;
    eyeOfVengeance: boolean = false;

    attackSpecials: { name: string }[] = [];
    roll: Roll | null = null;
    render: string | null = null;
    previousRolls: Roll[] = [];
    automatic: boolean = false;
    success: boolean = false;
    dos: number = 0;
    dof: number = 0;
    /**
     * Human-readable derivation of the degrees-of-success/failure result for the
     * chat-card transparency readout — `N DoS = 1 + degree (roll R vs target T)`.
     * Built centrally in `ActionData._calculateHit` where the degrees method and
     * numbers are known; empty until the roll resolves.
     */
    resultFormula: string = '';
    /**
     * The degrees method the roll resolved under (#335), stamped where `dos` / `dof`
     * are computed. `dos` / `dof` are the engine's normalised counts (base result
     * plus further degrees) that every degree-scaled rule reads; the card prints
     * {@link printedDegrees}, which under Gen 1 drops the base degree.
     */
    degreesMethod: DegreesMethod = 'gen2';

    // For name getter compatibility
    weapon?: WH40KItem;
    power?: WH40KItem;

    isThrown?: boolean;
    /** Set when the dialog posts only the target, for a physical die: there is no result to read. */
    isTargetOnly?: boolean;

    // Set by WeaponRollData / PsychicRollData; read by ActionData.performActionAndSendToChat
    template?: string;

    get showDamage(): boolean {
        // eslint-disable-next-line no-restricted-syntax -- isThrown is set externally on per-weapon basis; nullish coalesce is the read-time default
        return this.success || (this.isThrown ?? false);
    }

    reset(): void {
        this.automatic = false;
        this.success = false;
        this.opposedSuccess = false;
    }

    nameOverride?: string;
    get name(): string {
        if (this.nameOverride !== undefined && this.nameOverride !== '') return this.nameOverride;

        // eslint-disable-next-line no-restricted-syntax -- nameOverride is opt-in caller-supplied; nullish coalesce is the read-time default
        const actionItem = this.weapon ?? this.power;
        if (actionItem) return actionItem.name;

        return '';
    }

    /**
     * The rolling actor's game line (`dh2`, `rt`, …), scoping per-system content
     * lookups; undefined with no actor. A character carries its line as a schema
     * field; an NPC DataModel carries it only as a static on its class, so that is
     * read when the field is absent — otherwise every NPC roll fell back to DH2's
     * rules (degrees method, burst bonus, …).
     */
    get gameSystemId(): string | undefined {
        return actorGameSystemId(this.sourceActor);
    }

    /** The degrees the card prints (#335): Gen 1 lines have no base degree. */
    get printedDegrees(): { dos: number; dof: number } {
        return {
            dos: this.success ? printedDegreesFromCount(this.degreesMethod, this.dos) : 0,
            dof: this.success ? 0 : printedDegreesFromCount(this.degreesMethod, this.dof),
        };
    }

    get effectString(): string {
        // eslint-disable-next-line no-restricted-syntax -- power is set on PsychicRollData subclass; nullish coalesce is the read-time default
        const actionItem = this.weapon ?? this.power;
        if (actionItem === undefined) return '';

        const str: string[] = [];

        const ammoName = (actionItem.system as { loadedAmmo?: { name: string } }).loadedAmmo?.name;
        if (ammoName !== undefined && ammoName !== '') {
            str.push(ammoName);
        }

        const specials = this.attackSpecials.map((s: { name: string }) => s.name).join(EFFECT_LIST_SEPARATOR);
        if (specials !== '') {
            str.push(specials);
        }

        // eslint-disable-next-line no-restricted-syntax -- structural cast to detect WeaponRollData via duck-typed method check
        const weaponRollData = this as unknown as WeaponRollData;
        if (typeof weaponRollData.hasWeaponModification === 'function') {
            const mods = weaponRollData.weaponModifications.map((m: { name: string }) => m.name).join(EFFECT_LIST_SEPARATOR);
            if (mods !== '') {
                str.push(mods);
            }
        }
        return str.join(' | ');
    }

    /** Floored at 0 like the Roll Test dialog's displayed target, so the dialog
     *  and the posted card never disagree on a negative sum; the card's
     *  breakdown says when the floor applied. */
    get modifiedTarget(): number {
        return Math.max(0, this.baseTarget + this.modifierTotal);
    }

    get activeModifiers(): Record<string, number> {
        const modifiers: Record<string, number> = {};
        for (const m of Object.keys(this.modifiers)) {
            try {
                const value = this.modifiers[m];
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: modifiers[m] may be undefined despite Record<string, number> type
                if (value !== undefined && value !== 0) {
                    modifiers[m.toUpperCase()] = value;
                }
            } catch (err) {
                game.wh40k.error('Error while calculate roll data modifiers:', err);
            }
        }
        return modifiers;
    }

    hasAttackSpecial(special: string): boolean {
        return !!this.attackSpecials.find((s) => s.name === special);
    }

    getAttackSpecial(special: string): { name: string } | undefined {
        return this.attackSpecials.find((s) => s.name === special);
    }

    /**
     * Bridge quality ids onto the attack's specials for this roll's game line — a
     * resolved damage profile's qualities (a range band's Felling and Blast, a mounted
     * weapon's Tearing, #608). A quality already present is not added twice.
     */
    addAttackQualities(qualityIds: readonly string[]): void {
        bridgeWeaponQualities(this.attackSpecials, qualityIds, new Set(), this.gameSystemId);
    }

    /**
     * Commit the modifier total: the ±60-capped sum of every committed modifier
     * (`modifierTotal`), the un-capped sum (`rawModifierTotal`), whether the cap
     * fired, and the per-component provenance list.
     *
     * Summed through the SAME pure aggregator as the dialog's live
     * `displayTarget`, so the shown and committed targets cannot drift. It used to
     * be summed by building a `0 + @key …` Roll formula, but Foundry resolves
     * `@` references only for `[-.\w]` keys: a modifier keyed by a multi-word or
     * bracketed label — a talent / item name such as `Battle Drill` or
     * `Hatred (Daemons)` — left an unresolvable term, the Roll threw, and the
     * swallowed error zeroed the WHOLE modifier total.
     */
    async calculateTotalModifiers(): Promise<void> {
        const { total, raw, capFired } = aggregateModifierTotal(this.modifiers);
        this.modifierTotal = total;
        this.rawModifierTotal = raw;
        this.modifierCapFired = capFired;
        this.buildModifierSources();
        this.fatigueSlowed = this.sourceActor?.isTaskSlowedByFatigue(this.testedCharacteristicKey()) === true;
        return Promise.resolve();
    }

    /**
     * The characteristic this test calls on (#772): a weapon attack's base
     * characteristic, a characteristic test's own key, or a skill's governing
     * characteristic, or the one picked in its place (#61). '' when none is known.
     */
    testedCharacteristicKey(): string {
        if (this.characteristicOverride !== '') return this.characteristicOverride;
        if (this.baseCharacteristicKey !== '') return this.baseCharacteristicKey;
        if (this.type === 'Characteristic') return this.rollKey;
        if (this.type !== 'Skill' || this.sourceActor === null) return '';
        return this.sourceActor.skillCharacteristicKey(this.rollKey);
    }

    /** The further degrees a successful test gains from an Unnatural Characteristic rated by addition (DH2 / BC / OW). */
    unnaturalDegrees(): number {
        const key = this.testedCharacteristicKey();
        const characteristics = this.sourceActor?.characteristics as Record<string, { unnaturalAdded?: number | undefined } | undefined> | undefined;
        return key === '' ? 0 : unnaturalDegrees(characteristics?.[key]?.unnaturalAdded);
    }

    /**
     * Build the provenance-bearing {@link modifierSources} component list from the
     * committed `modifiers` map: one row per non-zero modifier, lumped buckets
     * replaced by their {@link expandedBuckets} sub-components (so a summed
     * `SITUATIONAL +30` renders as its "+10 Aim / +20 Deadeye / …" parts). Named
     * keys resolve a localised label via {@link MODIFIER_KEY_META}, falling back
     * to a title-cased display. Content-agnostic: the labels/sources are UI chrome
     * (localised) or already-content strings carried on the expansions — no
     * modifier value is invented here. Purely additive to the total math.
     */
    buildModifierSources(): void {
        this.modifierSources = buildModifierComponents(this.modifiers, this.expandedBuckets);
        const split = splitPassiveBase(this.baseTarget, this.passiveBaseRows());
        this.baseOwnTarget = split.own;
        this.basePassive = split.components;
    }

    /** The always-on modifiers inside this roll's base (#484): the dialog and the card both list these rows. */
    passiveBaseRows(): PassiveModifierRow[] {
        const sources = this.sourceActor?.system.modifierSources;
        const rows = selectPassiveModifierRows(this.type, this.rollKey, sources, this.baseCharacteristicKey);
        if (this.type !== 'Skill' || this.rollKey === '' || sources?.characteristics === undefined) return rows;
        return [...rows, ...skillFatigueRows(this.testedCharacteristicKey(), sources)];
    }

    /**
     * The full modifier record the target is summed from at commit, given the
     * roll's modifiers (`this.modifiers` by default). A plain test commits its
     * modifiers as they are; an attack folds in its context-dependent bonuses (see
     * the subclass overrides). The roll dialog calls this with its own pending
     * modifiers merged in, so the target it shows is the one the card will commit
     * (#489). Pure with respect to `this.modifiers`.
     * @param modifiers  The modifiers to assemble from.
     */
    assembleFinalModifiers(modifiers: Readonly<Record<string, number>> = this.modifiers): Record<string, number> {
        return { ...modifiers };
    }

    /**
     * Set the transient `isSelected` roll-dialog marker on a weapon / power
     * item. The flag is not part of the shipped item schema, so it is written
     * through a structural cast — concentrated here so the cast lives once
     * rather than at every select / initialize site.
     */
    protected static setSelected(item: WH40KItem, value: boolean): void {
        (item as { isSelected?: boolean }).isSelected = value;
    }

    /**
     * Unselect every item except the one whose `id` matches, mark the match
     * selected, and return it (`undefined` when no id matches). Shared by
     * {@link WeaponRollData.selectWeapon} and {@link PsychicRollData.selectPower}.
     */
    protected selectFrom(items: WH40KItem[], id: string): WH40KItem | undefined {
        let found: WH40KItem | undefined;
        for (const item of items) {
            const isMatch = item.id === id;
            RollData.setSelected(item, isMatch);
            if (isMatch) found = item;
        }
        return found;
    }

    /**
     * Mark the first item selected and report whether the list holds more than
     * one entry (drives the weapon / power picker dropdown). Shared by both
     * subclasses' `initialize()`.
     */
    protected pickSelected(items: WH40KItem[]): { hasMultiple: boolean; first: WH40KItem | undefined } {
        const first = items[0];
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsconfig.test.json (flag off) sees items[0] as defined, tsconfig.json (flag on) types it `WH40KItem | undefined` and requires this guard
        if (first !== undefined) RollData.setSelected(first, true);
        return { hasMultiple: items.length > 1, first };
    }

    /**
     * The attacker's always-on to-hit modifiers from owned items' static
     * `modifiers.combat.attack` (Path A), one entry per item keyed by its name.
     *
     * Characteristic and skill modifiers are baked into the base target by
     * `creature.ts`, but a combat to-hit modifier has no base value to live in, so
     * every attack must add it explicitly — before this it was recorded in
     * `modifierSources.combat` and then read by nothing, so it never moved a roll.
     */
    passiveAttackModifiers(): Record<string, number> {
        return passiveCombatModifiers(this.sourceActor?.system.modifierSources, 'attack');
    }

    /**
     * Collect the attacker's `target: 'attack'` dynamic-modifier hooks into
     * {@link dynamicAttackModifiers} (#519).
     *
     * #518 made this channel's CONDITIONS reachable; this is the consumption half.
     * Before it, a hook such as "+10 to hit vs Daemons" matched its trigger
     * correctly and the resulting component was then dropped, because the only two
     * collectors filter to damage/penetration and critReduction respectively. The
     * hook data is authored on the item, so nothing here name-matches content
     * (Direction #7).
     *
     * `dos` is 0 by necessity: a to-hit modifier applies BEFORE the roll it
     * modifies, so it cannot scale by that roll's degrees of success without being
     * circular. A hook scaling by `dos` therefore contributes its base magnitude on
     * this channel — which is why `dos`-scaled hooks belong on the damage channel,
     * where the roll has already resolved.
     */
    async applyDynamicAttackModifiers(): Promise<void> {
        this.dynamicAttackModifiers = {};
        const sourceActor = this.sourceActor;
        const items = sourceActor?.items;
        if (sourceActor === null || items === undefined) return;

        const ctx: DynamicModifierContext = {
            charBonus: buildCharBonus(sourceActor),
            charTotal: {},
            dos: 0,
            pr: 0,
            cb: 0,
            level: 0,
            penetration: 0,
            armourPoints: 0,
        };
        // Narrowed to the tag-derivation read-surface, the same way `AttackDataLike`
        // types its own `targetActor` slot: the live Actor satisfies it structurally,
        // but its `system` union carries an index signature, so TypeScript cannot see
        // the optional slots without being told which surface is being read.
        const targetTags = collectTargetTags(this.targetActor as TargetTagSource | null);
        const states = collectActorStates(sourceActor);
        // A declared Aim is a roll option rather than a condition, so it is derived
        // here the same way the damage channel derives it — otherwise a hook keyed
        // on `aiming` would fire on damage but not on the to-hit test it modifies.
        if ((this.modifiers['aim'] ?? 0) > 0 && !states.includes(AIM_STATE)) states.push(AIM_STATE);
        // Weapon OR power, matching the damage channel's builder: a psychic attack
        // has no weapon, and treating "no weapon" as melee would fire every melee
        // hook on every psychic test. Widened to `| undefined` because this pass
        // also runs for skill and characteristic tests, where neither is set —
        // the declared types say otherwise, as the existing `if (this.weapon)`
        // guard elsewhere in this class already acknowledges.
        /* eslint-disable @typescript-eslint/no-unnecessary-condition, @typescript-eslint/no-unnecessary-boolean-literal-compare -- defensive: `weapon` and `power` are declared optional, but this project's non-strict config widens them to always-present, so the compiler reports these guards as redundant. They are not: this pass runs on every roll, including skill and characteristic tests where neither is set. The same acknowledgement is already made by the `if (this.weapon)` guard in `finalize()`. */
        // Read into locals first: `no-restricted-syntax` bans `??` directly on
        // `this.*` (it targets schema defaults), while `prefer-nullish-coalescing`
        // rejects the ternary that would avoid it. Coalescing two locals satisfies
        // both, and this is a choice between alternatives rather than a default.
        const weaponItem = this.weapon;
        const powerItem = this.power;
        const actionItem = weaponItem ?? powerItem;
        const isRanged = actionItem?.isRanged === true;
        const isMelee = actionItem?.isMelee === true;
        /* eslint-enable @typescript-eslint/no-unnecessary-condition, @typescript-eslint/no-unnecessary-boolean-literal-compare */
        const situation: DynamicModifierSituation = {
            isRanged,
            isMelee,
            action: this.action,
            rangeBand: rangeBandOf(this.rangeBracket),
            targetTags: targetTags.all,
            targetTagAxes: targetTags.byAxis,
            targetActorUuid: this.targetActor?.uuid ?? undefined,
            states,
        };

        const totals: Record<string, number> = {};
        for (const component of collectDynamicComponents(items as Iterable<DynamicModifierItemLike>, ctx, situation)) {
            if (component.side !== 'attacker' || component.target !== 'attack') continue;
            let value = component.value;
            if (component.valueFormula !== '') {
                const roll = new Roll(component.valueFormula, {});
                // eslint-disable-next-line no-await-in-loop -- sequential by design: each dice-valued hook rolls its own magnitude
                await roll.evaluate();
                value = roll.total ?? 0;
            }
            // Sum rather than overwrite: two hooks may share a label (the item name
            // when none is authored), and dropping one would silently under-modify.
            totals[component.label] = (totals[component.label] ?? 0) + value;
        }
        this.dynamicAttackModifiers = totals;
    }
}

/** The attacker surface a Called Shot substitution reads (a structural slice of the actor). */
interface CalledShotAttacker {
    readonly items: Iterable<SubstitutionItemLike>;
    readonly system: { readonly skills: SubstitutionSkills };
    getCharacteristicFuzzy: (key: string) => { readonly total: number } | undefined;
}

/** The weapon class whose unbraced fire grants an area's unbraced-Heavy avoidance bonus. */
const HEAVY_WEAPON_CLASS = 'heavy';
/** The actor state tag (a "Braced" status or effect) that marks a braced wielder. */
const BRACED_STATE = 'braced';

export class WeaponRollData extends RollData {
    weapons: WH40KItem[] = [];
    declare weapon: WH40KItem;
    weaponSelect: boolean = false;
    /** What this attack spent from the attacker's turn, for its card's Undo; null out of combat or out of turn. */
    attackSpent: AttackSpend | null = null;

    weaponModifications: { name: string }[] = [];
    isCalledShot: boolean = false;
    calledShotLocation: string | undefined;
    /**
     * Cover armour-point bonus applied to the target at the hit location,
     * collected from active "Cover" situational modifiers in the roll dialog.
     * Read by `AssignDamageData.update()` after location lookup so the
     * armour total includes cover before AP / TB reduction.
     */
    coverAP: number = 0;
    usesAmmo: boolean = false;
    ammoText: string = '';
    ammoPerShot: number = 1;
    /**
     * Ceiling on hits this attack may score — the mode's rate of fire under the
     * line's burst rule (#607: total vs extra hits, and whether Storm doubles it).
     * Distinct from {@link shotsFired}, which is the ammunition.
     */
    fireRate: number = 1;
    /** Rounds/charges that actually leave the weapon — Storm-doubled, clip-clamped. */
    shotsFired: number = 1;
    /** The parts {@link fireRate} is built from under the line's burst rule (#607); empty for a non-burst action. */
    burstCapComponents: readonly BurstCapComponent[] = [];
    /** The hit ceiling as hoverable card rows, localized at commit (#607); null for a non-burst action. */
    hitCeiling: HitCeilingCard | null = null;
    /**
     * How a burst's extra hits are spread (#513). `'original'` keeps everything on
     * the declared target — the single-target default.
     */
    hitAllocation: AllocationStrategy = 'original';
    /**
     * Targets the extra hits may be moved onto, already filtered for RAW's two-metre
     * radius and not-harder-to-hit constraint by whoever populates it.
     */
    spreadTargets: AllocationTarget[] = [];
    /**
     * The vehicles this attack can strike (content#28), keyed by actor UUID: the
     * declared target when it is a craft, and each craft under an area template.
     * Built where the tokens are in hand, so the hit pipeline stays position-free.
     */
    vehicleTargets: Record<string, VehicleTargetProfile> = {};
    /**
     * The location the attack card names when the declared target is a vehicle
     * (#682), a langpack key from the vehicle resolver; '' for any other target,
     * whose card names its creature hit location.
     */
    vehicleHitLocation: I18nKey | '' = '';
    /**
     * The declared target rides in the open on a vehicle and can be singled out only
     * by a Called Shot (Open-Topped, DH2) — except a Bike's rider in
     * melee. Null when the target is not aboard one.
     */
    crewTarget: { vehicleName: string; riderTargetableInMelee: boolean } | null = null;
    ammoUsed: number = 0;
    weaponModifiers: Record<string, number> = {};

    /**
     * Two-Weapon Fighting's resolved per-hand penalties (#517), set by
     * `calculateCombatActionModifier` when that action is selected.
     *
     * `mainPenalty` is already applied to this roll via `modifiers['combat-action']`.
     * `offPenalty` is carried, not applied: it belongs to the errata's Free-Action
     * follow-up with the other weapon, which is a separate attack the player
     * declares. Surfacing it means the off-hand figure is visible rather than
     * something the table has to recompute by hand.
     */
    twoWeaponPlan: { isMelee: boolean; mainPenalty: number; offPenalty: number } | null = null;

    /**
     * Live aggregate test target shown at the top of the attack dialog:
     * base characteristic + every active modifier (weapon, training, combat
     * action, difficulty, aim, range, attack-mode, …) with the ±60 cap applied.
     * Recomputed on every `update()` so changing any modifier moves the number,
     * and equal to `modifiedTarget` once `finalize()` commits the roll (#382).
     */
    displayTarget: number = 0;

    canAim: boolean = true;
    isKnockDown: boolean = false;
    isFeint: boolean = false;
    isStun: boolean = false;
    /** Opposed melee manoeuvres routed through the #449 engine (#450). */
    isManoeuvre: boolean = false;
    isDisarm: boolean = false;
    /** The attacker asked to grapple instead of dealing damage (the attack dialog's Grapple toggle, #450). */
    grappleAttempt: boolean = false;
    /** The attack is a grapple attempt (#450): asked for, and allowed (`canAttemptGrapple`). No damage; a hit not evaded starts a grapple. */
    isGrappleAttempt: boolean = false;
    override isThrown: boolean = false;
    /**
     * The area template one of the attack's qualities declares (Spray's cone, Blast's
     * circle), resolved from the quality data on every `update()` (#599). Null for an
     * ordinary single-target attack.
     */
    areaTemplate: AreaTemplateSpec | null = null;
    /** The smokescreen one of the attack's qualities throws up (Smoke, #758), or null. */
    smokeCloud: SmokeCloudSpec | null = null;
    /** A quality removes the attack roll (Spray: no BS test, #600). */
    noAttackRoll: boolean = false;
    /** The placed template for this attack, set when the attack resolves. */
    areaTemplateRef: AreaTemplateRef | null = null;
    /** The card's plain statement of the area's mechanic, in place of a roll readout. */
    areaStatement: string = '';
    /** The creatures caught in the template once it is resolved. */
    areaResults: AreaTargetResult[] = [];
    /** The creatures this attack calls on to test Pinning (Suppressing Fire's arc, an Overwatch shot's target). */
    pinningTests: PinningCall[] = [];
    isLasWeapon: boolean = false;
    lasMode: string = 'Standard';
    /**
     * Base ids of the selectable qualities (`mechanics.selectable`, e.g. Maximal)
     * the attacker opted into for this attack in the roll dialog. A selectable
     * quality the weapon carries reaches {@link attackSpecials} only when listed here.
     */
    selectedQualities: string[] = [];
    /**
     * The selectable qualities actually in play on this attack — the opted-in ones
     * the active weapon carries in its current mode. Recomputed by
     * `updateAttackSpecials`; rendered on the chat card as the attacker's choices.
     */
    chosenQualities: string[] = [];

    override template: string;

    constructor() {
        super();
        this.template = 'systems/wh40k-rpg/templates/chat/action-roll-chat.hbs';
    }

    /**
     * The weapon deals no damage (#601): the attack applies its qualities only, and
     * neither this card nor the area results card offers a damage roll. Read live,
     * so a chambered round or an active firing mode with its own dice is honoured.
     */
    get noDamage(): boolean {
        return (this.weapon.system as { dealsDamage?: boolean }).dealsDamage === false;
    }

    override get showDamage(): boolean {
        return !this.noDamage && super.showDamage;
    }

    /**
     * The wielder's state an area's avoidance bonuses read (#599): whether they have
     * the weapon's training, and whether the weapon is Heavy and fired without the
     * wielder being braced.
     */
    areaAvoidanceWielder(): AvoidanceWielder {
        const actor = this.sourceActor;
        const trained = actor === null ? true : checkWeaponTraining(actor, this.weapon).trained;
        const isHeavy = (this.weapon.system as { class?: string }).class === HEAVY_WEAPON_CLASS;
        return { trained, heavyUnbraced: isHeavy && !collectActorStates(actor).includes(BRACED_STATE) };
    }

    /**
     * A range band's or a mounted weapon's qualities belong to the attack (#608): a
     * Conversion Beamer fired beyond Short Range is a Blast (2) weapon, so its area
     * template must see Blast before the attack resolves. A table weapon's result is
     * not known until its damage is drawn, so it adds nothing here.
     */
    bridgeContextualDamageQualities(): void {
        const system = this.weapon.system as { resolveContextualDamage?: (context: DamageProfileContext) => ResolvedDamageProfile | null };
        const profile = system.resolveContextualDamage?.({ distance: this.distance, tableDraw: null }) ?? null;
        if (profile !== null) this.addAttackQualities(profile.qualities);
    }

    /** Which special melee manoeuvre the attack is, and what that suppresses on the card. */
    private resolveManoeuvreFlags(): void {
        this.isStun = this.action === 'Stun';
        this.isFeint = this.action === 'Feint';
        this.isKnockDown = this.action === 'Knock Down';
        this.isManoeuvre = this.action === 'Manoeuvre';
        this.isDisarm = this.action === 'Disarm';
        // A grapple attempt deals no damage: its hit starts a grapple (DH2). It is an unarmed
        // Standard Attack or Charge, so a Charge keeps its bonus; it keeps its controls — the
        // card's Begin Grapple — and its evasion window.
        this.isGrappleAttempt = this.grappleAttempt && this.canGrapple;

        this.ignoreControls = this.isFeint || this.isStun || this.isKnockDown || this.isManoeuvre || this.isDisarm;
        this.ignoreDamage = this.isStun || this.isFeint || this.isKnockDown || this.isManoeuvre || this.isDisarm || this.isGrappleAttempt;
        // #450: Manoeuvre and Disarm are opposed vs the target's Weapon Skill, like
        // Feint; Knock-Down opposes Strength. All resolve through the #449 engine.
        this.isOpposed = this.isKnockDown || this.isFeint || this.isManoeuvre || this.isDisarm;
    }

    /** The weapon is the bearer's bare hands (its content-declared `unarmed` flag), so this is an unarmed attack. */
    get isUnarmedAttack(): boolean {
        return (this.weapon.system as { unarmed?: boolean }).unarmed === true;
    }

    /** This attack may be made as a grapple attempt (#450): an unarmed Standard Attack or Charge. */
    get canGrapple(): boolean {
        return canAttemptGrapple(this.action, this.isUnarmedAttack);
    }

    hasWeaponModification(special: string): boolean {
        return !!this.weaponModifications.find((s) => s.name === special);
    }

    getWeaponModification(special: string): { name: string } | undefined {
        return this.weaponModifications.find((s) => s.name === special);
    }

    update(): void {
        const weaponSystem = this.weapon.system as { attackBonus?: number; type?: string; usesAmmo?: boolean };
        if (weaponSystem.attackBonus !== undefined && weaponSystem.attackBonus !== 0) {
            this.modifiers['attack'] = weaponSystem.attackBonus;
        }

        // Check weapon training
        if (this.sourceActor) {
            const trainingModifier = getWeaponTrainingModifier(this.sourceActor, this.weapon);
            if (trainingModifier !== 0) {
                this.modifiers['weapon-training'] = trainingModifier;
            }
        }

        this.canAim = this.action !== 'All Out Attack';
        this.isLasWeapon = weaponSystem.type === 'Las';
        this.resolveManoeuvreFlags();
        this.isThrown = (this.weapon as { isThrown?: boolean }).isThrown ?? false;

        if (this.isOpposed && this.targetActor) {
            const targetActor = this.targetActor;
            if (this.isKnockDown) {
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: characteristics index may be undefined at runtime
                this.opposedTarget = targetActor.characteristics['strength']?.total ?? 0;
                this.opposedChar = 'S';
            } else {
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: characteristics index may be undefined at runtime
                this.opposedTarget = targetActor.characteristics['weaponSkill']?.total ?? 0;
                this.opposedChar = 'WS';
            }
        }

        updateWeaponModifiers(this);
        updateAttackSpecials(this);
        this.bridgeContextualDamageQualities();
        updateAvailableCombatActions(this);
        this.requireCrewCalledShot();
        calculateCombatActionModifier(this);
        this.usesAmmo = weaponSystem.usesAmmo === true;
        // Resolved for EVERY weapon: a burst's hit ceiling is a property of its rate
        // of fire, not of ammunition (#512, #607) — only the clip arithmetic is
        // skipped for a weapon that consumes none.
        calculateAmmoInformation(this as Parameters<typeof calculateAmmoInformation>[0]);
        calculateWeaponRange(this);

        // The area and no-roll flags read the attack specials and the range, so they
        // resolve only after both are current (#600: reading them earlier saw the
        // previous update's — or on the first update, an empty — special list, so a
        // Spray card printed a roll, a target and degrees).
        this.areaTemplate = resolveAreaTemplate(this.attackSpecials, this.maxRange, this.gameSystemId);
        this.smokeCloud = resolveSmokeCloud(this.attackSpecials, this.gameSystemId);
        this.noAttackRoll = attackHasNoAttackRoll(this.attackSpecials, this.gameSystemId);
        this.ignoreModifiers = this.noAttackRoll || this.isStun;
        this.ignoreDegrees = this.noAttackRoll || this.isStun;
        this.ignoreSuccess = this.noAttackRoll;

        this.applyTargetConditionModifiers();
        this.updateBaseTarget();
        this.applyEnvironmentModifiers();
        this.applyComradeOrderModifiers();
        this.applyTargetVehicleModifiers();

        // Refresh the displayed aggregate target so the top number reflects
        // every active modifier on every render / form change (#382). Uses the
        // same modifier assembly the committed roll runs in `finalize()`, so the
        // displayed value matches `modifiedTarget` exactly.
        this.displayTarget = aggregateRollTarget(this.baseTarget, this.assembleFinalModifiers());
    }

    /**
     * Set the target-size modifier from the current target's size. Runs on open and
     * again whenever the dialog's target changes, so retargeting never keeps the
     * previous target's size. An unknown or non-numeric size leaves it unset.
     */
    applyTargetSize(): void {
        delete this.modifiers['target-size'];
        const size = (this.targetActor?.system as { size?: string | number } | undefined)?.size;
        if (size === undefined || size === '' || size === 0) return;
        const parsed = Number.parseInt(size.toString(), 10);
        if (Number.isNaN(parsed)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Warning.TargetSizeNotANumber'));
            return;
        }
        this.modifiers['target-size'] = targetSizeModifier(parsed);
    }

    initialize(): void {
        this.baseTarget = 0;
        this.modifiers['attack'] = 0;
        this.modifiers['combat-action'] = 0;
        this.modifiers['difficulty'] = 0;
        this.modifiers['aim'] = 0;
        this.modifiers['modifier'] = 0;

        this.applyTargetSize();

        // Eye of Vengeance availability — discovered from the talent's activatable
        // dynamicModifiers hook (Direction #7), not a `hasTalent('Eye of Vengeance')`
        // name match. The fate check remains: activating it costs a Fate point.
        const sourceActor = this.sourceActor;
        const sourceActorSystem = sourceActor?.system as { fate?: { value: number } } | undefined;
        if (
            sourceActor != null &&
            ownsActivatableHook(sourceActor.items as Iterable<DynamicModifierItemLike>, 'eyeOfVengeance') &&
            sourceActorSystem?.fate !== undefined &&
            sourceActorSystem.fate.value > 0
        ) {
            this.hasEyeOfVengeanceAvailable = true;
        }

        const { hasMultiple, first } = this.pickSelected(this.weapons);
        this.weaponSelect = hasMultiple;
        if (first === undefined) return;
        this.weapon = first;
    }

    /**
     * Path B: collect the TARGET's condition modifiers for this attack and fold
     * them into the roll (see {@link collectTargetConditionRows} /
     * {@link foldTargetConditionComponents}).
     */
    applyTargetConditionModifiers(): void {
        const components = collectTargetConditionRows(this.targetActor, this.sourceActor?.id ?? null, WH40KSettings.isHomebrewSelfTargeting(), {
            isMelee: this.weapon.isMelee,
            isRanged: this.weapon.isRanged,
            rangeBand: this.rangeBracket === '' ? undefined : this.rangeBracket,
        });
        this.foldTargetConditionComponents(components);
    }

    /**
     * Fold target-condition components into the roll as ONE `target-conditions`
     * bucket whose sourced parts the chat card expands, so the aggregate sums (and
     * caps) through `aggregate-target.ts` like every other modifier and each
     * condition is a hoverable, provenance-bearing row.
     * @param {TargetedConditionComponent[]} components  The collected components.
     */
    foldTargetConditionComponents(components: readonly TargetedConditionComponent[]): void {
        const i18n = runtimeI18n();
        this.modifiers[TARGET_CONDITION_BUCKET] = sumTargetedComponents(components);
        this.expandedBuckets[TARGET_CONDITION_BUCKET] = components.map((component) => ({
            ...component,
            source: i18n?.format?.('WH40K.Roll.ModifierSource.TargetCondition', { condition: component.source }) ?? component.source,
        }));
    }

    /**
     * Path B: the scene environment's modifiers to this attack (#604) — harsh
     * weather or unnatural conditions make a WS or BS attack test Hard (−20). Folded
     * as ONE `environment` bucket whose sourced rows the card expands. Reads the
     * base characteristic, so it runs after {@link updateBaseTarget}: a Knock Down
     * (a Strength test) is not a WS / BS attack test and takes no penalty.
     */
    applyEnvironmentModifiers(): void {
        const { env, line } = actorEnvironmentContext(this.sourceActor);
        const isWeaponAttack = this.baseCharacteristicKey === 'weaponSkill' || this.baseCharacteristicKey === 'ballisticSkill';
        const i18n = runtimeI18n();
        const components = collectEnvironmentAttackModifiers(env, line, { isWeaponAttack }, (key) => i18n?.localize?.(key) ?? key);
        this.modifiers[ENVIRONMENT_BUCKET] = sumEnvironmentComponents(components);
        this.expandedBuckets[ENVIRONMENT_BUCKET] = components;
    }

    /**
     * Path B: the attacker's Comrade Orders in force this Turn on the test's
     * characteristic (#152; Ranged Volley's "+5 to all Ballistics Skill Tests this
     * Turn", OW), folded as ONE `comrade-orders` bucket whose sourced
     * rows the card expands. Reads the base characteristic, so it runs after
     * {@link updateBaseTarget}.
     */
    applyComradeOrderModifiers(): void {
        const components = comradeOrderModifiersFor(this.sourceActor, this.baseCharacteristicKey);
        this.modifiers[COMRADE_ORDER_BUCKET] = sumComradeOrderComponents(components);
        this.expandedBuckets[COMRADE_ORDER_BUCKET] = components;
    }

    /**
     * Path B: what the target vehicle's traits impose on an attack against it
     * (content#28) — Holofield / Flyer / Feral Machine Spirit on shooting, Skimmer
     * on melee, and an Orbital Deployment's −30 while it is in flight — folded as
     * ONE `vehicle-traits` bucket whose rows name each trait. Each applies only
     * while its condition holds: the craft moved on its last turn, is airborne,
     * or can move (#678), as the attack path read them off the canvas.
     */
    applyTargetVehicleModifiers(): void {
        const targetUuid = this.targetActor?.uuid ?? null;
        const profile = targetUuid === null ? undefined : this.vehicleTargets[targetUuid];
        const i18n = runtimeI18n();
        const components: RollModifierComponent[] = (
            profile === undefined ? [] : incomingVehicleModifiers(profile.incomingToHit, this.weapon.isMelee, profile.motion)
        ).map((modifier) => ({
            key: `${VEHICLE_TRAIT_BUCKET}.${modifier.trait}`,
            label: modifier.trait,
            value: modifier.value,
            source: i18n?.format?.('WH40K.Vehicle.Attack.TraitSource', { trait: modifier.trait }) ?? modifier.trait,
        }));
        this.modifiers[VEHICLE_TRAIT_BUCKET] = components.reduce((sum, component) => sum + component.value, 0);
        this.expandedBuckets[VEHICLE_TRAIT_BUCKET] = components;
    }

    /**
     * Someone riding in the open on a vehicle can be singled out only by a Called
     * Shot (Open-Topped, DH2; OW), so an attack on them IS
     * one — unless it is a melee attack on a Bike's rider (DH2).
     */
    requireCrewCalledShot(): void {
        const crew = this.crewTarget;
        if (crew === null || (crew.riderTargetableInMelee && this.weapon.isMelee)) return;
        if (CALLED_SHOT_ACTION in this.actions) this.action = CALLED_SHOT_ACTION;
    }

    selectWeapon(weaponName: string): void {
        const found = this.selectFrom(this.weapons, weaponName);
        if (found !== undefined) this.weapon = found;
    }

    updateBaseTarget(): void {
        const sourceActor = this.sourceActor;
        if (!sourceActor) return;

        // `weapon.isRanged` is the document getter (mode-aware via effectiveClass);
        // the old `weapon.system.isRanged` read a field the DataModel never exposes,
        // so it always fell through to WS. A dual weapon's active mode now picks the
        // right characteristic (BS in a ranged mode, WS in a melee mode).
        if (this.weapon.isRanged) {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: characteristics index may be undefined at runtime
            this.baseTarget = sourceActor.characteristics['ballisticSkill']?.total ?? 0;
            this.baseChar = 'BS';
            this.baseCharacteristicKey = 'ballisticSkill';
        } else {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: characteristics index may be undefined at runtime
            this.baseTarget = sourceActor.characteristics['weaponSkill']?.total ?? 0;
            this.baseChar = 'WS';
            this.baseCharacteristicKey = 'weaponSkill';
        }

        if (this.action === 'Knock Down') {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess guard: characteristics index may be undefined at runtime
            this.baseTarget = sourceActor.characteristics['strength']?.total ?? 0;
            this.baseChar = 'S';
            this.baseCharacteristicKey = 'strength';
        }
        this.applyCalledShotSubstitution(
            {
                // The owned items as the substitution lookup reads them: name, specialization and modifier hooks.
                items: Array.from(sourceActor.items, (item) => ({ name: item.name, system: item.system as SubstitutionItemLike['system'] })),
                system: sourceActor.system,
                getCharacteristicFuzzy: (key) => sourceActor.getCharacteristicFuzzy(key),
            },
            this.targetActor as TargetTagSource | null,
            this.weapon.isRanged,
        );
    }

    /**
     * A Called Shot test substitution (Direction #7): an owned item whose
     * `modifiers.testSubstitutions` covers this attack — its kind, the target's
     * type tag, a specialist skill the attacker must know — makes the test the
     * substitute skill instead of WS / BS. The swap is labelled on the card's base
     * row with the skill, the replaced characteristic and the granting item.
     * @param {CalledShotAttacker} sourceActor  The attacker.
     * @param {TargetTagSource | null} target  The attack's target, if any.
     * @param {boolean} isRanged  Whether the attack is ranged (the active weapon mode).
     */
    applyCalledShotSubstitution(sourceActor: CalledShotAttacker, target: TargetTagSource | null, isRanged: boolean): void {
        this.baseLabel = '';
        const result = resolveCalledShotSubstitution(sourceActor.items, {
            isCalledShot: this.isCalledShot,
            isRanged,
            targetTags: collectTargetTags(target).byAxis.vsType,
            baseTarget: this.baseTarget,
            skills: sourceActor.system.skills,
            characteristicTotal: (key) => sourceActor.getCharacteristicFuzzy(key)?.total ?? 0,
        });
        if (result === null) return;
        this.baseTarget = result.target;
        // eslint-disable-next-line no-restricted-syntax -- boundary: the actor's skill map carries a display label the substitution surface does not type
        const skillLabel = (sourceActor.system.skills[result.skill] as { label?: string } | undefined)?.label ?? result.skill;
        this.baseLabel =
            runtimeI18n()?.format?.('WH40K.TestSubstitution.Base', { skill: skillLabel, characteristic: this.baseChar, source: result.source }) ??
            this.baseChar;
    }

    /**
     * Assemble the full modifier record the roll target is summed from: the
     * dialog-managed modifiers merged with the context-dependent attack bonuses
     * (ammo, attack specials, weapon modifications) and the range bonus, with
     * the Suppressing Fire override applied. Pure with respect to
     * `this.modifiers` — it reads but never reassigns it — so it can be called
     * every render to refresh `displayTarget` without disturbing the user's
     * selected modifier inputs. The attack-bonus calculators it invokes each
     * reset their own scratch map (`specialModifiers` / `weaponModifiers`)
     * before recomputing, so repeated calls are idempotent.
     * @param modifiers  The roll's modifiers to assemble from (`this.modifiers` by default).
     */
    override assembleFinalModifiers(modifiers: Readonly<Record<string, number>> = this.modifiers): Record<string, number> {
        calculateAmmoAttackBonuses(this as Parameters<typeof calculateAmmoAttackBonuses>[0]);
        calculateAttackSpecialAttackBonuses(this);
        calculateWeaponModifiersAttackBonuses(this);

        // Suppressing Fire ignores other modifiers
        if (this.action.includes('Suppressing Fire')) {
            return { attack: -20 };
        }

        return {
            ...modifiers,
            ...this.specialModifiers,
            ...this.weaponModifiers,
            ...this.dynamicAttackModifiers,
            ...this.passiveAttackModifiers(),
            range: this.rangeBonus,
        };
    }

    async finalize(): Promise<void> {
        // Before assembling: this resolves dice-valued magnitudes, which the
        // synchronous assembler cannot, and caches the result for it to merge.
        await this.applyDynamicAttackModifiers();
        this.modifiers = this.assembleFinalModifiers();

        // Unselect Weapon -- UI issues if it's selected on start
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition, @typescript-eslint/strict-boolean-expressions -- defensive: weapon may be unset before initialize() runs
        if (this.weapon) {
            RollData.setSelected(this.weapon, false);
        }

        await this.calculateTotalModifiers();
    }
}

/** The Focus Power test a psychic power declares (PsychicPowerData.focusPower). */
interface PsychicFocusPower {
    /** A skill key when the book prints a skill focus test (it wins over `characteristic`). */
    skill?: string;
    characteristic?: string;
    modifier?: number;
    opposed?: boolean;
    opposedCharacteristic?: string;
}

/** Actors with a skill table (acolytes) resolve a focus skill; others lack the method. */
interface FocusSkillResolver {
    getSkillFuzzy?: (skill: string) => { current: number; label?: string } | null | undefined;
}

export class PsychicRollData extends RollData {
    psychicPowers: WH40KItem[] = [];
    declare power: WH40KItem;
    powerSelect: boolean = false;
    hasFocus: boolean = false;

    hasDamage: boolean = false;

    maxPr: number = 0;
    pr: number = 0;

    override template: string;

    constructor() {
        super();
        this.template = 'systems/wh40k-rpg/templates/chat/action-roll-chat.hbs';
    }

    initialize(): void {
        if (!this.sourceActor) return;

        this.baseTarget = 0;
        this.modifiers['bonus'] = 0;
        this.modifiers['difficulty'] = 0;
        this.modifiers['modifier'] = 0;
        type ActorWithPsy = WH40KBaseActorDocument & { psy?: WH40KPsy };
        this.pr = (this.sourceActor as ActorWithPsy).psy?.rating ?? 0;
        this.hasFocus = (this.sourceActor as ActorWithPsy).psy?.['hasFocus'] === true;

        const { hasMultiple, first } = this.pickSelected(this.psychicPowers);
        this.powerSelect = hasMultiple;
        if (first === undefined) return;
        this.power = first;
        this.hasDamage = (this.power.system as { isAttack?: boolean }).isAttack === true;
    }

    selectPower(powerName: string): void {
        const found = this.selectFrom(this.psychicPowers, powerName);
        if (found !== undefined) this.power = found;
    }

    update(): void {
        if (!this.sourceActor) return;
        type ActorWithPsy = WH40KBaseActorDocument & { psy?: WH40KPsy };
        const sourceActor = this.sourceActor as ActorWithPsy;

        this.modifiers['bonus'] = 10 * Math.floor((sourceActor.psy?.rating ?? 0) - this.pr);
        this.modifiers['focus'] = this.hasFocus ? 10 : 0;
        const focusPower = (this.power.system as { focusPower?: PsychicFocusPower }).focusPower;
        // The Focus Power test's printed difficulty (e.g. Ordinary +10), authored on the power.
        this.modifiers['power'] = focusPower?.modifier ?? 0;
        this.hasDamage = (this.power.system as { isAttack?: boolean }).isAttack === true;

        // #451: a power flagged Opposed resolves as a contest against the target's
        // declared resist characteristic (focusPower.opposedCharacteristic, default
        // Willpower). Wiring isOpposed/opposedChar here routes the Focus Power roll
        // through the #449 engine (checkForOpposed → applyOpposedResult), so the victor
        // and degrees-of-victory (opposedMargin) are computed uniformly. The resist axis
        // is content-authored per power (mind → WP, body → Toughness, kinetic → Strength).
        if (focusPower?.opposed === true && this.targetActor !== null) {
            this.isOpposed = true;
            this.opposedChar =
                focusPower.opposedCharacteristic !== undefined && focusPower.opposedCharacteristic !== '' ? focusPower.opposedCharacteristic : 'willpower';
        }

        updateAttackSpecials(this);
        this.updateBaseTarget();
        calculatePsychicPowerRange(this);
    }

    /**
     * The Focus Power test's base: the psyker's focus characteristic as the power
     * declares it (`focusPower.characteristic`, Willpower by default). The opposed
     * side is wired in {@link update} from `focusPower.opposed`.
     */
    updateBaseTarget(): void {
        if (!this.sourceActor) return;
        const focusPower = (this.power.system as { focusPower?: PsychicFocusPower }).focusPower;

        // A focus test the book prints as a SKILL (Psyniscience, Awareness) rolls that skill.
        const skillKey = focusPower?.skill ?? '';
        if (skillKey !== '') {
            const skill = (this.sourceActor as FocusSkillResolver).getSkillFuzzy?.(skillKey);
            if (skill !== undefined && skill !== null) {
                this.baseTarget = skill.current;
                this.baseChar = skill.label ?? skillKey;
                return;
            }
        }

        const characteristic = focusPower?.characteristic ?? '';
        const key = characteristic !== '' ? characteristic : 'willpower';
        const actorCharacteristic = this.sourceActor.getCharacteristicFuzzy(key);
        if (actorCharacteristic !== undefined) {
            this.baseTarget = actorCharacteristic.total;
            this.baseChar = actorCharacteristic.short;
            return;
        }

        // A focus key that is no characteristic names a numeric actor stat the book
        // tests like one (BC's "Corruption Test" rolls against the Corruption total).
        const stat = (this.sourceActor.system as Partial<Record<string, number | object | string | boolean | null>>)[key];
        if (typeof stat === 'number') {
            this.baseTarget = stat;
            this.baseChar = game.i18n.localize(`WH40K.Resource.${key.charAt(0).toUpperCase()}${key.slice(1)}`);
        }
    }

    async finalize(): Promise<void> {
        // Psychic attacks take the same data-driven to-hit hooks as weapon attacks
        // (#519). Omitting them here would leave a hook like "+10 vs Daemons"
        // working on a bolter and silently doing nothing on a smite — the same
        // shape of invisible gap this channel was fixed for.
        await this.applyDynamicAttackModifiers();
        this.modifiers = this.assembleFinalModifiers();
        await this.calculateTotalModifiers();
    }

    /**
     * A psychic attack folds its attack specials, data-driven to-hit hooks and the
     * psyker's passive to-hit modifiers into the roll's modifiers. Shared by
     * {@link finalize} and the roll dialog's live target (#489).
     * @param modifiers  The roll's modifiers to assemble from (`this.modifiers` by default).
     */
    override assembleFinalModifiers(modifiers: Readonly<Record<string, number>> = this.modifiers): Record<string, number> {
        calculateAttackSpecialAttackBonuses(this);
        return { ...modifiers, ...this.specialModifiers, ...this.dynamicAttackModifiers, ...this.passiveAttackModifiers() };
    }
}
