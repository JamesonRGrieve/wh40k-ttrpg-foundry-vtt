/**
 * Target-selection helpers for the unified roll dialog (#393 / #400).
 *
 * The modifiers a target's CONDITIONS impose on its attackers (Prone, Stunned,
 * Unaware, Helpless, …) are not selected here: they are authored on each
 * condition document (`system.targeted` / `system.helplessTarget`) and applied by
 * the Path B collector `rules/targeted-conditions.ts` and the attack resolution.
 * This module keeps the content-agnostic target-list ordering and the homebrew
 * self-target rule.
 */

/* -------------------------------------------------------------------------- */
/*  Target-list disposition ordering + colour (#400)                          */
/* -------------------------------------------------------------------------- */

/** Disposition bucket a target row belongs to, in list order. `self` is the
 *  attacker's own token and always sorts last regardless of its disposition. */
export type TargetDispositionGroup = 'hostile' | 'neutral' | 'friendly' | 'self';

/** Sort order for the target dropdown: hostiles first, self last (#400). */
export const TARGET_GROUP_ORDER: Readonly<Record<TargetDispositionGroup, number>> = {
    hostile: 0,
    neutral: 1,
    friendly: 2,
    self: 3,
};

/** Per-group text colour utility for the dropdown option (red / white / green /
 *  yellow, #400). Literal Tailwind classes so the static scan emits them. */
export const TARGET_GROUP_COLOR_CLASS: Readonly<Record<TargetDispositionGroup, string>> = {
    hostile: 'tw-text-red-400',
    neutral: 'tw-text-white',
    friendly: 'tw-text-green-400',
    self: 'tw-text-yellow-300',
};

/**
 * Classify a combatant target by its token disposition, with the attacker's own
 * token (`isSelf`) overriding to the `self` group. Disposition values follow
 * Foundry's `CONST.TOKEN_DISPOSITIONS` (HOSTILE -1, NEUTRAL 0, FRIENDLY 1);
 * anything else (SECRET, unset) falls back to neutral. Pure.
 */
export function targetDispositionGroup(disposition: number | null | undefined, isSelf: boolean): TargetDispositionGroup {
    if (isSelf) return 'self';
    if (disposition === 1) return 'friendly';
    if (disposition === -1) return 'hostile';
    return 'neutral';
}

/**
 * Whether the roller may see a target token's name: a GM always, a player when
 * it owns the token, when the GM has not hidden it in the turn order, and when
 * the token's nameplate shows to everyone (`publicNameplate`: the token's name
 * display mode is Hover or Always). Otherwise the dropdown names it only by its
 * disposition group, so an NPC the party has not met is not named there. Pure.
 */
export function targetNameKnown(viewer: { isGM: boolean; isOwner: boolean }, token: { hiddenInTurnOrder: boolean; publicNameplate: boolean }): boolean {
    if (viewer.isGM || viewer.isOwner) return true;
    return !token.hiddenInTurnOrder && token.publicNameplate;
}

/** One combatant as the target dropdown reads it. */
export interface RosterCombatant {
    id: string | null | undefined;
    name: string | null | undefined;
    actorId: string | null | undefined;
    tokenId?: string | null | undefined;
    disposition?: number | null | undefined;
    /** False when the roller cannot see this token (hidden, or outside its vision): it is left off the list. */
    seen?: boolean;
}

/**
 * An encounter's combatants, then the scene's tokens that are not in it, for a test that
 * may be made against anyone present (an opposed test, a skill use on a target). Pure.
 */
export function withTokensOutsideCombat(combatants: readonly RosterCombatant[], sceneTokens: readonly RosterCombatant[]): RosterCombatant[] {
    const fighting = new Set(combatants.map((c) => c.tokenId));
    return [...combatants, ...sceneTokens.filter((token) => !fighting.has(token.tokenId))];
}

/** One target-dropdown row. */
export interface RosterRow {
    id: string;
    name: string;
    isSelected: boolean;
    group: TargetDispositionGroup;
    colorClass: string;
    /** Greyed out: the chosen attack can't reach this target (a Charge out of range, #806). */
    disabled?: boolean;
    /** Why the row is greyed out. */
    note?: string;
}

/**
 * The target dropdown's rows (#250): every combatant with an id, ordered hostile →
 * neutral → friendly → self (#400), combat order kept within a group, each with its
 * colour class. The selected row is the targeted token's when that is known, since
 * copies of one creature share an actor (#764); otherwise the target actor's.
 * Pure.
 */
export function buildTargetRoster(
    combatants: ReadonlyArray<RosterCombatant>,
    target: { actorId: string | null; tokenId: string | null },
    sourceActorId: string | null,
): RosterRow[] {
    const rows: RosterRow[] = [];
    for (const c of combatants) {
        const id = c.id ?? '';
        if (id === '') continue;
        const isSelf = c.actorId != null && sourceActorId != null && c.actorId === sourceActorId;
        const group = targetDispositionGroup(c.disposition, isSelf);
        const isSelected = target.tokenId !== null ? c.tokenId === target.tokenId : c.actorId != null && c.actorId === target.actorId;
        // A token the roller can't see is not offered (a hidden enemy, one out of sight); one
        // already targeted, or the roller's own, stays so the dialog never loses its target.
        if (c.seen === false && !isSelected && !isSelf) continue;
        rows.push({ id, name: c.name ?? '', isSelected, group, colorClass: TARGET_GROUP_COLOR_CLASS[group] });
    }
    // Array.prototype.sort is stable, so combat order holds within each group.
    return rows.sort((a, b) => TARGET_GROUP_ORDER[a.group] - TARGET_GROUP_ORDER[b.group]);
}

/**
 * Whether the homebrew self-target treatment applies (#393): the setting is on
 * AND the chosen target actor is the attacker themselves. When true the dialog
 * skips the enemy-defence situationals and the target-size modifier (they don't
 * apply to oneself); point-blank range still follows from the zero self-distance.
 * Pure — the caller supplies the resolved setting flag and the two actor ids.
 */
export function shouldSkipSelfTargetDefenderMods(homebrewSelfTargeting: boolean, targetActorId: string | null, sourceActorId: string | null): boolean {
    return homebrewSelfTargeting && targetActorId !== null && sourceActorId !== null && targetActorId === sourceActorId;
}
