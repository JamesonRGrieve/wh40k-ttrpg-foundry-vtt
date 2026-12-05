/**
 * @file Imperium Maledictum system configuration.
 * Reuses the aptitude-driven four-rank character framework for now.
 */

import { flatGeneration } from '../../rules/characteristic-generation.ts';
import { type MeleeEngagementRules, UNTRACKED_MELEE_ENGAGEMENT } from '../../rules/engagement.ts';
import { FATIGUE_MODES } from '../../rules/fatigue.ts';
import type { UntrainedSkillRules } from '../../rules/untrained-skill.ts';
import { AptitudeBasedSystemConfig } from './aptitude-based-system-config.ts';
import type { CharacterSheetCapabilities, FatigueModelDef, OriginStepConfig, SidebarHeaderField, SystemConfigActor } from './types.ts';

export class IMSystemConfig extends AptitudeBasedSystemConfig {
    /** IM: 2d10 + 20, then the origin's modifiers. (#760) */
    override readonly characteristicGeneration = flatGeneration(20);

    readonly id = 'im' as const;
    /** Imperium Maledictum's untrained rule isn't modelled: no skill is refused (#757). */
    override readonly untrainedSkills: UntrainedSkillRules = { rule: 'none', listed: {} };
    /** Imperium Maledictum's melee rules aren't transcribed here; engagement isn't tracked (it had no Ganging Up before #804 either). */
    override readonly meleeEngagement: MeleeEngagementRules = UNTRACKED_MELEE_ENGAGEMENT;
    override readonly characterSheet: CharacterSheetCapabilities = {
        influenceResources: false,
        subtletyPool: false,
        shockAndPinning: false,
        daemonologyRituals: false,
        blackCrusadePanels: false,
        deathwatchPanels: false,
        onlyWarPanels: false,
        imperiumStatBlock: true,
        dynastyTab: false,
    };
    readonly usesMalignancyTest = false;
    readonly maleficCorruptionOnManifest = false;
    /** IM has no availability-modified acquisition test. */
    readonly acquisitionLadder = null;
    readonly inquestRules = null;
    readonly itemRepair = null;
    /** IM's attachment rule (an hour and a Tech (Engineering) test) is not modelled (#136). */
    readonly weaponModification = null;
    /** IM's Operate / Pilot specialisations are not modelled for vehicle tests (content#28 covers the six FFG lines). */
    readonly vehicleDriving = null;
    /** IM prints no rate-of-fire bursts. */
    readonly burstRules = null;
    /** IM prints no rate-of-fire bursts, so no burst modifier or cost. */
    readonly burstActions = null;
    /** IM's evasion is not modelled beyond the single negated hit. */
    readonly evasionRules = null;
    /** IM's grapple Restrains the target, which escapes by repeating the opposed test (IM rules); this panel does not model it. */
    readonly grappleRules = null;
    readonly label = 'WH40K.SETTINGS.PrimaryGameSystem.Choices.im';
    readonly cssClass = 'imperium-maledictum';
    readonly theme = {
        primary: 'crimson-light',
        // Accent is text on the dark sheet: failure measured 1.3:1 (near-invisible).
        accent: 'failure-l40',
        chatAccent: 'failure',
        border: 'failure-l10',
    } as const;

    /** IM uses the two-tier Fatigued Condition model (Minor/Major), not levels — #114. */
    override getFatigueModel(): FatigueModelDef {
        return FATIGUE_MODES.condition;
    }

    getOriginStepConfig(): OriginStepConfig {
        return {
            coreSteps: [
                { key: 'homeWorld', step: 'homeWorld', icon: 'fa-hand-holding-heart', descKey: 'PatronDesc', stepIndex: 1 },
                { key: 'background', step: 'background', icon: 'fa-flag', descKey: 'FactionDesc', stepIndex: 2 },
                { key: 'role', step: 'role', icon: 'fa-user-shield', descKey: 'RoleDesc', stepIndex: 3 },
            ],
            optionalStep: null,
            grantFields: ['fateThreshold'],
            // Creation runs Origin (world) → Faction → Role.
        };
    }

    getHeaderFields(actor: SystemConfigActor): SidebarHeaderField[] {
        return [
            this.makeOriginField(actor, 'WH40K.OriginPath.Patron', 'homeWorld'),
            this.makeOriginField(actor, 'WH40K.OriginPath.Faction', 'background'),
            this.makeOriginField(actor, 'WH40K.OriginPath.Role', 'role'),
            this.makeOriginField(actor, 'WH40K.OriginPath.Endeavour', 'motivation'),
        ];
    }

    // Characteristic + skill aptitude tables are inherited from AptitudeBasedSystemConfig (#298) — IM shares the DH2e values.
}
