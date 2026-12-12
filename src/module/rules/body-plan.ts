/**
 * @file Creature body plans (#791).
 *
 * No line prints hit-location tables for creatures without a human shape. The rules
 * have the GM either raise a Critical Effect's severity until it suits the location
 * struck, or describe it to fit. The six-location roll and the armour model stay as
 * they are.
 *
 * A body plan is an optional homebrew layer over that. Per location it gives the
 * name the location goes by on this creature, or marks the creature as lacking it,
 * in which case the hit lands on the Body. A renamed location is still read on its
 * standard Critical Effects table, so the card offers the GM that ruling: raise the
 * severity, or describe the effect.
 */

import type { BodyLocationId } from '../data/shared/body-locations.ts';

/** One location of a body plan. */
interface BodyPlanLocation {
    /** The name the location goes by on this creature; blank keeps the standard name. */
    label: string;
    /** The creature lacks this location: its hits land on the Body. */
    absent: boolean;
}

/** A creature's body plan, as `system.bodyPlan` stores it. */
export interface BodyPlan {
    enabled: boolean;
    locations: Record<BodyLocationId, BodyPlanLocation>;
}

/** What a hit at a location becomes under a creature's body plan. */
export interface BodyPlanHit {
    /** The location the hit lands on: the Body when the creature lacks the one rolled. */
    location: BodyLocationId;
    /** The location rolled, when the creature lacks it and the hit moved to the Body. */
    foldedFrom: BodyLocationId | null;
    /** The creature's own name for the location struck, or null for the standard name. */
    label: string | null;
    /** The location struck is not the human one its Critical Effects table describes. */
    critRuling: boolean;
}

/** The plan in force, or null when there is none or it is switched off. */
export function activeBodyPlan(plan: BodyPlan | null | undefined): BodyPlan | null {
    return plan?.enabled === true ? plan : null;
}

/** The creature's own name for a location, or null when it uses the standard name. */
export function bodyPlanLabel(plan: BodyPlan | null, id: BodyLocationId): string | null {
    if (plan === null) return null;
    const label = plan.locations[id].label.trim();
    return label === '' ? null : label;
}

/** Whether the creature lacks a location. The Body is never lacking: it takes the folded hits. */
export function bodyPlanLacks(plan: BodyPlan | null, id: BodyLocationId): boolean {
    return plan !== null && id !== 'body' && plan.locations[id].absent;
}

/** Resolve a hit at a location against a creature's body plan. */
export function bodyPlanHit(plan: BodyPlan | null, id: BodyLocationId): BodyPlanHit {
    if (bodyPlanLacks(plan, id)) {
        const bodyLabel = bodyPlanLabel(plan, 'body');
        return { location: 'body', foldedFrom: id, label: bodyLabel, critRuling: bodyLabel !== null };
    }
    const label = bodyPlanLabel(plan, id);
    return { location: id, foldedFrom: null, label, critRuling: label !== null };
}
