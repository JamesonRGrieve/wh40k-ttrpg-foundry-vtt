/**
 * @file Resolving the tests a hit demands of its target (#769): a weapon quality's
 * (Toxic, Concussive, Snare, Shocking, Flame, …) and a Critical Damage row's "test or …"
 * clauses. Each test is rolled for the target as the hit lands, its consequence applied
 * (the condition for its duration, Fatigue, characteristic damage, extra damage through
 * the damage pipeline, a roll on the effect table), and a card lists every test with its
 * formula and outcome. The GM can re-roll a test or override its outcome from the card.
 *
 * A test the book times to the end of the target's turn (DH2 Toxic) waits on the target
 * as a flag and resolves when its turn ends, once per source per round.
 *
 * What is tested and what a failure does is content (`rules/hit-test.ts`); the dice, the
 * chat poster and the damage writer come in through {@link HitTestIo}, so this module
 * stays outside the damage pipeline's import cycle.
 */

import { GRENADE_LABELS } from '../applications/prompts/grenade-labels.ts';
import { buildHitTestResultsCard, type HitTestCardEntry, type HitTestResultsCard } from '../applications/prompts/hit-test-results-view.ts';
import { SYSTEM_ID } from '../constants.ts';
import { bearerLine, conditionEffectData, type EffectOptions } from '../rules/condition-registry.ts';
import {
    type HitQuality,
    type HitTestDamageDealt,
    type HitTestData,
    type HitTestHit,
    type HitTestInput,
    type HitTestResult,
    hitTestApplies,
    hitTestDealsCharacteristicDamage,
    hitTestFromRaw,
    hitTestHasTest,
    hitTestIsResolvable,
    hitTestRollsDuration,
    resolveHitTest,
} from '../rules/hit-test.ts';
import { getWeaponQualityMechanics } from '../rules/weapon-quality-payloads.ts';
import { onClickOnce } from './click-once.ts';

/** The flag on a target that holds the tests waiting for the end of its turn. */
export const PENDING_HIT_TESTS_FLAG = 'pendingHitTests';

/** The flag on a results card that holds what each test did, for the GM's re-roll and override. */
export const HIT_TEST_CARD_FLAG = 'hitTests';

/**
 * The surface of the struck actor the tests read and write: its characteristics, the
 * condition effects, Fatigue, characteristic damage and the end-of-turn flag.
 */
export interface HitTestActor {
    readonly name: string;
    readonly uuid: string;
    readonly isOwner: boolean;
    readonly characteristics: Readonly<Record<string, { readonly total: number; readonly bonus: number } | undefined>>;
    readonly effects: { get: (id: string) => object | undefined };
    createEmbeddedDocuments: (type: 'ActiveEffect', data: object[]) => Promise<Array<{ readonly id: string | null }>>;
    deleteEmbeddedDocuments: (type: 'ActiveEffect', ids: string[]) => Promise<object[]>;
    applyFatigue: (amount: number) => Promise<void>;
    applyCharacteristicDamage: (characteristic: string, amount: number) => Promise<void>;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Document.getFlag returns the stored flag untyped; each reader validates it
    getFlag: (scope: typeof SYSTEM_ID, key: string) => unknown;
    setFlag: (scope: typeof SYSTEM_ID, key: string, value: object[]) => Promise<object>;
    unsetFlag: (scope: typeof SYSTEM_ID, key: string) => Promise<object>;
}

/** One test a hit demands, and where it came from. */
interface HitTestEntry {
    /** What demanded it, as the card names it: "Toxic (2)", "Critical Damage". */
    source: string;
    /** A key that names the source across hits (the quality id), so a once-per-round test is taken once. */
    sourceKey: string;
    test: HitTestData;
}

/** The hit as its tests read it, plus where it struck and what it was. */
export interface HitTestContext extends Omit<HitTestHit, 'level'> {
    /** The struck location, where extra damage lands. */
    location: string;
    /** The weapon's damage type, the extra damage's unless the test names its own. */
    damageType: string;
}

/** A test with the level of the quality that demanded it. */
interface LeveledEntry extends HitTestEntry {
    level: number;
}

/** What applying a test's consequence wrote, so the GM's override can take it back. */
interface AppliedConsequence {
    effectIds: string[];
    fatigue: number;
    characteristicDamage: { characteristic: string; amount: number } | null;
    /** Whether extra damage went through the damage pipeline (its own card carries its Undo). */
    damaged: boolean;
}

/** One stored row of a results card. */
interface StoredRow {
    entry: LeveledEntry;
    result: HitTestResult | null;
    applied: AppliedConsequence | null;
    overridden: boolean;
    tableName: string;
    tableResult: string;
}

/** What a results card stores, for the GM's re-roll and override. */
interface StoredCard {
    actorUuid: string;
    target: string;
    context: HitTestContext;
    rows: StoredRow[];
}

/** The dice, chat poster and damage writer the caller supplies. */
export interface HitTestIo {
    rollD100: () => Promise<Roll>;
    /** Post the results card, with its rolls and the stored state for re-roll and override. */
    post: (card: HitTestResultsCard, rolls: Roll[], stored: StoredCard) => Promise<void>;
    /** Deal a failure's extra damage through the damage pipeline (its own card, crits and Undo). */
    applyDamage: (actor: HitTestActor, damage: HitTestDamageDealt, context: HitTestContext) => Promise<void>;
}

/**
 * A quality's tests as the line authors them. A rated quality lives on its `<id>-x` doc
 * (DH2's Toxic (X)), an unrated one on the bare id (DH1's Toxic), so the hit's level
 * picks which doc is read first and the other stands in when the first has none.
 */
function testsOf(quality: HitQuality, line: string | undefined): HitTestData[] {
    const rated = `${quality.identifier}-x`;
    const order = quality.level > 0 ? [rated, quality.identifier] : [quality.identifier, rated];
    for (const id of order) {
        const tests = getWeaponQualityMechanics(id, line)?.hitTests ?? [];
        if (tests.length > 0) return tests;
    }
    return [];
}

/** The tests the hit's qualities demand, as the weapon's line authors them. */
export function qualityHitTests(qualities: readonly HitQuality[], line: string | undefined): Array<HitTestEntry & { level: number }> {
    return qualities.flatMap((quality) => {
        const tests = testsOf(quality, line);
        const source = quality.level > 0 ? `${quality.name} (${quality.level})` : quality.name;
        return tests.filter(hitTestIsResolvable).map((test) => ({ source, sourceKey: quality.identifier, test, level: quality.level }));
    });
}

/** The target's total in a characteristic (0 for none). */
function characteristicTotal(actor: HitTestActor, key: string): number {
    return key === '' ? 0 : actor.characteristics[key]?.total ?? 0;
}

/** Roll a formula, recording the roll; null for a blank formula. */
async function rollFormula(formula: string, rolls: Roll[]): Promise<number | null> {
    if (formula === '') return null;
    const roll = await new Roll(formula).evaluate();
    rolls.push(roll);
    return roll.total;
}

/**
 * What a row takes from the test it shares a roll with: that test's d100, and the
 * characteristic damage it rolled when both deal the same formula (one roll of damage
 * typed to several characteristics, applied to each).
 */
interface SharedRoll {
    roll: number | null;
    characteristicDamage: number | null;
}

const NO_SHARED_ROLL: SharedRoll = { roll: null, characteristicDamage: null };

/** What `entry` takes from `previous` when it shares its roll; nothing when it does not. */
function sharedFrom(entry: LeveledEntry, previous: StoredRow | undefined): SharedRoll {
    if (previous === undefined || !sharesRollWith(entry, previous.entry)) return NO_SHARED_ROLL;
    const mine = entry.test.characteristicDamage;
    const theirs = previous.entry.test.characteristicDamage;
    const sameDamage = mine.formula !== '' && mine.formula === theirs.formula && mine.perDegree === 0 && theirs.perDegree === 0;
    return {
        roll: previous.result?.test?.roll ?? null,
        characteristicDamage: sameDamage ? previous.result?.characteristicDamage?.amount ?? null : null,
    };
}

/**
 * Score one test: roll its d100 (or take the GM's ruling, which rolls none; or the d100
 * the test it shares a roll with already rolled), then roll the formulas a failure needs.
 */
async function scoreEntry(
    actor: HitTestActor,
    entry: LeveledEntry,
    context: HitTestContext,
    io: HitTestIo,
    rolls: Roll[],
    forced: boolean | null,
    shared: SharedRoll,
): Promise<HitTestResult> {
    const { test } = entry;
    let roll: number | null = forced === null ? shared.roll : null;
    if (forced === null && roll === null && hitTestHasTest(test)) {
        const d100 = await io.rollD100();
        rolls.push(d100);
        roll = d100.total ?? null;
    }
    const input: HitTestInput = {
        test,
        hit: { ...context, level: entry.level },
        characteristic: characteristicTotal(actor, test.characteristic),
        roll,
        rolledRounds: null,
        rolledFailDamage: null,
        rolledCharacteristicDamage: null,
        ...(forced === null ? {} : { forced }),
    };
    const scored = resolveHitTest(input);
    if (!scored.suffers) return scored;
    return resolveHitTest({
        ...input,
        rolledRounds: hitTestRollsDuration(test) ? await rollFormula(test.duration.formula, rolls) : null,
        rolledFailDamage: await rollFormula(test.failDamage.formula, rolls),
        rolledCharacteristicDamage: hitTestDealsCharacteristicDamage(test)
            ? shared.characteristicDamage ?? (await rollFormula(test.characteristicDamage.formula, rolls))
            : null,
    });
}

/** Apply a failed test's condition for its rounds (from the current combat round), as every condition writer does. */
async function applyCondition(actor: HitTestActor, result: HitTestResult, origin: string | null): Promise<string[]> {
    if (result.condition === '') return [];
    const combat = game.combat;
    const options: EffectOptions = origin === null ? {} : { origin };
    if (result.rounds !== null) options.duration = { rounds: result.rounds, startRound: combat?.round ?? 0, startTurn: combat?.turn ?? 0 };
    const data = conditionEffectData(result.condition, bearerLine(actor), options);
    if (data === null) return [];
    const created = await actor.createEmbeddedDocuments('ActiveEffect', [data]);
    return created.flatMap((effect) => (effect.id === null ? [] : [effect.id]));
}

/** Write a failed test's consequence on the target; null when the test was resisted. */
async function applyConsequence(
    actor: HitTestActor,
    result: HitTestResult,
    context: HitTestContext,
    io: HitTestIo,
    origin: string | null,
): Promise<AppliedConsequence | null> {
    if (!result.suffers) return null;
    const effectIds = await applyCondition(actor, result, origin);
    if (result.fatigue > 0) await actor.applyFatigue(result.fatigue);
    const damage = result.characteristicDamage;
    if (damage !== null) await actor.applyCharacteristicDamage(damage.characteristic, damage.amount);
    const failDamage = result.failDamage;
    if (failDamage !== null) await io.applyDamage(actor, failDamage, context);
    return { effectIds, fatigue: result.fatigue, characteristicDamage: damage, damaged: failDamage !== null };
}

/** Take back what a consequence wrote (the extra damage's own card carries its Undo). */
async function revertConsequence(actor: HitTestActor, applied: AppliedConsequence | null): Promise<void> {
    if (applied === null) return;
    const ids = applied.effectIds.filter((id) => actor.effects.get(id) !== undefined);
    if (ids.length > 0) await actor.deleteEmbeddedDocuments('ActiveEffect', ids);
    if (applied.fatigue > 0) await actor.applyFatigue(-applied.fatigue);
    const damage = applied.characteristicDamage;
    if (damage !== null) await actor.applyCharacteristicDamage(damage.characteristic, -damage.amount);
}

/** Roll on a failure's effect table, if it names one: the table's name and what it gave. */
async function drawEffectTable(result: HitTestResult): Promise<{ tableName: string; tableResult: string }> {
    if (!result.suffers || result.effectTable === '') return { tableName: '', tableResult: '' };
    // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Foundry's untyped document; narrowed to the RollTable draw surface
    const table = (await fromUuid(result.effectTable)) as unknown as {
        name: string;
        draw: () => Promise<{ results: Array<{ description?: string; name?: string }> }>;
    } | null;
    if (table === null) return { tableName: '', tableResult: '' };
    const drawn = await table.draw();
    const first = drawn.results.at(0);
    return { tableName: table.name, tableResult: first?.name ?? first?.description ?? '' };
}

/** Resolve one row: score it, write its consequence and roll its table. */
async function resolveRow(
    actor: HitTestActor,
    entry: LeveledEntry,
    context: HitTestContext,
    io: HitTestIo,
    rolls: Roll[],
    forced: boolean | null,
    shared: SharedRoll = NO_SHARED_ROLL,
): Promise<StoredRow> {
    const result = await scoreEntry(actor, entry, context, io, rolls, forced, shared);
    const applied = actor.isOwner ? await applyConsequence(actor, result, context, io, null) : null;
    const table = await drawEffectTable(result);
    return { entry, result, applied, overridden: forced !== null, ...table };
}

/** Whether `entry` is scored on the roll of `previous`: it shares a roll, and both are one source's tests. */
function sharesRollWith(entry: LeveledEntry, previous: LeveledEntry): boolean {
    return entry.test.sharedRoll && entry.sourceKey === previous.sourceKey && entry.source === previous.source;
}

/** The rows one test scores together: the row's first, then every row after it that shares its roll. */
export function sharedRollGroup(rows: readonly { entry: LeveledEntry }[], index: number): number[] {
    let first = index;
    for (let i = index; i > 0; i -= 1) {
        const row = rows.at(i);
        const before = rows.at(i - 1);
        if (row === undefined || before === undefined || !sharesRollWith(row.entry, before.entry)) break;
        first = i - 1;
    }
    const group = [first];
    for (let i = first + 1; i < rows.length; i += 1) {
        const row = rows.at(i);
        const before = rows.at(i - 1);
        if (row === undefined || before === undefined || !sharesRollWith(row.entry, before.entry)) break;
        group.push(i);
    }
    return group;
}

/** The card for the stored rows. */
function cardOf(stored: StoredCard, actor: HitTestActor): HitTestResultsCard {
    const line = bearerLine(actor);
    const entries: HitTestCardEntry[] = stored.rows.map((row) => ({
        source: row.entry.source,
        characteristic: row.entry.test.characteristic,
        result: row.result,
        overridden: row.overridden,
        tableName: row.tableName,
        tableResult: row.tableResult,
    }));
    // The effect data names every condition the registry can apply, the core Dead status included.
    return buildHitTestResultsCard(stored.target, entries, (id) => conditionEffectData(id, line)?.name ?? id, GRENADE_LABELS);
}

/** A pending end-of-turn test, as the target's flag stores it. */
interface PendingHitTest {
    entry: LeveledEntry;
    context: HitTestContext;
    round: number;
}

/** The pending tests a target's flag holds (an absent or malformed flag holds none). */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the actor flag Foundry's getFlag returns untyped
export function readPendingHitTests(raw: unknown): PendingHitTest[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
        if (item === null || typeof item !== 'object') return [];
        const pending = item as Partial<PendingHitTest>;
        if (pending.entry === undefined || pending.context === undefined) return [];
        return [{ entry: { ...pending.entry, test: hitTestFromRaw(pending.entry.test) }, context: pending.context, round: pending.round ?? 0 }];
    });
}

/**
 * Queue the end-of-turn tests on the target: one per source per round, the first hit's
 * context standing (DH2 Toxic takes the type of the first weapon to damage it).
 */
async function queueEndOfTurn(actor: HitTestActor, entries: readonly LeveledEntry[], context: HitTestContext): Promise<void> {
    if (entries.length === 0 || !actor.isOwner) return;
    const round = game.combat?.round ?? 0;
    const pending = readPendingHitTests(actor.getFlag(SYSTEM_ID, PENDING_HIT_TESTS_FLAG));
    const queued = new Set(pending.filter((item) => item.round === round).map((item) => item.entry.sourceKey));
    const fresh = entries.filter((entry) => !queued.has(entry.sourceKey)).map((entry) => ({ entry, context, round }));
    if (fresh.length === 0) return;
    await actor.setFlag(SYSTEM_ID, PENDING_HIT_TESTS_FLAG, [...pending, ...fresh]);
}

/**
 * Resolve the tests a hit demands of `actor` and post the results card. A test whose
 * damage gate the hit did not pass is dropped; one timed to the end of the target's turn
 * waits on the target while a combat runs (and resolves at once outside one).
 */
export async function resolveHitTests(actor: HitTestActor, entries: readonly LeveledEntry[], context: HitTestContext, io: HitTestIo): Promise<void> {
    const applicable = entries.filter((entry) => hitTestApplies(entry.test, context));
    const inCombat = game.combat?.started === true;
    const later = inCombat ? applicable.filter((entry) => entry.test.timing === 'endOfTurn') : [];
    const now = applicable.filter((entry) => !later.includes(entry));
    await queueEndOfTurn(actor, later, context);
    if (now.length === 0 && later.length === 0) return;
    const rolls: Roll[] = [];
    const rows: StoredRow[] = [];
    for (const entry of now) {
        // eslint-disable-next-line no-await-in-loop -- sequential by design: each test is its own roll on the card, and its consequence is written in turn
        rows.push(await resolveRow(actor, entry, context, io, rolls, null, sharedFrom(entry, rows.at(-1))));
    }
    for (const entry of later) rows.push({ entry, result: null, applied: null, overridden: false, tableName: '', tableResult: '' });
    const stored: StoredCard = { actorUuid: actor.uuid, target: actor.name, context, rows };
    await io.post(cardOf(stored, actor), rolls, stored);
}

/** Resolve the tests that waited on `actor` for the end of its turn, and clear them. */
export async function resolvePendingHitTests(actor: HitTestActor, io: HitTestIo): Promise<void> {
    const pending = readPendingHitTests(actor.getFlag(SYSTEM_ID, PENDING_HIT_TESTS_FLAG));
    if (pending.length === 0) return;
    await actor.unsetFlag(SYSTEM_ID, PENDING_HIT_TESTS_FLAG);
    for (const item of pending) {
        // A pending test has already passed its damage gate and its timing: resolve it now.
        // eslint-disable-next-line no-await-in-loop -- sequential by design: each waiting test posts its own card in turn
        await resolveHitTests(actor, [{ ...item.entry, test: { ...item.entry.test, timing: '' } }], item.context, io);
    }
}

/** The stored state a results card holds (an absent or malformed flag holds none). */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the chat message flag Foundry's getFlag returns untyped
export function readHitTestCard(raw: unknown): StoredCard | null {
    if (raw === null || typeof raw !== 'object') return null;
    const card = raw as Partial<StoredCard>;
    if (typeof card.actorUuid !== 'string' || card.context === undefined || !Array.isArray(card.rows)) return null;
    return {
        actorUuid: card.actorUuid,
        target: card.target ?? '',
        context: card.context,
        rows: card.rows.map((row) => ({ ...row, entry: { ...row.entry, test: hitTestFromRaw(row.entry.test) } })),
    };
}

/** What the GM does to one row: roll it again, or rule that it passed or failed. */
type HitTestRuling = 'reroll' | 'pass' | 'fail';

/**
 * The GM's re-roll or override of one row (#769): take back what the row wrote, resolve
 * it again (a fresh roll, or the ruled outcome with no roll), and return the card's new
 * state. Extra damage the row dealt has its own damage card, whose Undo takes it back.
 */
export async function reresolveHitTestRow(
    actor: HitTestActor,
    stored: StoredCard,
    index: number,
    ruling: HitTestRuling,
    io: HitTestIo,
): Promise<{ stored: StoredCard; card: HitTestResultsCard; rolls: Roll[] } | null> {
    const row = stored.rows.at(index);
    if (row?.result == null) return null;
    const group = sharedRollGroup(stored.rows, index);
    const rolls: Roll[] = [];
    const forced = ruling === 'reroll' ? null : ruling === 'fail';
    const rows = [...stored.rows];
    let previous: StoredRow | undefined;
    for (const i of group) {
        const member = rows.at(i);
        if (member === undefined) continue;
        // eslint-disable-next-line no-await-in-loop -- sequential by design: a ruling takes back and rewrites each consequence of the one test in turn
        await revertConsequence(actor, member.applied);
        // eslint-disable-next-line no-await-in-loop -- sequential by design: the rows after the first are scored on the row before's roll
        const next = await resolveRow(
            actor,
            member.entry,
            stored.context,
            io,
            rolls,
            forced,
            i === group[0] ? NO_SHARED_ROLL : sharedFrom(member.entry, previous),
        );
        previous = next;
        rows[i] = next;
    }
    const updated = { ...stored, rows };
    return { stored: updated, card: cardOf(updated, actor), rolls };
}

/**
 * Wire a results card's GM controls (#769): Re-roll, Pass and Fail on each resolved row.
 * Only the GM rules on a test; other users see the card without them. The card is
 * re-rendered in place with the new outcome and its stored state.
 */
export function wireHitTestCard(message: ChatMessage, html: HTMLElement, io: HitTestIo, render: (card: HitTestResultsCard) => Promise<string>): void {
    const stored = readHitTestCard(message.getFlag(SYSTEM_ID, HIT_TEST_CARD_FLAG));
    if (stored === null) return;
    const controls = html.querySelectorAll<HTMLElement>('[data-hit-test-ruling]');
    if (!game.user.isGM) {
        controls.forEach((control) => {
            control.remove();
        });
        return;
    }
    controls.forEach((control) => {
        onClickOnce(control, async () => {
            const ruling = control.dataset['hitTestRuling'];
            const index = Number(control.dataset['hitTestRow']);
            if ((ruling !== 'reroll' && ruling !== 'pass' && ruling !== 'fail') || !Number.isInteger(index)) return;
            // eslint-disable-next-line no-restricted-syntax -- boundary: fromUuid returns Foundry's untyped document; the card's actor uuid names an Actor
            const actor = (await fromUuid(stored.actorUuid)) as unknown as HitTestActor | null;
            if (actor === null) return;
            const next = await reresolveHitTestRow(actor, stored, index, ruling, io);
            if (next === null) return;
            const content = await render(next.card);
            await message.update({ content, flags: { [SYSTEM_ID]: { [HIT_TEST_CARD_FLAG]: next.stored } } });
        });
    });
}
