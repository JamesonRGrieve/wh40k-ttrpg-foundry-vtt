/**
 * Per-turn action-economy tracking (#264). Stores each combatant's spent
 * actions on a combatant flag and resets it at the combatant's turn-start
 * boundary — subscribed through the shared turn-hook wrapper (#413), the single
 * place downstream features derive the turn boundary. Exposes the spend / view /
 * reset API the combat HUD, combat tab, and tracker sidebar call. The pure
 * budget model lives in {@link ./action-budget.ts}.
 *
 * Conservative: every read/write is guarded and resolves to a fresh budget on
 * error, so a flag quirk can never wedge combat.
 */

import { SYSTEM_ID } from '../constants.ts';
import {
    type ActionsSpent,
    type ActionKind,
    actionBudgetView,
    type ActionBudgetView,
    coerceActionsSpent,
    EMPTY_ACTIONS_SPENT,
    NO_REACTION_GRANTS,
    type ReactionGrants,
    refundAction,
    spendAction,
    spendEvasion,
} from './action-budget.ts';
import type { AttackPlan } from './attack-cost.ts';
import type { AttackSpend } from './card-undo.ts';
import { agedAim, type AimKind, type CarriedAim, parseCarriedAim } from './carried-aim.ts';
import { type CombatStance, NO_STANCE, parseStance } from './combat-stance.ts';
import { onTurnEnd, onTurnStart, type TurnCombatant } from './combat-turn-hooks.ts';
import { type ActionLimit, resolveActionLimit } from './condition-mechanics.ts';
import { activeConditionMechanics, type ConditionBearer } from './condition-registry.ts';
import { buildCharBonus, type CharacteristicSource } from './dynamic-modifiers.ts';
import { parseTurnAttacks, type TurnAttack } from './free-attacks.ts';
import { DECLARED_MOVE_FLAG } from './move-declaration.ts';
import { collectReactionGrants, type GrantingItem } from './reaction-grants.ts';
import type { FlagValue } from './scene-mechanisms.ts';
import { type ActorStateSource, collectActorStates } from './situation-tags.ts';

const ACTIONS_SPENT_FLAG = 'actionsSpentThisTurn';
/** What the combatant's actions this turn promised (combat-stance.ts); cleared at its next turn. */
const STANCE_FLAG = 'stance';
/** Set when the combatant takes a Reaction; cleared at the end of its own turn, so it spans the turns between. */
const REACTED_FLAG = 'reactedSinceLastTurn';
/** Set when the combatant takes Disengage; cleared at its next turn (#770). */
const DISENGAGED_FLAG = 'disengagedThisTurn';
/** Set when the GM takes the combatant out of its melee; cleared at its next turn. */
const OUT_OF_MELEE_FLAG = 'outOfMelee';
/** The Aim the combatant has paid for and not used (carried-aim.ts, #768). */
const AIM_FLAG = 'carriedAim';
/** The attacks the combatant made this turn (free-attacks.ts, #768). */
const ATTACKS_FLAG = 'attacksThisTurn';

// Kept minimal (no getFlag/setFlag) so Foundry's Combat/Combatant are structurally
// assignable to it; the flag accessor is reached via the cast below (its getFlag
// scope type is too narrow to put on the contravariant hook handler param).
type LooseCombatant = { id?: string | null; uuid?: string; actorId?: string | null; tokenId?: string | null; actor?: ConditionBearer | null | undefined };
type LooseCombat = {
    started?: boolean;
    round?: number | null;
    combatant?: LooseCombatant | null | undefined;
    combatants?: Iterable<LooseCombatant> | null | undefined;
};
type FlagAccessor = {
    /** The persisted budget this module writes: partial, or absent on a fresh combatant (coerceActionsSpent re-validates it). */
    getFlag?: (scope: string, key: string) => Partial<ActionsSpent> | null | undefined;
    setFlag?: (scope: string, key: string, value: ActionsSpent) => Promise<object>;
};

/** Read a combatant's spent-actions budget (fresh when unset / unreadable). */
export function readActionsSpent(combatant: LooseCombatant | null | undefined): ActionsSpent {
    return coerceActionsSpent((combatant as FlagAccessor | null | undefined)?.getFlag?.(SYSTEM_ID, ACTIONS_SPENT_FLAG));
}

/** Persist a combatant's spent-actions budget (no-op when setFlag is unavailable). */
function writeActionsSpent(combatant: LooseCombatant | null | undefined, spent: ActionsSpent): void {
    // Call ON the combatant so `this` binds — a detached `setFlag(...)` runs with
    // this=undefined and throws inside Foundry ("reading 'constructor' of undefined").
    const target = combatant as FlagAccessor | null | undefined;
    if (typeof target?.setFlag === 'function') void target.setFlag(SYSTEM_ID, ACTIONS_SPENT_FLAG, spent);
}

/**
 * Locate the combatant for an actor among the started combats: the one whose turn it is,
 * else the first in the combat this client views, else in any other. An actor can stand in
 * several (an old fight never ended, a second entry in one tracker), and an entry whose turn
 * is over must not answer for the one now acting. A combat still being set up has no turns,
 * so it has no budget either. With `tokenId` (an unlinked token's actor) it matches that token's
 * combatant, since copies of one creature share an actor id (#777); without one (a
 * linked actor) it matches by actor id.
 */
function findCombatant(actorId: string, tokenId: string | null = null): LooseCombatant | null {
    // `game.combat` is the combat on the scene THIS client views. A player looking at
    // another scene (their own map, a journal handout) has none there, yet their actor
    // still fights in the GM's started combat — and its Reaction must be read and spent
    // on that combatant, not silently skipped (#414). Prefer the viewed combat, then
    // any other started one that holds the actor.
    const g = (globalThis as { game?: { combat?: LooseCombat | null; combats?: Iterable<LooseCombat> | null } }).game;
    const viewed = g?.combat ?? null;
    const others = [...(g?.combats ?? [])].filter((combat) => combat !== viewed);
    const started = (viewed === null ? others : [viewed, ...others]).filter((combat) => combat.started === true);
    const own = started.flatMap((combat) =>
        [...(combat.combatants ?? [])]
            .filter((c) => (tokenId !== null ? c.tokenId === tokenId : c.actorId === actorId))
            .map((combatant) => ({ combatant, acting: combat.combatant === combatant })),
    );
    return (own.find((entry) => entry.acting) ?? own.at(0))?.combatant ?? null;
}

/**
 * The action limit the combatant's active conditions impose — the most
 * restrictive `system.actionLimit` among them (Stunned, Pinned, Grappled, …),
 * read from the condition documents rather than matched by name.
 */
function combatantActionLimit(combatant: LooseCombatant): ActionLimit {
    return resolveActionLimit(activeConditionMechanics(combatant.actor)).limit;
}

/** The actor surface the Reaction grants are read from: its items, characteristics and states. */
type GrantBearer = ActorStateSource & Partial<CharacteristicSource> & { readonly items?: Iterable<GrantingItem> };

/** The extra Reactions the combatant's actor gets from its talents, traits and gear (#776). */
function combatantReactionGrants(combatant: LooseCombatant): ReactionGrants {
    // Combatant#actor is a Foundry Actor; its items and characteristic lookup are read structurally.
    const actor = combatant.actor as GrantBearer | null | undefined;
    if (actor?.items === undefined || actor.getCharacteristicFuzzy === undefined) return NO_REACTION_GRANTS;
    const ctx = {
        charBonus: buildCharBonus({ getCharacteristicFuzzy: actor.getCharacteristicFuzzy.bind(actor) }),
        charTotal: {},
        dos: 0,
        pr: 0,
        cb: 0,
        level: 0,
        penetration: 0,
        armourPoints: 0,
    };
    return collectReactionGrants(actor.items, ctx, { states: collectActorStates(actor) });
}

/** The current action-budget readout for an actor's combatant (by token when given), or null if not in combat. */
export function actionBudgetForActor(actorId: string, tokenId: string | null = null): ActionBudgetView | null {
    try {
        const combatant = findCombatant(actorId, tokenId);
        return combatant ? actionBudgetView(readActionsSpent(combatant), combatantActionLimit(combatant), combatantReactionGrants(combatant)) : null;
    } catch (err) {
        console.error('WH40K | action economy (view) — ignoring', err);
        return null;
    }
}

/** The started combats, the one this client views first. */
function startedCombats(): LooseCombat[] {
    const g = (globalThis as { game?: { combat?: LooseCombat | null; combats?: Iterable<LooseCombat> | null } }).game;
    return [g?.combat ?? null, ...(g?.combats ?? [])].filter((combat): combat is LooseCombat => combat?.started === true);
}

/** Whether a combatant is the one whose turn it is, in any started combat. */
function isActing(combatant: LooseCombatant | null): boolean {
    return combatant !== null && startedCombats().some((combat) => combat.combatant === combatant);
}

/**
 * The actor's budget when it is the one acting now, else null: an attack made out of turn
 * (a free attack on a foe leaving melee, Overwatch) neither reads nor spends the budget (#768).
 */
export function turnBudgetForActor(actorId: string, tokenId: string | null = null): ActionBudgetView | null {
    return isActing(findCombatant(actorId, tokenId)) ? actionBudgetForActor(actorId, tokenId) : null;
}

/** Spend one action of `kind` for the given actor's combatant (by token when given). Returns the new view (or null). */
export function spendActionForActor(actorId: string, kind: ActionKind, tokenId: string | null = null): ActionBudgetView | null {
    try {
        const combatant = findCombatant(actorId, tokenId);
        if (!combatant) return null;
        const limit = combatantActionLimit(combatant);
        const grants = combatantReactionGrants(combatant);
        const next = spendAction(readActionsSpent(combatant), kind, limit, grants);
        writeActionsSpent(combatant, next);
        if (kind === 'reaction') void (combatant as StanceFlagAccessor).setFlag?.(SYSTEM_ID, REACTED_FLAG, true);
        if (kind !== 'free') dropAim(combatant);
        return actionBudgetView(next, limit, grants);
    } catch (err) {
        console.error('WH40K | action economy (spend) — ignoring', err);
        return null;
    }
}

/**
 * Give back one action of `kind` to the given actor's combatant (by token when given), as
 * when an action is undone (#778). Returns the new view (or null when not in combat).
 */
export function refundActionForActor(actorId: string, kind: ActionKind, tokenId: string | null = null): ActionBudgetView | null {
    return refundActionsForActor(actorId, [kind], tokenId);
}

/** Give back several actions at once, as when a move that took two Half Actions is undone (#768). */
export function refundActionsForActor(actorId: string, kinds: readonly ActionKind[], tokenId: string | null = null): ActionBudgetView | null {
    try {
        const combatant = findCombatant(actorId, tokenId);
        if (!combatant) return null;
        const next = kinds.reduce((spent, kind) => refundAction(spent, kind), readActionsSpent(combatant));
        writeActionsSpent(combatant, next);
        return actionBudgetView(next, combatantActionLimit(combatant), combatantReactionGrants(combatant));
    } catch (err) {
        console.error('WH40K | action economy (refund) — ignoring', err);
        return null;
    }
}

/**
 * Spend a Reaction on an Evasion (Dodge or Parry) for the given actor's combatant (by
 * token when given). An Evasion may use the Evasion-only Reactions a talent or item
 * grants (#776). Returns the new view (or null).
 */
export function spendEvasionForActor(actorId: string, tokenId: string | null = null): ActionBudgetView | null {
    try {
        const combatant = findCombatant(actorId, tokenId);
        if (!combatant) return null;
        const limit = combatantActionLimit(combatant);
        const grants = combatantReactionGrants(combatant);
        const next = spendEvasion(readActionsSpent(combatant), limit, grants);
        writeActionsSpent(combatant, next);
        void (combatant as StanceFlagAccessor).setFlag?.(SYSTEM_ID, REACTED_FLAG, true);
        dropAim(combatant);
        return actionBudgetView(next, limit, grants);
    } catch (err) {
        console.error('WH40K | action economy (evasion) — ignoring', err);
        return null;
    }
}

/** Reset an actor's combatant action budget (by token when given) to a fresh turn (HUD reset button). */
export function resetActionsForActor(actorId: string, tokenId: string | null = null): void {
    try {
        const combatant = findCombatant(actorId, tokenId);
        if (combatant) writeActionsSpent(combatant, { ...EMPTY_ACTIONS_SPENT });
    } catch (err) {
        console.error('WH40K | action economy (reset) — ignoring', err);
    }
}

/** Disengage's flag accessor on a combatant. */
type DisengageFlagAccessor = {
    getFlag?: (scope: string, key: string) => boolean | null | undefined;
    setFlag?: (scope: string, key: string, value: boolean | string) => Promise<object>;
};

/** Record that an actor's combatant (by token when given) took Disengage this turn (#770). */
export function markDisengaged(actorId: string, tokenId: string | null = null): void {
    try {
        const target = findCombatant(actorId, tokenId) as DisengageFlagAccessor | null;
        if (typeof target?.setFlag !== 'function') return;
        void target.setFlag(SYSTEM_ID, DISENGAGED_FLAG, true);
        // Disengage allows a Half Move out of melee this turn (#805).
        void target.setFlag(SYSTEM_ID, DECLARED_MOVE_FLAG, 'disengage');
    } catch (err) {
        console.error('WH40K | action economy (disengage) — ignoring', err);
    }
}

/** Whether an actor's combatant (by token when given) took Disengage this turn (#770). */
export function disengagedThisTurn(actorId: string, tokenId: string | null = null): boolean {
    try {
        const target = findCombatant(actorId, tokenId) as DisengageFlagAccessor | null;
        return target?.getFlag?.(SYSTEM_ID, DISENGAGED_FLAG) === true;
    } catch {
        return false;
    }
}

/** Take an actor's combatant (by token when given) out of its melee until its next turn, or put it back. Costs no action. */
export async function setOutOfMelee(actorId: string, tokenId: string | null, out: boolean): Promise<void> {
    await (findCombatant(actorId, tokenId) as DisengageFlagAccessor | null)?.setFlag?.(SYSTEM_ID, OUT_OF_MELEE_FLAG, out);
}

/** Whether the GM took a token's combatant out of its melee this round. */
export function isOutOfMelee(tokenId: string): boolean {
    return (findCombatant('', tokenId) as DisengageFlagAccessor | null)?.getFlag?.(SYSTEM_ID, OUT_OF_MELEE_FLAG) === true;
}

/** A combatant's stance and reaction flags. */
type StanceFlagAccessor = {
    getFlag?: (scope: string, key: string) => FlagValue;
    setFlag?: (scope: string, key: string, value: CombatStance | CarriedAim | readonly TurnAttack[] | boolean | null) => Promise<object>;
};

/** What an actor's combatant (by token when given) promised this turn; none outside combat. */
export function stanceForActor(actorId: string, tokenId: string | null = null): CombatStance {
    try {
        const combatant = findCombatant(actorId, tokenId) as StanceFlagAccessor | null;
        return parseStance(combatant?.getFlag?.(SYSTEM_ID, STANCE_FLAG));
    } catch {
        return NO_STANCE;
    }
}

/** Record an actor's combatant's stance (no-op outside combat). */
export async function writeStanceForActor(actorId: string, tokenId: string | null, stance: CombatStance): Promise<void> {
    const combatant = findCombatant(actorId, tokenId) as StanceFlagAccessor | null;
    await combatant?.setFlag?.(SYSTEM_ID, STANCE_FLAG, stance);
}

/** The Aim a combatant carries; null when none. */
function readAim(combatant: LooseCombatant | TurnCombatant | null): CarriedAim | null {
    return parseCarriedAim((combatant as StanceFlagAccessor | null)?.getFlag?.(SYSTEM_ID, AIM_FLAG));
}

/** Anything a combatant does before its attack throws a carried Aim away (#768). */
function dropAim(combatant: LooseCombatant): void {
    if (readAim(combatant) !== null) void (combatant as StanceFlagAccessor).setFlag?.(SYSTEM_ID, AIM_FLAG, null);
}

/** The Aim an actor's combatant (by token when given) has paid for and not used (#768). */
export function carriedAimForActor(actorId: string, tokenId: string | null = null): CarriedAim | null {
    try {
        return readAim(findCombatant(actorId, tokenId));
    } catch {
        return null;
    }
}

/** Take an Aim action: spend it, and carry its bonus to the combatant's next attack (#768). */
export async function takeAimForActor(actorId: string, kind: AimKind, tokenId: string | null = null): Promise<void> {
    const combatant = findCombatant(actorId, tokenId);
    if (combatant === null) return;
    spendActionForActor(actorId, kind, tokenId);
    await (combatant as StanceFlagAccessor).setFlag?.(SYSTEM_ID, AIM_FLAG, { kind, fromLastTurn: false });
}

/** The attacks an actor's combatant (by token when given) made this turn (#768). */
export function turnAttacksForActor(actorId: string, tokenId: string | null = null): TurnAttack[] {
    try {
        return parseTurnAttacks((findCombatant(actorId, tokenId) as StanceFlagAccessor | null)?.getFlag?.(SYSTEM_ID, ATTACKS_FLAG));
    } catch {
        return [];
    }
}

/**
 * Record an attack as it is rolled: spend its actions, use up a carried Aim, and remember it for the turn (#768).
 * Returns what it spent, for its card's Undo; null when it was made out of combat or out of turn.
 */
export async function recordAttackForActor(actorId: string, tokenId: string | null, plan: AttackPlan): Promise<AttackSpend | null> {
    const combatant = findCombatant(actorId, tokenId);
    if (combatant === null) return null;
    const aim = readAim(combatant);
    dropAim(combatant);
    const combat = startedCombats().find((entry) => entry.combatant === combatant);
    if (combat === undefined) return null;
    const limit = combatantActionLimit(combatant);
    const grants = combatantReactionGrants(combatant);
    let spent = readActionsSpent(combatant);
    const kinds: ActionKind[] = [];
    for (const kind of plan.spend) {
        const next = spendAction(spent, kind, limit, grants);
        // A GM may attack past the budget: what was not there to spend is not given back either.
        if (next !== spent) kinds.push(kind);
        spent = next;
    }
    writeActionsSpent(combatant, spent);
    const made: TurnAttack = { weaponId: plan.weaponId, action: plan.action, isMelee: plan.isMelee, freeKey: plan.freeKey };
    await (combatant as StanceFlagAccessor).setFlag?.(SYSTEM_ID, ATTACKS_FLAG, [...turnAttacksForActor(actorId, tokenId), made]);
    return { combatantUuid: combatant.uuid ?? '', round: combat.round ?? 0, kinds, weaponId: plan.weaponId, action: plan.action, aim };
}

/**
 * Give an undone attack's actions back, and forget the attack, while it is still the turn it
 * was made in. A turn that has passed, or one the GM has reset since, has nothing to give back.
 */
export async function refundAttack(spent: AttackSpend): Promise<void> {
    const combat = startedCombats().find((entry) => entry.combatant?.uuid === spent.combatantUuid && entry.round === spent.round);
    const combatant = combat?.combatant ?? null;
    if (combatant === null) return;
    const target = combatant as StanceFlagAccessor;
    const attacks = parseTurnAttacks(target.getFlag?.(SYSTEM_ID, ATTACKS_FLAG));
    const index = attacks.findLastIndex((made) => made.weaponId === spent.weaponId && made.action === spent.action);
    if (index < 0) return;
    writeActionsSpent(
        combatant,
        spent.kinds.reduce((left, kind) => refundAction(left, kind), readActionsSpent(combatant)),
    );
    await target.setFlag?.(SYSTEM_ID, ATTACKS_FLAG, attacks.toSpliced(index, 1));
    if (spent.aim !== null) await target.setFlag?.(SYSTEM_ID, AIM_FLAG, spent.aim);
}

/** Whether an actor's combatant took a Reaction since its own last turn ended (a carried Aim is lost). */
export function reactedSinceLastTurn(actorId: string, tokenId: string | null = null): boolean {
    try {
        const combatant = findCombatant(actorId, tokenId) as StanceFlagAccessor | null;
        return combatant?.getFlag?.(SYSTEM_ID, REACTED_FLAG) === true;
    } catch {
        return false;
    }
}

/** Reset the starting combatant's budget (Full/Half/Free + Reaction) and Disengage for a fresh turn. */
function resetOnTurnStart(combatant: TurnCombatant | null): void {
    try {
        if (combatant === null) return;
        writeActionsSpent(combatant, { ...EMPTY_ACTIONS_SPENT });
        const target = combatant as DisengageFlagAccessor;
        if (target.getFlag?.(SYSTEM_ID, DISENGAGED_FLAG) === true && typeof target.setFlag === 'function')
            void target.setFlag(SYSTEM_ID, DISENGAGED_FLAG, false);
        if (target.getFlag?.(SYSTEM_ID, OUT_OF_MELEE_FLAG) === true) void target.setFlag?.(SYSTEM_ID, OUT_OF_MELEE_FLAG, false);
        const stanceTarget = combatant as StanceFlagAccessor;
        if (stanceTarget.getFlag?.(SYSTEM_ID, STANCE_FLAG) != null) void stanceTarget.setFlag?.(SYSTEM_ID, STANCE_FLAG, NO_STANCE);
        // An Aim taken last turn carries in for this turn's attack; an older one is gone (#768).
        const aim = readAim(combatant);
        if (aim !== null) void stanceTarget.setFlag?.(SYSTEM_ID, AIM_FLAG, agedAim(aim));
        if (parseTurnAttacks(stanceTarget.getFlag?.(SYSTEM_ID, ATTACKS_FLAG)).length > 0) void stanceTarget.setFlag?.(SYSTEM_ID, ATTACKS_FLAG, []);
    } catch (err) {
        console.error('WH40K | action economy (turn reset) — ignoring', err);
    }
}

/** Register the per-turn action-economy reset via the shared turn-start hook (#413). */
export function registerActionEconomy(): void {
    onTurnStart(resetOnTurnStart);
    // A Reaction taken between two of the combatant's turns spends an Aim carried across them.
    onTurnEnd((combatant: TurnCombatant | null) => {
        const target = combatant as StanceFlagAccessor | null;
        if (target?.getFlag?.(SYSTEM_ID, REACTED_FLAG) === true) void target.setFlag?.(SYSTEM_ID, REACTED_FLAG, false);
    });
}
