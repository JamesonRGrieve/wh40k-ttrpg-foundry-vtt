/**
 * @file Attacks that cost no action this turn (#768).
 *
 * - A granted free attack: an item's `grantedEffects` entry of kind `freeAttack` whose
 *   trigger is the Move action (Desperado's Move and Shoot). Once the bearer has moved, one
 *   Standard Attack with the weapon class the grant names is a Free Action, once a round.
 * - The two-weapon follow-up: after a Half Action attack, a character with the matching
 *   Two-Weapon Wielder makes the same attack with the other weapon as a Free Action.
 *
 * Pure: the combatant's record of this turn's attacks is kept by `action-economy.ts`.
 */

import type { GrantedEffectEntry } from '../data/shared/modifiers-template.ts';
import { type DynamicModifierItemLike, hookApplies } from './dynamic-modifiers.ts';
import type { FlagValue } from './scene-mechanisms.ts';
import { resolveTwoWeaponRefocus, type TwoWeaponAttackMode, type TwoWeaponTalent } from './two-weapon-fighting.ts';

/** The trigger a move satisfies, as `grantedEffects` names the Move action. */
const MOVE_ACTION = 'Move';
const STANDARD_ATTACK = 'Standard Attack';
/** The record key of the two-weapon follow-up. */
const OFF_HAND_KEY = 'off-hand';

/** An attack already made this turn. */
export interface TurnAttack {
    readonly weaponId: string;
    readonly action: string;
    readonly isMelee: boolean;
    /** The free attack it used, or null when it was paid for. */
    readonly freeKey: string | null;
}

/** This turn's attacks from their combatant flag; malformed entries are dropped. */
export function parseTurnAttacks(raw: FlagValue): TurnAttack[] {
    if (!Array.isArray(raw)) return [];
    return (raw as readonly FlagValue[]).flatMap((entry) => {
        if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return [];
        const { weaponId, action, isMelee, freeKey } = entry as { readonly [field: string]: FlagValue };
        if (typeof weaponId !== 'string' || typeof action !== 'string') return [];
        return [{ weaponId, action, isMelee: isMelee === true, freeKey: typeof freeKey === 'string' ? freeKey : null }];
    });
}

/** The attack being planned, and what its turn has held so far. */
export interface FreeAttackContext {
    readonly items: Iterable<DynamicModifierItemLike>;
    readonly talents: readonly TwoWeaponTalent[];
    readonly weapon: { readonly id: string; readonly weaponClass: string; readonly isMelee: boolean };
    readonly action: string;
    /** Whether the attacker has taken the Move action this turn. */
    readonly moved: boolean;
    readonly attacks: readonly TurnAttack[];
}

/** A free attack on offer: the key that marks it used, and the rule's name (null for the two-weapon follow-up). */
export interface FreeAttack {
    readonly key: string;
    readonly name: string | null;
}

function grantFits(grant: GrantedEffectEntry, ctx: FreeAttackContext): boolean {
    return (
        grant.kind === 'freeAttack' && (grant.weaponClass === '' || grant.weaponClass === ctx.weapon.weaponClass) && hookApplies(grant, { action: MOVE_ACTION })
    );
}

/** The unused free attack a grant gives after a move, or null. */
function grantedFreeAttack(ctx: FreeAttackContext): FreeAttack | null {
    if (!ctx.moved || ctx.action !== STANDARD_ATTACK) return null;
    for (const item of ctx.items) {
        for (const grant of item.system.modifiers?.grantedEffects ?? []) {
            const used = ctx.attacks.some((attack) => attack.freeKey === grant.name);
            if (!used && grantFits(grant, ctx)) return { key: grant.name, name: grant.name };
        }
    }
    return null;
}

/** The two-weapon follow-up, when the last paid attack this turn opens one for this weapon. */
function offHandFollowUp(ctx: FreeAttackContext): FreeAttack | null {
    if (ctx.attacks.some((attack) => attack.freeKey === OFF_HAND_KEY)) return null;
    const lastPaid = ctx.attacks.filter((attack) => attack.freeKey === null).at(-1);
    if (lastPaid === undefined || lastPaid.weaponId === ctx.weapon.id) return null;
    if (lastPaid.action !== ctx.action || lastPaid.isMelee !== ctx.weapon.isMelee) return null;
    // The resolver answers "not granted" for any action that is not a two-weapon opener.
    const plan = resolveTwoWeaponRefocus({ isMelee: ctx.weapon.isMelee, talents: ctx.talents, mode: ctx.action as TwoWeaponAttackMode });
    return plan.granted ? { key: OFF_HAND_KEY, name: null } : null;
}

/** The free attack this attack would use, or null when it must be paid for. */
export function freeAttackFor(ctx: FreeAttackContext): FreeAttack | null {
    return offHandFollowUp(ctx) ?? grantedFreeAttack(ctx);
}
