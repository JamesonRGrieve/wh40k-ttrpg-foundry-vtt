import { HIT_TEST_CARD_FLAG, type HitTestActor, type HitTestContext, type HitTestIo, qualityHitTests, resolveHitTests } from '../actions/hit-test-actions.ts';
import { vehicleCombatRulesFor } from '../config/game-systems/index.ts';
import { SYSTEM_ID } from '../constants.ts';
import type { HordeTrait } from '../data/actor/mixins/horde-template.ts';
import { applyCriticalDamageConditions, type CriticalSideEffectReport } from '../rules/active-effects.ts';
import { activeBodyPlan, type BodyPlan, type BodyPlanHit, bodyPlanHit } from '../rules/body-plan.ts';
import { DAMAGE_UNDO_PATHS, snapshotForUndo, type UndoDoc, undoFlags, undoTargetAfter } from '../rules/card-undo.ts';
import {
    type CritMovement,
    type CritMovementButtonData,
    rollCritMovement,
    type ScatterDiagramPoint,
    scatterDiagramPoints,
    settleMovementRoll,
} from '../rules/crit-movement.ts';
import { classifyCriticalEffect, type CriticalDamageRecord, getCriticalDamageRecord, stripOuterParagraph } from '../rules/critical-damage.ts';
import { damageTypeDropdown, normalizeBodyPart } from '../rules/damage-type.ts';
import { type BreakCheck, magnitudeLossForHit, resolveBreakCheck } from '../rules/dw-horde-magnitude.ts';
import {
    ARMED_TEST_HOOKS_FLAG,
    armOnDamagedHooks,
    collectDynamicComponents,
    mergeArmedTestHooks,
    readArmedTestHooks,
    type DynamicModifierContext,
    type DynamicModifierItemLike,
    type DynamicModifierSituation,
} from '../rules/dynamic-modifiers.ts';
import { resolveHitLocationId } from '../rules/hit-locations.ts';
import { type HitQuality, hitTestIsResolvable } from '../rules/hit-test.ts';
import { type ActorStateSource, collectActorStates } from '../rules/situation-tags.ts';
import { isStructuredTime } from '../rules/structured-time.ts';
import { locationSoak, type SoakPart, type SoakSource, type TargetArmour } from '../rules/target-soak.ts';
import { isVehicleLocationId, resolveVehicleDamage, type VehicleArmourFacing, type VehicleLocationId } from '../rules/vehicle-damage.ts';
import type { WH40KBaseActorDocument } from '../types/global.d.ts';
import { actorGameSystemId, emitChatFromTemplate, postFlattenedInstanceToChat, roll1d100 } from './roll-helpers.ts';
import { cardLocaliser, type VehicleCardRow, type VehicleDamageApplied, vehicleAssignCardRows } from './vehicle-card-rows.ts';
import { type CriticalChartLookupFn, lookupCriticalChart, lookupVehicleCritical, packFolderId, type VehicleCritLookupFn } from './vehicle-critical-tables.ts';
import { readVehicleDurability, type VehicleDurability, type VehicleStrike, vehicleFuryResults } from './vehicle-strike.ts';
import { buildWoundTransition, prepareWoundTransitionTooltip, type WoundTransition } from './wound-transition.ts';

/**
 * Optional horde state surfaced by NPC actors carrying the HordeTemplate
 * mixin. When the target is a horde *and* its owning actor runs on the
 * DW game system, AssignDamageData routes the resolved hit through the
 * RAW "single hit removes 1 Magnitude" branch instead of wounds.
 */
interface ActorHordeState {
    enabled: boolean;
    magnitude: { current: number; max: number };
    /** Trait identifiers (Fearless / Disciplined / …) governing break-check behaviour. */
    traits?: readonly string[];
}

const ASSIGN_DAMAGE_TEMPLATE = 'systems/wh40k-rpg/templates/chat/assign-damage-chat.hbs';

/** The actor flag marking that it has been attacked this round (Good armour's first-attack AP). */
const HIT_THIS_ROUND_FLAG = 'hitThisRound';

/** Minimal actor shape needed for damage assignment. Exported for tests. */
export interface ActorLike extends ActorStateSource {
    system: {
        /** A PC's per-location armour or an NPC's armour block, read through {@link locationSoak}. */
        armour: TargetArmour;
        /** An NPC's Toughness Bonus (Unnatural Toughness folded in) is read from here. */
        characteristics?: SoakSource['characteristics'];
        // `max` is on the DataModel schema for both tracks; this local view
        // simply hadn't declared it. Needed for the "/ 12" context in the
        // applied-damage hover (#504) — optional because a track without a
        // maximum is legal, not because it might be missing from the schema.
        wounds: { value: number; critical: number; max?: number | undefined };
        fatigue: { value: number; max?: number | undefined };
        /** Active game-system id from the DataModel (`'dw'`, `'dh2'`, …). */
        gameSystem?: string;
        /** Optional horde state (set on NPC DataModels via the mixin). */
        horde?: ActorHordeState;
        /** Optional homebrew body plan (#791): renamed or lacking hit locations. */
        bodyPlan?: BodyPlan;
    };
    hasTalent: (name: string) => boolean;
    /** The document's UUID and name: the GM's Move button on a crit that throws it finds its token by them (#767). */
    uuid?: string;
    name?: string;
    /** The Foundry document id — matched against the combat's current combatant for turn-bound hooks. */
    id?: string | null;
    /** Where the actor was imported from (its compendium UUID), which picks its book's printing of a critical chart. */
    _stats?: { compendiumSource?: string | null } | undefined;
    /** Owned items, walked for defender-side dynamic modifier hooks (e.g. crit reduction). */
    items?: Iterable<DynamicModifierItemLike>;
    /** Foundry `Actor#getFlag`, read for the hooks already armed by an earlier `onDamaged` trigger. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor.getFlag returns an untyped flag value; readArmedTestHooks validates it
    getFlag?: (scope: string, key: string) => unknown;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor.update accepts arbitrary update data; return type is unknown
    update: (data: Record<string, unknown>) => Promise<unknown>;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor.createEmbeddedDocuments return type is unknown
    createEmbeddedDocuments: (type: string, data: Record<string, unknown>[]) => Promise<unknown>;
}

/** The critical chart the first of `items` to name one names (a trait's `criticalChart`), or ''. */
export function criticalChartOf(items: Iterable<{ readonly system: object }>): string {
    for (const item of items) {
        const { system } = item;
        if ('criticalChart' in system && typeof system.criticalChart === 'string' && system.criticalChart !== '') return system.criticalChart;
    }
    return '';
}

/** The compendium a `Compendium.<pack id>.<Document>.<id>` UUID lives in (`<package>.<pack>`), or '' for any other UUID. */
function packOfUuid(uuid: string): string {
    const parts = uuid.split('.');
    return parts[0] === 'Compendium' && parts.length >= 5 ? `${parts[1]}.${parts[2]}` : '';
}

/** Minimal hit shape needed for damage assignment. */
interface HitLike {
    location: string;
    damageType: string;
    totalDamage: number;
    totalPenetration: number;
    totalFatigue: number;
    /** Cover AP added at the hit location (from active Cover situational modifiers). */
    coverAP?: number;
    /**
     * Number of Righteous Fury triggers on the damage roll. When > 0 and
     * defences fully absorbed the hit (reducedDamage ≤ 0), RAW applies 1
     * point of unarmoured damage anyway (core rules).
     */
    righteousFuryCount?: number;
    /**
     * Whether the source weapon has Explosive (X). When the target is a
     * DW horde, RAW gives +1 Magnitude loss per hit ("Weapons that
     * inflict Explosive Damage … count as having inflicted one
     * additional Hit", DW rules).
     */
    isExplosive?: boolean;
    /** The source weapon ignores this location's armour and cover (Warp Weapon vs unwarded armour, #414). */
    armourIgnored?: boolean;
    /** Where the hit struck a vehicle (content#28); null / absent for any other target. */
    vehicleStrike?: VehicleStrike | null;
    /** The degrees of success the attack scored: a test may scale with them (DW Concussive, #769). */
    dos?: number;
    /** The damage ignores the target's Toughness Bonus (a failed Toxic test's extra damage, #769). */
    toughnessIgnored?: boolean;
    /** The attack's qualities and the attacker's line: the tests the hit demands of its target (#769). */
    qualities?: readonly HitQuality[];
    weaponLine?: string;
    /** The attacker: a crit that throws the target away from the attack reads its position (#767). */
    attackerUuid?: string;
}

/** How a Critical Effect moves the target (#767), as the card states it and its Move button carries it. */
export interface CriticalMovementView extends CritMovementButtonData {
    /** The card's statement: how far, and which way. */
    text: string;
    /** The scatter diagram's points for a random direction; empty for a move straight away. */
    diagram: ScatterDiagramPoint[];
    /** The diagram's accessible name. */
    diagramLabel: string;
}

/** Radius of the card's scatter diagram, in SVG units. */
const SCATTER_DIAGRAM_RADIUS = 34;

/** Roll a movement's distance in metres. */
async function rollDistance(formula: string): Promise<number> {
    const roll = await new Roll(formula).evaluate();
    return roll.total;
}

export class AssignDamageData {
    actor: ActorLike;
    hit: HitLike;
    damageType = damageTypeDropdown();
    ignoreArmour = false;

    armour = 0;
    /** Cover AP applied on top of the location armour. Surfaced separately for chat-card display. */
    coverAP = 0;
    /** The hit got through the cover it struck: RAW, that cover's AP drops by 1 (shown on the card for the GM to mark). */
    coverOverrun = false;
    /** Post this hit's own result card; false when Apply all hits posts one card for the burst. */
    postResultCard = true;
    /** Called once the damage is applied (the card marks the hit applied, #789). */
    onApplied: (() => Promise<void>) | null = null;
    tb = 0;
    /** The parts of the location's armour (worn, cybernetic, Machine / Natural Armour, Good), for the card's provenance rows (#248). */
    soakParts: readonly SoakPart[] = [];

    hasFatigueDamage = false;
    fatigueTaken = 0;

    hasDamage = false;
    damageTaken = 0;
    hasCriticalDamage = false;
    criticalDamageTaken = 0;
    criticalEffect = '';
    /**
     * Structured Critical Damage result for the resolved hit (#108) — carries the
     * classified riders that drive condition / ActiveEffect application. Populated
     * in {@link finalize} whenever critical damage is taken; null otherwise.
     */
    criticalRecord: CriticalDamageRecord | null = null;
    /**
     * Non-condition side effects the Critical Damage produced (helmet torn off,
     * weapon dropped/destroyed, munitions detonated, armour decision-tree outcome)
     * — surfaced on the damage chat card. Null until {@link performActionAndSendToChat}
     * applies the crit; only populated when critical damage was taken.
     */
    criticalSideEffects: CriticalSideEffectReport | null = null;
    /** Convenience flag for Handlebars: the crit produced surfaceable side effects. */
    hasCriticalSideEffects = false;
    /**
     * How the Critical Effect moves the target (#767), rolled when the crit lands. Null
     * when the row moves nothing, or the target's armour negated it.
     */
    criticalMovement: CriticalMovementView | null = null;
    /** Rolls a movement's distance; tests replace it to run without dice. */
    movementDistance: (formula: string) => Promise<number> = rollDistance;

    /**
     * The hit read against the target's homebrew body plan (#791), or null when the
     * target has none: where it lands, the creature's own name for that location, and
     * whether a Critical Effect there needs the GM's ruling.
     */
    bodyPlan: BodyPlanHit | null = null;

    /** The location the hit lands on: the one rolled, or the Body when the creature lacks it (#791). */
    get struckLocation(): string {
        return this.bodyPlan?.location ?? this.hit.location;
    }

    /** True when this hit resolved against a DW horde (#166). */
    hasHordeDamage = false;
    /** Magnitude removed by this hit when {@link hasHordeDamage} is true. */
    magnitudeLost = 0;
    /** Pre-hit magnitude (for chat-card display). */
    magnitudeBefore = 0;
    /** Post-hit magnitude (for chat-card display). */
    magnitudeAfter = 0;
    /**
     * Wounds/critical/fatigue before → after for this application (#504),
     * snapshotted at apply time so the card's hover survives a re-render and a
     * later hit cannot rewrite it. Null on the horde branch, which tracks
     * Magnitude instead of wounds.
     */
    woundTransition: WoundTransition | null = null;

    /**
     * The wound transition serialised for `data-wh40k-tooltip-data` (#504).
     * Empty string when there is nothing to show, so the template's `{{#if}}`
     * leaves the value non-hoverable rather than attaching an empty tooltip.
     * @returns {string}  The tooltip payload.
     */
    get woundTransitionTooltip(): string {
        return prepareWoundTransitionTooltip(this.woundTransition);
    }
    /**
     * Break-check resolution from {@link resolveBreakCheck}, computed when
     * a horde lost Magnitude this hit. Drives the follow-up Willpower
     * test / auto-break narration in the chat card.
     */
    hordeBreakCheck: BreakCheck | undefined = undefined;
    /** True when {@link hordeBreakCheck} is populated; convenience flag for Handlebars. */
    hasHordeBreakCheck = false;
    /**
     * Localised break-check status label (e.g., "Willpower test at -10",
     * "Auto-break"). Empty when no test required.
     */
    hordeBreakLabel = '';

    /** What the hit did to a vehicle target (content#28); null for any other target. */
    vehicleDamage: VehicleDamageApplied | null = null;
    /** The card's vehicle rows (Structural Integrity, Critical damage and its multiplier, chart rows). */
    vehicleRows: VehicleCardRow[] = [];
    /** Looks up the vehicle's crit chart row; tests replace it to run without packs. */
    vehicleCritLookup: VehicleCritLookupFn = lookupVehicleCritical;
    /** Looks up the row of a critical chart a creature's trait names; tests replace it to run without packs. */
    criticalChartLookup: CriticalChartLookupFn = lookupCriticalChart;

    constructor(actor: ActorLike, hit: HitLike) {
        this.actor = actor;
        this.hit = hit;
    }

    update(): void {
        this.armour = 0;
        this.tb = 0;
        this.coverAP = this.hit.coverAP ?? 0;
        const vehicle = readVehicleDurability(this.actor.system);
        if (vehicle !== null) {
            this._updateVehicleArmour(vehicle);
            return;
        }
        // A homebrew body plan renames locations, or moves a hit on a location the
        // creature lacks to its Body (#791).
        const plan = activeBodyPlan(this.actor.system.bodyPlan);
        const rolled = resolveHitLocationId(this.hit.location);
        this.bodyPlan = plan === null || rolled === undefined ? null : bodyPlanHit(plan, rolled);
        // One accessor for a PC's per-location armour and an NPC's armour block (#248).
        if (this.hit.location !== '') {
            const soak = locationSoak(this.actor.system, this.struckLocation);
            this.armour = soak.armour;
            this.soakParts = soak.parts;
            this.tb = this.hit.toughnessIgnored === true ? 0 : soak.toughnessBonus;
        }
        // A Warp Weapon passes through armour and cover alike (#414) — decided where the
        // hit met its weapon and its target's worn armour (`weaponIgnoresArmor`).
        if (this.hit.armourIgnored === true) {
            this.ignoreArmour = true;
            this.coverAP = 0;
        }
        this.armour += this.coverAP;
    }

    /**
     * A vehicle meets the hit with the armour of the facing it struck (a Turret hit
     * reads Front, DH2 rules), and has no Toughness Bonus. A hit applied
     * without a strike (a hand-entered one) reads Front armour.
     */
    private _updateVehicleArmour(vehicle: VehicleDurability): void {
        const location = this.hit.location;
        const facing: VehicleArmourFacing = location === 'turret' ? 'front' : this.hit.vehicleStrike?.armourFacing ?? 'front';
        this.armour = vehicle.armour[facing].value;
        if (this.hit.armourIgnored === true) {
            this.ignoreArmour = true;
            this.coverAP = 0;
        }
        this.armour += this.coverAP;
    }

    /** The hit's vehicle location: what the assign dialog picked, else where it struck. */
    private _vehicleLocation(): VehicleLocationId {
        const location = this.hit.location;
        if (isVehicleLocationId(location)) return location;
        return this.hit.vehicleStrike?.location ?? 'hull';
    }

    /**
     * Preview the effective damage this hit deals to the target: total damage minus
     * the location armour (reduced by penetration, floored at 0) minus the location's
     * Toughness Bonus, with the RAW 1-point minimum when defences fully absorb the hit
     * (core rules). Pure — call after {@link update}; unlike {@link finalize}
     * it neither applies wounds nor posts to chat. Used to surface effective damage on
     * the damage chat card up front (#247). The DW-horde application path diverges at
     * apply time; this reports the standard armour + TB reduction.
     */
    previewReducedDamage(): { effective: number; armour: number; toughnessBonus: number; penetration: number; absorbed: boolean } {
        const totalDamage = Number(this.hit.totalDamage);
        const totalPenetration = Number(this.hit.totalPenetration);
        const usableArmour = this.ignoreArmour ? 0 : Math.max(0, this.armour - totalPenetration);
        if (readVehicleDurability(this.actor.system) !== null) {
            // A vehicle has no 1-point minimum (that is a creature's Righteous Fury rule),
            // and a trait force field that nullified the attack lets nothing through.
            const nullified = this.hit.vehicleStrike?.forceField?.nullified === true;
            const effective = nullified ? 0 : Math.max(0, totalDamage - usableArmour);
            return { effective, armour: usableArmour, toughnessBonus: 0, penetration: totalPenetration, absorbed: effective === 0 };
        }
        const raw = totalDamage - (usableArmour + this.tb);
        const absorbed = raw <= 0;
        return { effective: absorbed ? 1 : raw, armour: usableArmour, toughnessBonus: this.tb, penetration: totalPenetration, absorbed };
    }

    /**
     * DW horde branch (#166): when the target is a horde *and* runs on
     * the DW ruleset, RAW collapses the wounds path entirely. The hit
     * either does damage (after armour + TB) or it doesn't; a damaging
     * hit removes 1 Magnitude (+1 if Explosive). Wounds, criticals,
     * fatigue, Righteous Fury, True Grit all bypass — a horde is an
     * abstract pool, not an actor with anatomy.
     */
    private _isDwHordeTarget(): boolean {
        const horde = this.actor.system.horde;
        if (horde?.enabled !== true) return false;
        return this.actor.system.gameSystem === 'dw';
    }

    /**
     * Read the active horde-trait set from the target actor. Returns a
     * read-only `Set<HordeTrait>` (empty when the horde has no traits or
     * the target isn't a horde). The mixin stores traits as `string[]`
     * to allow forward-compat with unknown trait ids; the cast here
     * preserves that — unknown strings simply never match a `traits.has(…)`
     * check in the resolver.
     */
    private _getHordeTraits(): ReadonlySet<HordeTrait> {
        const traits = this.actor.system.horde?.traits;
        if (traits === undefined) return new Set<HordeTrait>();
        return new Set(traits as readonly HordeTrait[]);
    }

    async finalize(): Promise<void> {
        const totalDamage = Number(this.hit.totalDamage);
        const totalPenetration = Number(this.hit.totalPenetration);

        const vehicle = readVehicleDurability(this.actor.system);
        if (vehicle !== null) {
            await this._finalizeVehicle(vehicle, totalDamage, totalPenetration);
            return;
        }

        // Reduce Armour by Penetration
        let usableArmour = this.armour;
        usableArmour = usableArmour - totalPenetration;
        if (usableArmour < 0) {
            usableArmour = 0;
        }
        if (this.ignoreArmour) {
            usableArmour = 0;
        }

        const reduction = usableArmour + this.tb;
        const reducedDamage = totalDamage - reduction;

        // DW horde branch (#166 — "Damaging a Horde").
        if (this._isDwHordeTarget()) {
            const horde = this.actor.system.horde;
            if (horde !== undefined) {
                this.hasHordeDamage = true;
                this.magnitudeBefore = horde.magnitude.current;
                // TODO (#166 Part C — defender-side trait damage modifiers):
                //   `applyHordeTraits()` in rules/dw-horde-magnitude.ts is the
                //   *attacker* horde's outgoing-damage hook (Overwhelming /
                //   Brutal Charge). RAW defender traits that affect received
                //   damage (e.g., Heavily Armoured-style cover bumps) aren't
                //   modelled yet — when they are, route the trait-modified
                //   hit-count / damage through here before magnitudeLossForHit.
                //   Disciplined / Fearless DO flow through, but via the
                //   break-check call below (RAW behaviour change).
                const loss = magnitudeLossForHit(reducedDamage, this.hit.isExplosive === true);
                this.magnitudeLost = loss;
                this.magnitudeAfter = Math.max(0, horde.magnitude.current - loss);

                // Resolve break check now so the chat card can render the
                // outcome alongside the magnitude delta. The caller can
                // dispatch the Willpower test from the rendered card.
                if (loss > 0) {
                    const traits = this._getHordeTraits();
                    const breakCheck = resolveBreakCheck({
                        startingMagnitude: horde.magnitude.max,
                        currentMagnitude: this.magnitudeAfter,
                        lostThisTurn: loss,
                        isFearless: traits.has('fearless'),
                        isDisciplined: traits.has('disciplined'),
                    });
                    this.hordeBreakCheck = breakCheck;
                    this.hasHordeBreakCheck = true;
                    this.hordeBreakLabel = this._localiseBreakOutcome(breakCheck);
                }
                return;
            }
        }

        // We have damage to process
        if (reducedDamage > 0) {
            // No Wounds Available
            if (this.actor.system.wounds.value <= 0) {
                // All applied as critical
                this.hasCriticalDamage = true;
                this.criticalDamageTaken = reducedDamage;
            } else if (this.actor.system.wounds.value >= reducedDamage) {
                //Reduce Wounds First
                // Only Wound Damage
                this.damageTaken = reducedDamage;
            } else {
                // Wound and Critical
                this.damageTaken = this.actor.system.wounds.value;
                this.hasCriticalDamage = true;
                this.criticalDamageTaken = reducedDamage - this.damageTaken;
            }
        }

        // Righteous Fury but defences fully absorbed the hit: RAW deals 1
        // point of unarmoured damage anyway (core rules).
        if (reducedDamage <= 0 && (this.hit.righteousFuryCount ?? 0) > 0) {
            if (this.actor.system.wounds.value <= 0) {
                // No wounds left → the 1 lands directly as critical.
                this.hasCriticalDamage = true;
                this.criticalDamageTaken = 1;
            } else {
                this.damageTaken = 1;
            }
        }

        if (this.criticalDamageTaken > 0) {
            // Defender-side critical-damage reduction (True Grit, Daemonic, …) — the
            // reduction now comes from the item's dynamicModifiers hook via the central
            // collector rather than a name match here (Direction #7). Floored at 1.
            const critReduction = this._collectCritReduction();
            if (critReduction > 0) {
                this.criticalDamageTaken = Math.max(1, this.criticalDamageTaken - critReduction);
            }

            // Resolve the structured Critical Damage record (effect prose + the
            // classified riders) so the applied conditions (#108) come from the
            // same lookup as the chat-card effect text.
            const criticalValue = this.actor.system.wounds.critical + this.criticalDamageTaken;
            const standard = await getCriticalDamageRecord(this.hit.damageType, this.struckLocation, criticalValue, this.actor.system.gameSystem);
            this.criticalRecord = await this._onCriticalChart(standard, criticalValue);
            this.criticalEffect = this.criticalRecord?.effect ?? '';
        }

        if (this.hit.totalFatigue > 0) {
            this.hasFatigueDamage = true;
            this.fatigueTaken = this.hit.totalFatigue;
        }

        if (this.damageTaken > 0) {
            this.hasDamage = true;
        }
    }

    /**
     * A creature whose trait names a critical chart reads its Critical damage there
     * instead of on the Critical Effects tables (#678): a BC Daemon Engine has its
     * own critical chart, which several books print. The row is read at the cumulative
     * Critical damage, like the creature tables, and its effect classified the same
     * way. Without such a trait, or a chart in the line's packs, the standard
     * record stands.
     */
    private async _onCriticalChart(standard: CriticalDamageRecord | null, criticalValue: number): Promise<CriticalDamageRecord | null> {
        const chart = criticalChartOf(this.actor.items ?? []);
        // An NPC's DataModel carries its line on its class, not a `gameSystem` field.
        const line = actorGameSystemId(this.actor);
        if (standard === null || chart === '' || line === undefined) return standard;
        const source = this.actor._stats?.compendiumSource ?? null;
        const row = await this.criticalChartLookup(chart, line, source === null ? null : packFolderId(packOfUuid(source)), criticalValue);
        if (row === null) return standard;
        const effect = stripOuterParagraph(row.text);
        // A creature's own chart row carries no structured tests or movement: its clauses are the prose's.
        return { ...standard, effect, riders: classifyCriticalEffect(effect), tests: [], movement: null };
    }

    /**
     * A hit on a vehicle (content#28): damage less the struck facing's armour comes
     * off Structural Integrity, and what passes it is Critical damage — multiplied
     * by the vehicle's crit multiplier (Reinforced Armour / Hull halve it, rounding
     * up) and read cumulatively on the struck location's chart. Righteous Fury's
     * chart rows ride the strike untouched by that multiplier, and on a line that
     * needs a damaging hit they are lost when this one dealt none. A trait force
     * field that nullified the attack leaves the vehicle untouched.
     */
    private async _finalizeVehicle(vehicle: VehicleDurability, totalDamage: number, totalPenetration: number): Promise<void> {
        const strike = this.hit.vehicleStrike ?? null;
        const location = this._vehicleLocation();
        const nullifiedBy = strike?.forceField?.nullified === true ? strike.forceField : null;
        const effects = vehicle.traitEffects;
        const outcome = resolveVehicleDamage({
            damage: nullifiedBy === null ? totalDamage : 0,
            penetration: totalPenetration,
            armour: this.ignoreArmour ? 0 : this.armour,
            integrity: vehicle.integrity.value,
            critical: vehicle.integrity.critical,
            critMultiplier: effects.critDamageMultiplier,
        });
        const rolledFury = nullifiedBy === null ? strike?.righteousFury ?? [] : [];
        const furyLost = rolledFury.length > 0 && vehicleCombatRulesFor(vehicle.gameSystem)?.righteousFuryNeedsDamage === true && outcome.damage === 0;
        const critical = outcome.criticalTaken > 0 ? await this.vehicleCritLookup(vehicle.gameSystem, location, outcome.criticalAfter) : null;
        const fury = furyLost ? [] : await vehicleFuryResults(rolledFury, vehicle.gameSystem, location, this.vehicleCritLookup);
        this.vehicleDamage = {
            facing: strike?.facing ?? 'front',
            facingAssumed: strike === null || strike.facingAssumed,
            fromAboveOrBelow: strike?.fromAboveOrBelow === true,
            armourFacing: location === 'turret' ? 'front' : strike?.armourFacing ?? 'front',
            location,
            outcome,
            integrityBefore: vehicle.integrity.value,
            integrityMax: vehicle.integrity.max,
            criticalBefore: vehicle.integrity.critical,
            critSources: effects.sources.critDamageMultiplier,
            critical,
            criticalChartMissing: outcome.criticalTaken > 0 && critical === null,
            nullifiedBy,
            righteousFury: fury,
            righteousFuryLost: furyLost,
        };
        this.vehicleRows = vehicleAssignCardRows(this.vehicleDamage, cardLocaliser());
        this.damageTaken = outcome.integrityLoss;
        this.hasDamage = outcome.integrityLoss > 0;
        this.criticalDamageTaken = outcome.criticalTaken;
        this.hasCriticalDamage = outcome.criticalTaken > 0;
        this.criticalEffect = critical?.text ?? '';
    }

    /**
     * The context a defender-side hook is evaluated against during assignment:
     * only the struck location's Toughness Bonus is known here (`this.tb`).
     */
    private _defenderHookContext(): DynamicModifierContext {
        return {
            charBonus: { t: this.tb },
            charTotal: {},
            dos: 0,
            pr: 0,
            cb: 0,
            level: 0,
            penetration: 0,
            armourPoints: 0,
        };
    }

    /**
     * Sum the defender-side critical-damage reduction the target's owned items grant
     * via their `dynamicModifiers` hooks (target `critReduction`), so a talent like
     * True Grit reduces crit damage from its declared data rather than a name match
     * (Direction #7). A reduction that scales on Toughness Bonus reads it from the
     * context's `t` bonus (`this.tb` is the struck location's Toughness Bonus).
     * Returns 0 when the actor exposes no items (e.g. minimal test doubles).
     */
    private _collectCritReduction(): number {
        const items = this.actor.items;
        if (items === undefined) return 0;
        const ctx = this._defenderHookContext();
        // The "acting actor" for a defender-side hook is the defender, so `states`
        // comes from ITS conditions (#518). Target tags and a range band are
        // deliberately absent: assignment knows neither the attacker nor the
        // distance, so a defender hook gated on `vs*` / `rangeBand` has no subject
        // here. That is why the attack-path inert-trigger diagnostic skips
        // defender-side hooks — it would otherwise fault them for this gap.
        const situation: DynamicModifierSituation = { isCrit: true, states: collectActorStates(this.actor) };
        let total = 0;
        for (const component of collectDynamicComponents(items, ctx, situation)) {
            if (component.side === 'defender' && component.target === 'critReduction' && component.mode === 'add') {
                total += component.value;
            }
        }
        return total;
    }

    /**
     * Arm the defender's `when: 'onDamaged'` test hooks (e.g. Penitent's Cleansing
     * Pain) when this hit made them suffer 1+ damage after Toughness and armour —
     * wound and critical damage both count. The armed hooks are merged into the
     * actor flag the test pipeline spends them from; re-arming refreshes.
     */
    private async _armOnDamagedHooks(): Promise<void> {
        const items = this.actor.items;
        if (items === undefined) return;
        const combat = game.combat;
        const round = combat?.started === true ? combat.round : null;
        // Hurt during their own turn, the bearer's "next turn" is the following one.
        const duringOwnTurn = round !== null && combat?.combatant?.actor?.id === this.actor.id;
        const fresh = armOnDamagedHooks(items, this._defenderHookContext(), this.damageTaken + this.criticalDamageTaken, round, duringOwnTurn);
        if (fresh.length === 0) return;
        const existing = readArmedTestHooks(this.actor.getFlag?.(SYSTEM_ID, ARMED_TEST_HOOKS_FLAG));
        await this.actor.update({ [`flags.${SYSTEM_ID}.${ARMED_TEST_HOOKS_FLAG}`]: mergeArmedTestHooks(existing, fresh) });
    }

    async performActionAndSendToChat(): Promise<void> {
        await this.#applyAndPost();
        await this.onApplied?.();
    }

    async #applyAndPost(): Promise<void> {
        // Card undo: the target's values before this hit, and the items and effects it held.
        // eslint-disable-next-line no-restricted-syntax -- boundary: ActorLike is the damage-apply narrowing of the real target document; the snapshot reads its _source, uuid, items and effects
        const undoDoc = this.actor as unknown as UndoDoc;
        const undoBefore = snapshotForUndo(undoDoc, DAMAGE_UNDO_PATHS);
        const undo = (): { actor: ActorLike; flags: ReturnType<typeof undoFlags> } => ({
            actor: this.actor,
            flags: undoFlags('damage', [undoTargetAfter(undoBefore, undoDoc)]),
        });
        const vehicleDamage = this.vehicleDamage;
        if (vehicleDamage !== null) {
            // A vehicle's damage is its Structural Integrity and cumulative Critical
            // damage; its crit is a chart row on the card, not an injury item.
            await this.actor.update({
                'system.integrity.value': vehicleDamage.outcome.integrityAfter,
                'system.integrity.critical': vehicleDamage.outcome.criticalAfter,
            });
            if (this.postResultCard) await postFlattenedInstanceToChat(this, ASSIGN_DAMAGE_TEMPLATE, undo());
            return;
        }
        if (this.hasHordeDamage) {
            // DW horde branch (#166): write Magnitude, skip wound bookkeeping.
            await this.actor.update({
                'system.horde.magnitude.current': this.magnitudeAfter,
            });
        } else {
            // Snapshot the tracked values BEFORE the write (#504). The card shows
            // "X damage" with no indication of whether that took the target from
            // 12 to 4 or from 2 to −6 — and the second case is the one that
            // matters, because the overflow routes into critical damage. Recorded
            // here rather than recomputed at render time, so a second hit cannot
            // rewrite this card's numbers.
            this.woundTransition = buildWoundTransition(
                {
                    wounds: {
                        value: this.actor.system.wounds.value,
                        max: this.actor.system.wounds.max,
                        critical: this.actor.system.wounds.critical,
                    },
                    fatigue: { value: this.actor.system.fatigue.value, max: this.actor.system.fatigue.max },
                },
                { damageTaken: this.damageTaken, criticalTaken: this.criticalDamageTaken, fatigueTaken: this.fatigueTaken },
            );

            // Cover takes the overflow: a hit that gets through it wears its AP down by 1.
            this.coverOverrun = this.coverAP > 0 && this.damageTaken > 0;

            // Assign Damage - use dot notation to avoid overwriting sibling properties
            await this.actor.update({
                'system.wounds.value': this.actor.system.wounds.value - this.damageTaken,
                'system.wounds.critical': this.actor.system.wounds.critical + this.criticalDamageTaken,
                'system.fatigue.value': this.actor.system.fatigue.value + this.fatigueTaken,
                // Good armour's AP holds only against the first attack each round (#248);
                // the round's reset clears this (combat-action-manager).
                ...(isStructuredTime() ? { [`flags.${SYSTEM_ID}.${HIT_THIS_ROUND_FLAG}`]: true } : {}),
            });
            await this._armOnDamagedHooks();
        }
        game.wh40k.log('performActionAndSendToChat', this);

        // Create critical injury item if critical damage was taken
        if (this.hasCriticalDamage && this.criticalEffect) {
            await this._createCriticalInjuryItem();
        }

        // Apply the crit result's conditions / ActiveEffects (#108): Burning,
        // Blood Loss, Stunned, Prone, Blinded, Deafened, Fatigue, lost limb. Runs
        // whenever critical damage was taken; with no content pack the riders are
        // empty and nothing is applied.
        if (this.hasCriticalDamage && this.criticalRecord !== null) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: ActorLike is the damage-apply narrowing of the real target document; the condition applicator needs the full actor surface (effects, createEmbeddedDocuments)
            const report = await applyCriticalDamageConditions(this.actor as unknown as WH40KBaseActorDocument, this.criticalRecord);
            this.criticalSideEffects = report;
            this.hasCriticalSideEffects = report.hasSideEffects;
            const movement = this.criticalRecord.movement;
            if (movement !== null && !report.armourNegated) this.criticalMovement = await this.rollCriticalMovement(movement);
        }

        if (this.postResultCard) await postFlattenedInstanceToChat(this, ASSIGN_DAMAGE_TEMPLATE, undo());
        await this.#resolveHitTests();
    }

    /**
     * Roll how far, and which way, the Critical Effect throws the target (#767). The GM
     * moves the token from the card.
     */
    async rollCriticalMovement(movement: CritMovement): Promise<CriticalMovementView> {
        const rolled = rollCritMovement(movement, await this.movementDistance(movement.formula));
        // The effect's text names the distance as dice; show the distance this throw rolled.
        this.criticalEffect = settleMovementRoll(this.criticalEffect, movement.formula, rolled.metres);
        const targetName = this.actor.name ?? '';
        const text =
            rolled.direction === 'scatter'
                ? game.i18n.format('WH40K.CriticalDamage.Movement.Scatter', {
                      name: targetName,
                      metres: String(rolled.metres),
                      direction: String(rolled.scatter),
                  })
                : game.i18n.format('WH40K.CriticalDamage.Movement.Away', { name: targetName, metres: String(rolled.metres) });
        return {
            ...rolled,
            targetUuid: this.actor.uuid ?? '',
            targetName,
            attackerUuid: this.hit.attackerUuid ?? '',
            text,
            diagram: scatterDiagramPoints(rolled.scatter, SCATTER_DIAGRAM_RADIUS),
            diagramLabel: game.i18n.format('WH40K.CriticalDamage.Movement.Diagram', { direction: String(rolled.scatter) }),
        };
    }

    /**
     * Roll the tests the hit demands of its target (#769): each quality's (Toxic,
     * Concussive, Snare, …) and the Critical Damage row's "test or …" clauses, then post
     * their card. A row the target's armour negated, or whose harsher branch its armour
     * withheld, demands no test. A test's extra damage comes back through this pipeline
     * as a hit of its own, which carries no qualities and so demands nothing further.
     */
    async #resolveHitTests(): Promise<void> {
        const entries = qualityHitTests(this.hit.qualities ?? [], this.hit.weaponLine);
        const report = this.criticalSideEffects;
        const record = this.criticalRecord;
        if (this.hasCriticalDamage && record !== null && report !== null && !report.armourNegated && !report.unarmouredWorsens) {
            const source = game.i18n.format('WH40K.HitTest.Source.Critical', {
                type: record.damageType,
                location: record.bodyPart,
                severity: String(record.severity),
            });
            entries.push(...record.tests.filter(hitTestIsResolvable).map((test) => ({ source, sourceKey: 'critical', test, level: 0 })));
        }
        if (entries.length === 0) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: ActorLike is the damage-apply narrowing of the real target document; the tests read and write its effects, flags and characteristics
        const actor = this.actor as unknown as HitTestActor;
        const context: HitTestContext = {
            damageSuffered: this.damageTaken + this.criticalDamageTaken,
            armour: Math.max(0, this.armour - this.coverAP),
            strengthBonus: actor.characteristics['strength']?.bonus ?? 0,
            attackDegrees: this.hit.dos ?? 0,
            location: this.struckLocation,
            damageType: this.hit.damageType,
        };
        await resolveHitTests(actor, entries, context, hitTestIo());
    }

    /**
     * Translate a {@link BreakCheck} outcome to its localised label. The
     * keys live under `WH40K.DW.Horde.Break.*` to stay co-located with
     * the rest of the horde lang surface.
     */
    private _localiseBreakOutcome(breakCheck: BreakCheck): string {
        // Unit tests construct AssignDamageData without a Foundry runtime,
        // so `game.i18n` may not be defined. Falling back to the bare key
        // keeps the label deterministic in tests; at runtime Foundry
        // resolves the key to a translated string.
        const localize = (key: string): string => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: `game` is the Foundry runtime global; tests run without it
            const i18n = (globalThis as { game?: { i18n?: { localize?: (k: string) => string } } }).game?.i18n;
            return i18n?.localize?.(key) ?? key;
        };
        const outcomeKeys: Record<string, string> = {
            'auto-break': 'WH40K.DW.Horde.Break.AutoBreak',
            'test-penalised': 'WH40K.DW.Horde.Break.TestPenalised',
            'test-normal': 'WH40K.DW.Horde.Break.TestNormal',
            'no-test': 'WH40K.DW.Horde.Break.NoTest',
        };
        return localize(outcomeKeys[breakCheck.outcome] ?? 'WH40K.DW.Horde.Break.NoTest');
    }

    /**
     * Create a criticalInjury item on the actor from the critical damage.
     * @private
     */
    async _createCriticalInjuryItem(): Promise<void> {
        const severity = this.actor.system.wounds.critical + this.criticalDamageTaken;
        const clampedSeverity = Math.min(severity, 10);

        // Collapse the hit location onto its Critical Effects body part
        const bodyPart = normalizeBodyPart(this.struckLocation) ?? 'Body';

        // Normalize damage type
        const damageType = (this.hit.damageType || 'impact').toLowerCase();
        const damageTypeKey = `WH40K.DamageType.${damageType.capitalize()}`;

        const itemData = {
            name: game.i18n.format('WH40K.CriticalInjury.ItemName', {
                location: game.i18n.localize(`WH40K.BodyPart.${bodyPart}`),
                damageType: game.i18n.has(damageTypeKey) ? game.i18n.localize(damageTypeKey) : damageType.capitalize(),
            }),
            type: 'criticalInjury',
            system: {
                damageType: damageType,
                bodyPart: bodyPart.toLowerCase(),
                severity: clampedSeverity,
                effect: this.criticalEffect || '',
                permanent: clampedSeverity >= 8, // Severity 8+ typically permanent
                notes: game.i18n.format('WH40K.CriticalInjury.TakenAt', { time: new Date().toLocaleString() }),
            },
        };

        await this.actor.createEmbeddedDocuments('Item', [itemData]);
    }
}

/** The card listing what a hit's tests did to its target (#769). */
export const HIT_TEST_RESULTS_TEMPLATE = 'systems/wh40k-rpg/templates/chat/hit-test-results-chat.hbs';

/**
 * The dice, chat poster and damage writer the hit tests use (#769). A failed test's extra
 * damage is a hit of its own through this pipeline — armour and Toughness Bonus unless the
 * test ignores them, wounds then Critical damage, and its own card with its Undo.
 */
export function hitTestIo(): HitTestIo {
    return {
        rollD100: async () => roll1d100(),
        post: async (card, rolls, stored) => emitChatFromTemplate(HIT_TEST_RESULTS_TEMPLATE, { ...card }, { rolls, flags: { [HIT_TEST_CARD_FLAG]: stored } }),
        applyDamage: async (actor, damage, context) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: ActorLike is the damage-apply narrowing of the real target document
            const assign = new AssignDamageData(actor as unknown as ActorLike, {
                location: context.location,
                damageType: damage.damageType === '' ? context.damageType : damage.damageType,
                totalDamage: damage.amount,
                totalPenetration: 0,
                totalFatigue: 0,
                armourIgnored: damage.ignoresArmour,
                toughnessIgnored: damage.ignoresToughness,
            });
            assign.update();
            await assign.finalize();
            await assign.performActionAndSendToChat();
        },
    };
}
