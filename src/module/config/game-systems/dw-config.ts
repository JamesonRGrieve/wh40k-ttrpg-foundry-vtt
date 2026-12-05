/**
 * @file Deathwatch system configuration.
 * Career/specialty-based advancement with 3 skill ranks.
 */

import { identifierFromName } from '../../data/fields/identifier-utils.ts';
import { DW_ARMOUR_CRAFTSMANSHIP } from '../../rules/armour-craftsmanship.ts';
import type { BurstActionRules, BurstCapRules } from '../../rules/auto-fire.ts';
import { flatGeneration } from '../../rules/characteristic-generation.ts';
import { DISPOSITION_MODELS } from '../../rules/disposition.ts';
import { type MeleeEngagementRules, STANDARD_MELEE_ENGAGEMENT } from '../../rules/engagement.ts';
import type { EvasionRules } from '../../rules/evasion.ts';
import { FATIGUE_MODES } from '../../rules/fatigue.ts';
import type { GrappleRules } from '../../rules/grapple.ts';
import type { VehicleCombatRules } from '../../rules/vehicle-damage.ts';
import type { VehicleDrivingRules } from '../../rules/vehicle-trait-tests.ts';
import { getCareerAdvancementRegistry } from '../advancements/career-advancement-cache.ts';
import { printedGrappleRules, singleChartVehicleCombat, DRIVE_PILOT_VEHICLE_DRIVING } from './base-system-config.ts';
import { CareerBasedSystemConfig } from './career-based-system-config.ts';
import type { CharacterSheetCapabilities, DispositionModelDef, FatigueModelDef, OriginStepConfig, SidebarHeaderField, SystemConfigActor } from './types.ts';

export class DWSystemConfig extends CareerBasedSystemConfig {
    /** DW: 2d10 + 30, then the chapter's modifiers. (#760) */
    override readonly characteristicGeneration = flatGeneration(30);
    /** Deathwatch: characters engaged in melee can only make attacks with the Melee subtype (#804). */
    override readonly meleeEngagement: MeleeEngagementRules = { ...STANDARD_MELEE_ENGAGEMENT, rangedWhileEngaged: 'none' };

    readonly id = 'dw' as const;
    override readonly dosDamageDie = true;
    override readonly characterSheet: CharacterSheetCapabilities = {
        influenceResources: false,
        subtletyPool: false,
        shockAndPinning: false,
        daemonologyRituals: false,
        blackCrusadePanels: false,
        deathwatchPanels: true,
        onlyWarPanels: false,
        imperiumStatBlock: false,
        dynastyTab: false,
    };
    readonly usesMalignancyTest = false;
    readonly maleficCorruptionOnManifest = false;
    /** DW spends Requisition points: availability sets an item's point cost, not a test modifier. */
    readonly acquisitionLadder = null;
    readonly inquestRules = null;
    readonly itemRepair = null;
    /** DW: an Upgrade's Requisition cost covers "any labour required to install" it; there is no fitting test (#136). */
    readonly weaponModification = null;
    readonly vehicleDriving: VehicleDrivingRules = DRIVE_PILOT_VEHICLE_DRIVING;
    /**
     * DW: a burst's extra hits are capped at the weapon's rate of fire (both
     * bursts), Suppressing Fire's total hits likewise, and Storm's at double the
     * full-auto rate — #607.
     */
    readonly burstRules: BurstCapRules = { burstCap: 'extra', suppressingCap: 'total', stormCap: 'double-rof' };
    /**
     * DW: Semi-Auto Burst (Type: Full Action) "a Ballistic Skill Test
     * with a +10 bonus"; Full Auto Burst (Type: Full Action) "with a +20
     * bonus" — #607.
     */
    readonly burstActions: BurstActionRules = {
        semi: { attackModifier: 10, actionCost: 'full' },
        full: { attackModifier: 20, actionCost: 'full' },
    };
    /** DW: each degree of success on a Dodge against a Semi-Auto or Full Auto Burst negates one more hit — #414. */
    /**
     * DW grapple: Slip Free is a Challenging (+0) Contortionist test.
     * Throw Down only makes the opponent Prone: DW prints no further bonus.
     */
    readonly grappleRules: GrappleRules = printedGrappleRules('contortionist', 0);

    /**
     * A DW supplement: one Vehicle Critical Hit Chart, and Righteous
     * Fury only when "this attack must actually damage the vehicle".
     */
    override readonly vehicleCombat: VehicleCombatRules = singleChartVehicleCombat(true);

    /**
     * DW, Armour Craftsmanship: Exceptional (read as Good) adds 1 AP against
     * the first attack in any round; Master-Crafted (read as Best) weighs half and
     * adds 1 AP. DW prints no Poor armour.
     */
    override readonly armourCraftsmanship = DW_ARMOUR_CRAFTSMANSHIP;

    readonly evasionRules: EvasionRules = {
        multiHitActions: ['Semi-Auto Burst', 'Full Auto Burst'],
        twinLinked: false,
        anyMultiHit: false,
        stormTwoPerDegree: false,
    };
    readonly label = 'WH40K.SETTINGS.PrimaryGameSystem.Choices.dw';
    readonly cssClass = 'deathwatch';
    readonly theme = {
        primary: 'bronze',
        // Accent is text on the dark sheet: accent-combat measured 2.1:1, below WCAG AA.
        accent: 'accent-combat-l30',
        chatAccent: 'accent-combat-d10',
        border: 'accent-combat-d10',
    } as const;

    /**
     * DW uses the flat fatigue model, but recovers far faster (a full hour of
     * rest removes all; RAW 1 level per 10 min) and wakes regaining only one
     * level rather than reverting to TB — #114.
     */
    override getFatigueModel(): FatigueModelDef {
        return { ...FATIGUE_MODES.flat, wakeBehavior: 'drop-one-level', fullRecoveryHours: 1 };
    }

    /** DW Dispositions are the seven-step ladder; a success gains one step plus one per degree (DW rules) — #73. */
    override getDispositionModel(): DispositionModelDef {
        return DISPOSITION_MODELS.ladderStepPlusDegrees;
    }

    getOriginStepConfig(): OriginStepConfig {
        return {
            coreSteps: [
                { key: 'chapter', step: 'chapter', icon: 'fa-shield-alt', descKey: 'ChapterDesc', stepIndex: 1 },
                { key: 'speciality', step: 'speciality', icon: 'fa-crosshairs', descKey: 'SpecialityDesc', stepIndex: 2 },
            ],
            optionalStep: null,
            grantFields: ['fateThreshold'],
        };
    }

    // eslint-disable-next-line no-restricted-syntax -- boundary: matches abstract CareerBasedSystemConfig.getCareerRegistry() return type
    getCareerRegistry(): Record<string, unknown> {
        return getCareerAdvancementRegistry('dw');
    }

    /** The career's registry key: its identifier, from the name the origin path records. */
    resolveCareerKey(actor: SystemConfigActor): string | null {
        const speciality = actor.system.originPath?.['speciality'];
        return typeof speciality === 'string' && speciality !== '' ? identifierFromName(speciality) : null;
    }

    /** A Battle-Brother buys from his speciality's ranks and from his Chapter's advances. */
    override resolveAdvanceSourceKeys(actor: SystemConfigActor): string[] {
        const chapter = actor.system.originPath?.['chapter'];
        const chapterKey = typeof chapter === 'string' && chapter !== '' ? identifierFromName(chapter) : null;
        return [...super.resolveAdvanceSourceKeys(actor), ...(chapterKey === null ? [] : [chapterKey])];
    }

    getHeaderFields(actor: SystemConfigActor): SidebarHeaderField[] {
        return [
            // Chapter and Speciality read DW's own step keys: `system.originPath.<step>`
            // is derived from each owned origin item's `step` (#728).
            this.makeOriginField(actor, 'WH40K.OriginPath.Chapter', 'chapter'),
            this.makeOriginField(actor, 'WH40K.OriginPath.Speciality', 'speciality'),
            this.makeRankField(actor),
            this.makeOriginField(actor, 'WH40K.OriginPath.Demeanour', 'motivation'),
        ];
    }
}
