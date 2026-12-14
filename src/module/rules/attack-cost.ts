/**
 * @file What an attack spends from the turn's action budget (#768): its own action, plus a
 * Half Action when a Half Aim is taken with it. A free attack (see `free-attacks.ts`) spends
 * nothing itself.
 *
 * Pure: the attack dialog plans with it, and the attack records the plan when it is rolled.
 */

import type { ActionKind } from './action-budget.ts';

/** The action an attack takes; null when its action has no single cost. */
export type AttackActionCost = 'half' | 'full' | null;

/** What rolling this attack spends and records. */
export interface AttackPlan {
    /** The actions to spend, in order. */
    readonly spend: readonly ActionKind[];
    /** The free attack this one uses up, or null. */
    readonly freeKey: string | null;
    readonly weaponId: string;
    readonly action: string;
    readonly isMelee: boolean;
}

/** The action an attack card's printed cost (`Half` / `Full`) stands for. */
export function actionCostOfLabel(label: string | null): AttackActionCost {
    if (label === 'Full') return 'full';
    return label === 'Half' ? 'half' : null;
}

/** Action points a single action takes (a Full is two, a Half one). */
export function attackPoints(cost: AttackActionCost): number {
    if (cost === 'full') return 2;
    return cost === 'half' ? 1 : 0;
}

/** The actions an attack spends: the Aim taken with it, then its own unless it is free. */
export function attackSpend(cost: AttackActionCost, aimPoints: 0 | 1, isFree: boolean): ActionKind[] {
    const spend: ActionKind[] = aimPoints === 1 ? ['half'] : [];
    if (cost !== null && !isFree) spend.push(cost);
    return spend;
}

/** Whether the points left this turn pay for `points`; always when no budget applies. */
export function canAfford(points: number, pointsLeft: number | null): boolean {
    return pointsLeft === null || points <= pointsLeft;
}
