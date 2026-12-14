/**
 * @file The Aim a combatant carries (#768). Taking an Aim action spends it there and then,
 * and the bonus waits on the combatant for its next attack: a Half Aim may be used the same
 * turn or the next, a Full Aim takes the whole turn and so is used the turn after. Anything
 * else the combatant does first (a move, another action, a Reaction) throws the Aim away.
 *
 * Pure: `action-economy.ts` keeps the record on the combatant and the attack dialog reads it.
 */

import type { I18nKey } from '../types/i18n-keys';
import type { FlagValue } from './scene-mechanisms.ts';

/** The two Aim actions. */
export type AimKind = 'half' | 'full';

/** An Aim already paid for, waiting for the attack it aids. */
export interface CarriedAim {
    readonly kind: AimKind;
    /** Whether it was taken on the combatant's previous turn, not this one. */
    readonly fromLastTurn: boolean;
}

/** A carried Aim from its combatant flag; null when absent or malformed. */
export function parseCarriedAim(raw: FlagValue): CarriedAim | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const record = raw as { readonly [field: string]: FlagValue };
    const kind = record['kind'];
    if (kind !== 'half' && kind !== 'full') return null;
    return { kind, fromLastTurn: record['fromLastTurn'] === true };
}

/** The Aim once the combatant's next turn starts: one taken last turn carries in, an older one is gone. */
export function agedAim(aim: CarriedAim | null): CarriedAim | null {
    return aim === null || aim.fromLastTurn ? null : { ...aim, fromLastTurn: true };
}

/** What the attack dialog needs to know to offer an aim option. */
export interface AimSituation {
    readonly carried: CarriedAim | null;
    /** Action points left this turn, or null when no budget applies (outside combat, or not its turn). */
    readonly pointsLeft: number | null;
    /** Action points the chosen attack takes. */
    readonly attackPoints: number;
    /** Whether the attacker took a Reaction since its last turn. */
    readonly reacted: boolean;
    /** Whether the GM is rolling: they may say a Full Aim was taken (an NPC has no action list to take it from). */
    readonly isGM: boolean;
}

/** An aim option's state: whether it can be picked, what it adds to the attack's cost, and why it is shut. */
export interface AimAvailability {
    readonly open: boolean;
    readonly points: 0 | 1;
    readonly reason: I18nKey | null;
}

const OPEN: AimAvailability = { open: true, points: 0, reason: null };

/** Whether an aim option can be picked, and what it costs on this attack. */
export function aimAvailability(key: string, situation: AimSituation): AimAvailability {
    const { carried, pointsLeft, attackPoints, reacted, isGM } = situation;
    if (key !== 'half' && key !== 'full') return OPEN;
    // No turn budget to read (outside combat): the player says whether they aimed.
    if (pointsLeft === null) return OPEN;
    if (key === 'full') {
        if (reacted) return { open: false, points: 0, reason: 'WH40K.Combat.FullAimLostToReaction' };
        const taken = carried?.kind === 'full' && carried.fromLastTurn;
        return taken || isGM ? OPEN : { open: false, points: 0, reason: 'WH40K.Combat.FullAimNotTaken' };
    }
    if (carried?.kind === 'half' && !(carried.fromLastTurn && reacted)) return OPEN;
    return pointsLeft >= attackPoints + 1 ? { open: true, points: 1, reason: null } : { open: false, points: 1, reason: 'WH40K.Combat.HalfAimNeedsTwoHalves' };
}

/** The aim option a carried Aim selects when the dialog opens; `none` when there is nothing to use. */
export function preselectedAim(situation: AimSituation): AimKind | 'none' {
    const kind = situation.carried?.kind;
    if (kind === undefined || situation.pointsLeft === null) return 'none';
    const availability = aimAvailability(kind, situation);
    return availability.open && availability.points === 0 ? kind : 'none';
}
