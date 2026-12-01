/**
 * @file What a combatant's actions this turn promise until its next turn (DH2 Core,
 * Combat Actions), as one record on the combatant:
 * - All Out Attack: the attacker gives up its Evasion until its next turn.
 * - Guarded Action: +10 to all its Evasion tests until its next turn.
 * - Defensive Stance: one extra Reaction (Evasion only) until its next turn, and
 *   opponents take -20 to Weapon Skill tests to attack it.
 * - Feint: won against a target, the attacker's next melee Standard Attack against
 *   that target this turn cannot be Evaded.
 * The record clears at the start of the combatant's next turn. Separately, a combatant
 * that takes a Reaction loses an Aim it carried from its last turn (a Full Aim).
 *
 * Pure: `action-economy.ts` keeps the record on the combatant and the dialogs read it.
 */

import type { I18nKey } from '../types/i18n-keys';
import type { FlagValue } from './scene-mechanisms.ts';

/** What a combatant's turn promised. */
export interface CombatStance {
    readonly allOutAttack: boolean;
    readonly guarded: boolean;
    readonly defensiveStance: boolean;
    /** Token ids the combatant has won a Feint against this turn. */
    readonly feintTargets: readonly string[];
}

/** No stance taken. */
export const NO_STANCE: CombatStance = { allOutAttack: false, guarded: false, defensiveStance: false, feintTargets: [] };

/** The combat actions that set a stance, by their canonical names. */
const ALL_OUT_ATTACK = 'All Out Attack';
const GUARDED_ACTIONS: ReadonlySet<string> = new Set(['Guarded Action', 'Guarded Attack']);
const DEFENSIVE_STANCE = 'Defensive Stance';
const FEINT = 'Feint';
const STANDARD_ATTACK = 'Standard Attack';

function field(source: object, key: string): FlagValue {
    return key in source ? (source as { readonly [field: string]: FlagValue })[key] : undefined;
}

/** A stance from its combatant flag; none when absent or malformed. */
export function parseStance(raw: FlagValue): CombatStance {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return NO_STANCE;
    const feint = field(raw, 'feintTargets');
    return {
        allOutAttack: field(raw, 'allOutAttack') === true,
        guarded: field(raw, 'guarded') === true,
        defensiveStance: field(raw, 'defensiveStance') === true,
        feintTargets: Array.isArray(feint) ? (feint as readonly FlagValue[]).filter((id): id is string => typeof id === 'string') : [],
    };
}

/**
 * The stance after the combatant takes `action`. A Feint it won adds the target; any
 * other action spends a Feint (the advantage holds only for the very next action).
 */
export function stanceAfterAction(stance: CombatStance, action: string, wonFeintAgainst: string | null = null): CombatStance {
    const feintTargets = action === FEINT && wonFeintAgainst !== null ? [...stance.feintTargets, wonFeintAgainst] : action === FEINT ? stance.feintTargets : [];
    return {
        allOutAttack: stance.allOutAttack || action === ALL_OUT_ATTACK,
        guarded: stance.guarded || GUARDED_ACTIONS.has(action),
        defensiveStance: stance.defensiveStance || action === DEFENSIVE_STANCE,
        feintTargets,
    };
}

/** Why the defender's stance bars it from Evading, or null. */
export function stanceEvasionBlock(stance: CombatStance): I18nKey | null {
    return stance.allOutAttack ? 'WH40K.Evasion.Blocked.AllOutAttack' : null;
}

/** Whether the attacker's Feint makes this attack unevadable: a melee Standard Attack against a target it out-feinted. */
export function feintMakesUnevadable(attacker: CombatStance, action: string, isMelee: boolean, targetTokenId: string | null): boolean {
    return isMelee && action === STANDARD_ATTACK && targetTokenId !== null && attacker.feintTargets.includes(targetTokenId);
}

/** The bonus the defender's stance gives its Evasion tests. */
export function stanceEvasionBonus(stance: CombatStance): number {
    return stance.guarded ? 10 : 0;
}

/** Extra Reactions the stance gives (Evasion only). */
export function stanceExtraReactions(stance: CombatStance): number {
    return stance.defensiveStance ? 1 : 0;
}

/** The modifier an attacker takes for the target's stance: -20 WS against a Defensive Stance. */
export function stanceAttackPenalty(target: CombatStance, isMelee: boolean): number {
    return isMelee && target.defensiveStance ? -20 : 0;
}

/** Whether a Full Aim carried from the last turn is lost: the combatant took a Reaction since. */
export function fullAimLost(reactedSinceLastTurn: boolean): boolean {
    return reactedSinceLastTurn;
}
