/**
 * @file Regeneration and Reanimation in play: the tests a creature's `recovery` traits call
 * for in combat (`rules/recovery.ts`), rolled on the active GM's client, applied, and
 * posted on a card the GM can re-roll or overrule.
 *
 * - A living creature tests at the start of its turn.
 * - Every downed creature of the encounter tests when a round ends, on one shared card.
 *
 * A creature that can still reanimate keeps its body: the loot pile a dead NPC becomes
 * waits until it is down for good. That is settled one round after the failure that ended
 * it (so the GM can still overrule that roll) or when the encounter ends.
 */

import { GRENADE_LABELS } from '../applications/prompts/grenade-labels.ts';
import { buildRecoveryCard, type RecoveryCard, type RecoveryCardEntry } from '../applications/prompts/recovery-card-view.ts';
import { DEAD_STATUS_ID, SYSTEM_ID, UNCONSCIOUS_STATUS_ID } from '../constants.ts';
import { emitChatFromTemplate, printedDegrees, resolveDegreesMethod, roll1d100 } from '../rolls/roll-helpers.ts';
import { onTurnEnd, onTurnStart, type TurnCombat, type TurnCombatant } from '../rules/combat-turn-hooks.ts';
import { bearerLine, conditionEffectData } from '../rules/condition-registry.ts';
import {
    type Recovery,
    type RecoveryGain,
    type RecoveryHealth,
    type RecoveryItem,
    type RecoveryKind,
    type RecoveryTestResult,
    recoveriesOf,
    recoveryApplies,
    recoveryGain,
    resolveRecoveryTest,
} from '../rules/recovery.ts';
import { onClickOnce } from './click-once.ts';

/** The card's template. */
export const RECOVERY_CARD_TEMPLATE = 'systems/wh40k-rpg/templates/chat/recovery-chat.hbs';
/** The flag on a card that holds its tests, for the GM's rulings. */
export const RECOVERY_CARD_FLAG = 'recovery';
/** The flag on a creature whose reanimation has failed for good: the round it happened in. */
export const RECOVERY_OVER_FLAG = 'recoveryOver';

/** The actor surface recovery reads and writes. */
export interface RecoveringActor {
    readonly name: string;
    readonly uuid: string;
    readonly items: Iterable<RecoveryItem>;
    readonly statuses: ReadonlySet<string>;
    readonly effects: Iterable<{ readonly id: string | null; readonly statuses: ReadonlySet<string> }>;
    readonly token?: { readonly name?: string | null } | null | undefined;
    readonly system: {
        readonly wounds?: { readonly value: number; readonly max: number; readonly critical: number } | undefined;
        readonly characteristics?: Readonly<Record<string, { readonly total: number } | undefined>> | undefined;
        readonly horde?: { readonly enabled: boolean; readonly magnitude: { readonly current: number; readonly max: number } } | undefined;
    };
    update: (data: Record<string, number>) => Promise<object | undefined>;
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[]) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[]) => Promise<object[]>;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Document.getFlag returns the stored flag untyped; roundOver narrows it
    getFlag: (scope: typeof SYSTEM_ID, key: string) => unknown;
    setFlag: (scope: typeof SYSTEM_ID, key: string, value: number) => Promise<object>;
    unsetFlag: (scope: typeof SYSTEM_ID, key: string) => Promise<object>;
}

/** One test as its card stores it. */
export interface StoredRecovery {
    actorUuid: string;
    creature: string;
    recovery: Recovery;
    /** The health the test started from; a ruling starts from it again. */
    before: RecoveryHealth;
    /** What a pass wrote, or null. */
    gain: RecoveryGain | null;
    result: RecoveryTestResult;
    round: number;
    overridden: boolean;
}

/** Turns a body that is down for good into its loot pile. */
export type SettleBody = (actor: RecoveringActor) => Promise<void>;

const DOWN_STATUSES = [DEAD_STATUS_ID, UNCONSCIOUS_STATUS_ID];

/** The actor's health, or null for one without Wounds. */
function healthOf(actor: RecoveringActor): RecoveryHealth | null {
    const { wounds, horde } = actor.system;
    if (wounds === undefined) return null;
    return {
        wounds: wounds.value,
        maxWounds: wounds.max,
        critical: wounds.critical,
        magnitude: horde?.enabled === true ? { current: horde.magnitude.current, max: horde.magnitude.max } : null,
        down: DOWN_STATUSES.some((status) => actor.statuses.has(status)),
    };
}

/** The round a creature's reanimation failed for good in, or null while it can still rise. */
function roundOver(actor: RecoveringActor): number | null {
    const flag = actor.getFlag(SYSTEM_ID, RECOVERY_OVER_FLAG);
    return typeof flag === 'number' ? flag : null;
}

/** The combatant's actor: an unlinked token's own. */
function actorOf(combatant: TurnCombatant | null): RecoveringActor | null {
    const actor = (combatant as { actor?: RecoveringActor | null } | null)?.actor;
    return actor ?? null;
}

/** The recovery of `kind` that applies to the actor now, with its health. */
function dueRecovery(actor: RecoveringActor, kind: RecoveryKind): { recovery: Recovery; health: RecoveryHealth } | null {
    const recovery = recoveriesOf(actor.items)[kind];
    const health = healthOf(actor);
    if (recovery === undefined || health === null || !recoveryApplies(recovery, health)) return null;
    if (kind === 'reanimation' && roundOver(actor) !== null) return null;
    return { recovery, health };
}

/** Write a health total on the actor. */
async function writeHealth(actor: RecoveringActor, health: { wounds: number; critical: number; magnitude: number | null }): Promise<void> {
    await actor.update({
        'system.wounds.value': health.wounds,
        'system.wounds.critical': health.critical,
        ...(health.magnitude === null ? {} : { 'system.horde.magnitude.current': health.magnitude }),
    });
}

/** Apply a passed test: the creature heals, and a downed one stands up. */
async function applyGain(actor: RecoveringActor, gain: RecoveryGain): Promise<void> {
    await writeHealth(actor, gain);
    const ids = [...actor.effects].filter((effect) => DOWN_STATUSES.some((status) => effect.statuses.has(status))).flatMap((effect) => effect.id ?? []);
    if (ids.length > 0) await actor.deleteEmbeddedDocuments('ActiveEffect', ids);
}

/** Put a creature back as it was before a test the GM is overruling. */
async function revert(actor: RecoveringActor, stored: StoredRecovery): Promise<void> {
    if (roundOver(actor) !== null) await actor.unsetFlag(SYSTEM_ID, RECOVERY_OVER_FLAG);
    if (stored.gain === null) return;
    const { before } = stored;
    await writeHealth(actor, { wounds: before.wounds, critical: before.critical, magnitude: before.magnitude?.current ?? null });
    if (!before.down || actor.statuses.has(DEAD_STATUS_ID)) return;
    const dead = conditionEffectData(DEAD_STATUS_ID, bearerLine(actor));
    if (dead !== null) await actor.createEmbeddedDocuments('ActiveEffect', [dead]);
}

/** Roll (or rule) one test and write what it did. */
async function takeTest(
    actor: RecoveringActor,
    due: { recovery: Recovery; health: RecoveryHealth },
    round: number,
    rolls: Roll[],
    forced: boolean | null,
): Promise<StoredRecovery> {
    const { recovery, health } = due;
    const base = actor.system.characteristics?.[recovery.characteristic]?.total ?? 0;
    let result: RecoveryTestResult;
    if (forced === null) {
        const d100 = await roll1d100();
        rolls.push(d100);
        const method = resolveDegreesMethod(bearerLine(actor));
        const countFailure = (target: number, roll: number): number => printedDegrees(method, false, target, roll);
        result = resolveRecoveryTest(recovery, base, { roll: d100.total ?? 100, countFailure });
    } else result = resolveRecoveryTest(recovery, base, { forced });
    const gain = result.passed ? recoveryGain(recovery, health) : null;
    if (gain !== null) await applyGain(actor, gain);
    if (result.over) await actor.setFlag(SYSTEM_ID, RECOVERY_OVER_FLAG, round);
    return { actorUuid: actor.uuid, creature: actor.token?.name ?? actor.name, recovery, before: health, gain, result, round, overridden: forced !== null };
}

/** The card for its stored tests. */
export function recoveryCardOf(rows: readonly StoredRecovery[]): RecoveryCard {
    const entries: RecoveryCardEntry[] = rows.map((row) => ({
        creature: row.creature,
        trait: row.recovery.name,
        kind: row.recovery.kind,
        characteristic: row.recovery.characteristic,
        result: row.result,
        regained: row.gain?.regained ?? 0,
        horde: row.before.magnitude !== null,
        overridden: row.overridden,
    }));
    return buildRecoveryCard(entries, GRENADE_LABELS);
}

/** Take the tests of `kind` the actors are due, and post them on one card. */
export async function runRecovery(actors: Iterable<RecoveringActor>, kind: RecoveryKind, round: number): Promise<StoredRecovery[]> {
    const rolls: Roll[] = [];
    const rows: StoredRecovery[] = [];
    for (const actor of actors) {
        const due = dueRecovery(actor, kind);
        // eslint-disable-next-line no-await-in-loop -- sequential by design: each creature's roll and writes land in card order
        if (due !== null) rows.push(await takeTest(actor, due, round, rolls, null));
    }
    if (rows.length > 0) await emitChatFromTemplate(RECOVERY_CARD_TEMPLATE, { ...recoveryCardOf(rows) }, { rolls, flags: { [RECOVERY_CARD_FLAG]: rows } });
    return rows;
}

/** Whether a dead creature's body must stay: it is in a running encounter and can still reanimate. */
export function awaitsReanimation(actor: RecoveringActor): boolean {
    if (roundOver(actor) !== null) return false;
    const combat = game.combat;
    if (combat?.started !== true) return false;
    const fighting = [...combat.combatants].some((combatant) => combatant.actor?.uuid === actor.uuid);
    return fighting && (recoveriesOf(actor.items).reanimation?.rating ?? 0) > 0;
}

/** Whether a dead creature had a reanimation to wait for, so its body is still to be settled. */
function bodyWaited(actor: RecoveringActor): boolean {
    return actor.statuses.has(DEAD_STATUS_ID) && recoveriesOf(actor.items).reanimation !== undefined;
}

/** The round last tested per encounter, so stepping the tracker back and forth never tests a round twice. */
const testedRounds = new Map<string, number>();

/** The encounter's id and rounds, off the live Combat. */
function roundsOf(combat: TurnCombat): { id: string; now: number; before: number; combatants: TurnCombatant[] } {
    const { id, round } = combat as { id?: string | null; round?: number | null };
    return { id: id ?? '', now: round ?? 0, before: combat.previous?.round ?? 0, combatants: [...(combat.combatants ?? [])] };
}

/** Whether `key` has not been tested for `round` yet; marks it tested. */
function firstTime(key: string, round: number): boolean {
    if ((testedRounds.get(key) ?? 0) >= round) return false;
    testedRounds.set(key, round);
    return true;
}

/** The end of a round: settle the bodies down for good since an earlier round, then test the downed. */
export async function endOfRound(combatants: readonly TurnCombatant[], endedRound: number, settle: SettleBody): Promise<void> {
    const actors = combatants.flatMap((combatant) => actorOf(combatant) ?? []);
    for (const actor of actors) {
        const over = roundOver(actor);
        // eslint-disable-next-line no-await-in-loop -- sequential by design: each body becomes its pile in turn
        if (over !== null && over < endedRound && actor.statuses.has(DEAD_STATUS_ID)) await settle(actor);
    }
    await runRecovery(actors, 'reanimation', endedRound);
}

/** Subscribe the tests to the turn hooks, and the waiting bodies to the end of the encounter. */
export function registerRecovery(settle: SettleBody): void {
    const report = (error: Error): void => console.error('recovery: test failed', error);
    onTurnStart((combatant, combat) => {
        const actor = actorOf(combatant);
        const { id, now } = roundsOf(combat);
        if (actor === null || now === 0 || !firstTime(`${id}.${combatant?.id ?? ''}`, now)) return;
        runRecovery([actor], 'regeneration', now).catch(report);
    });
    onTurnEnd((_combatant, combat) => {
        const { id, now, before, combatants } = roundsOf(combat);
        if (before === 0 || now <= before || !firstTime(id, before)) return;
        endOfRound(combatants, before, settle).catch(report);
    });
    Hooks.on('deleteCombat', (combat: TurnCombat) => {
        if (game.users.activeGM?.isSelf !== true) return;
        for (const combatant of combat.combatants ?? []) {
            const actor = actorOf(combatant);
            // The encounter is over and nothing rolls any more: what is still down stays down.
            if (actor !== null && bodyWaited(actor)) settle(actor).catch(report);
        }
    });
}

/** The tests a card stores (an absent or malformed flag holds none). */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the chat message flag Foundry's getFlag returns untyped
export function readRecoveryCard(raw: unknown): StoredRecovery[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter((row): row is StoredRecovery => typeof row === 'object' && row !== null && 'actorUuid' in row && 'recovery' in row && 'before' in row);
}

/** The GM's ruling on one test: undo what it wrote, then take it again or rule its outcome. */
export async function reruleRecovery(
    rows: readonly StoredRecovery[],
    index: number,
    ruling: 'reroll' | 'pass' | 'fail',
    resolve: (uuid: string) => Promise<RecoveringActor | null>,
): Promise<StoredRecovery[] | null> {
    const row = rows.at(index);
    const actor = row === undefined ? null : await resolve(row.actorUuid);
    if (row === undefined || actor === null) return null;
    await revert(actor, row);
    const next = await takeTest(actor, { recovery: row.recovery, health: row.before }, row.round, [], ruling === 'reroll' ? null : ruling === 'pass');
    return rows.map((stored, i) => (i === index ? next : stored));
}

/** Wire a card's GM controls; other users see the card without them. */
export function wireRecoveryCard(message: ChatMessage, html: HTMLElement): void {
    const rows = readRecoveryCard(message.getFlag(SYSTEM_ID, RECOVERY_CARD_FLAG));
    if (rows.length === 0) return;
    for (const control of html.querySelectorAll<HTMLElement>('[data-recovery-ruling]')) {
        if (!game.user.isGM) {
            control.remove();
            continue;
        }
        onClickOnce(control, async () => {
            const ruling = control.dataset['recoveryRuling'];
            if (ruling !== 'reroll' && ruling !== 'pass' && ruling !== 'fail') return;
            // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Foundry's untyped document; the card's uuid names an Actor
            const resolve = async (uuid: string): Promise<RecoveringActor | null> => (await fromUuid(uuid)) as unknown as RecoveringActor | null;
            const next = await reruleRecovery(rows, Number(control.dataset['recoveryIndex']), ruling, resolve);
            if (next === null) return;
            const content = await foundry.applications.handlebars.renderTemplate(RECOVERY_CARD_TEMPLATE, { ...recoveryCardOf(next) });
            await message.update({ content, flags: { [SYSTEM_ID]: { [RECOVERY_CARD_FLAG]: next } } });
        });
    }
}
