/**
 * @file The opponent's side of an opposed skill or characteristic test (#787).
 *
 * An opposed test made against a chosen opponent posts its card with the contest
 * pending, and whispers the opponent's owners and the GMs a prompt to roll the
 * opposing test. The opponent rolls it through their own roll dialog; that card
 * carries the result as a flag, and the client that posted the first test — the
 * only one holding its ActionData — decides the contest and re-renders its card
 * with the winner.
 *
 * The same shape as the evasion window (#414): no socket plumbing, the prompt is a
 * whispered ChatMessage and the outcome rides on the opponent's card.
 */

import { SYSTEM_ID } from '../constants.ts';
import { SKILL_DEFINITIONS, skillLabel } from '../data/shared/skill-definitions.ts';
import { characteristicLabel, NPC_CHARACTERISTIC_KEYS } from '../helpers/characteristic-labels.ts';
import { pluralKey } from '../i18n/plural.ts';
import { t } from '../i18n/t.ts';
import { decodeOpposingTest, encodeOpposingTest, type OpposedTestSide, type OpposedTestVerdict, type OpposingTest } from '../rules/opposed-test.ts';

/** The flag key a whispered opposed-test prompt carries its contest under. */
export const OPPOSED_PROMPT_FLAG = 'opposedPrompt';
/** The flag key the opponent's card carries its result under. */
export const OPPOSED_OUTCOME_FLAG = 'opposedOutcome';
/** The prompt card. */
export const OPPOSED_PROMPT_TEMPLATE = 'systems/wh40k-rpg/templates/chat/opposed-prompt-chat.hbs';

/** Everything the opponent's client needs to answer the contest — carried on the prompt. */
export interface OpposedPromptContext {
    /** The first test's ActionData id. */
    readonly opposedId: string;
    readonly initiatorName: string;
    /** What the initiator tested ("Stealth"). */
    readonly initiatorTest: string;
    readonly opponentUuid: string;
    readonly opponentName: string;
    /** The test the opponent resists with, as the roller chose it. */
    readonly test: OpposingTest;
}

/** The opponent's result — carried on the opponent's card. */
export interface OpposedOutcome extends OpposedTestSide {
    readonly opposedId: string;
    readonly opponentName: string;
    /** What the opponent tested ("Awareness"). */
    readonly testLabel: string;
}

/** The contest as the first test's card shows it. */
export interface OpposedCardState {
    status: 'pending' | 'resolved';
    opponentName: string;
    /** What the opponent tests ("Awareness"). */
    testLabel: string;
    /** The localized line the card shows for this state. */
    summary: string;
}

/** One option of an "Opposed by" select. */
interface OpposingTestOption {
    value: string;
    label: string;
    isSelected: boolean;
}

/** The "Opposed by" select's two groups: the line's skills, then the characteristics. */
interface OpposingTestOptionGroups {
    skills: OpposingTestOption[];
    characteristics: OpposingTestOption[];
    /** The line's specialist skills, tested by one specialisation (a party roll offers them, #785; the opposed select does not). */
    specialists: OpposingTestOption[];
}

/**
 * Every test an opponent may resist with on this line, the chosen one selected: the
 * line's skills (a specialist group, tested by one of its specialisations, is left
 * out) and the nine characteristics.
 * @param gameSystemId  The roll's line; undefined lists every line's skills.
 * @param selected      The test currently chosen.
 */
export function opposingTestOptions(gameSystemId: string | undefined, selected: OpposingTest): OpposingTestOptionGroups {
    const chosen = encodeOpposingTest(selected);
    const option = (test: OpposingTest): OpposingTestOption => {
        const value = encodeOpposingTest(test);
        return { value, label: opposingTestLabel(test), isSelected: value === chosen };
    };
    const lineSkills = Object.entries(SKILL_DEFINITIONS).filter(
        ([, definition]) => gameSystemId === undefined || definition.systems === undefined || definition.systems.includes(gameSystemId),
    );
    const skillOptions = (specialist: boolean): OpposingTestOption[] =>
        lineSkills
            .filter(([, definition]) => definition.hasEntries === specialist)
            .map(([key]) => option({ kind: 'skill', key }))
            .sort((a, b) => a.label.localeCompare(b.label));
    const characteristics = NPC_CHARACTERISTIC_KEYS.map((key) => option({ kind: 'characteristic', key }));
    return { skills: skillOptions(false), characteristics, specialists: skillOptions(true) };
}

/** The display name of an opposing test ("Awareness", "Willpower"). */
export function opposingTestLabel(test: OpposingTest): string {
    return test.kind === 'skill' ? skillLabel(test.key) : characteristicLabel(test.key);
}

/**
 * Whether a skill test is a plain one the roller may make opposed (#787): not
 * routed through an action subclass (an evasion, an opponent's answer) and not
 * carrying a caller's sourced rows (a vehicle test).
 * @param options  The skill test's roll options.
 */
export function isPlainSkillTest(options: { instance?: object | undefined; sourcedModifiers?: object | undefined }): boolean {
    return options.instance === undefined && options.sourcedModifiers === undefined;
}

/** A characteristic as the tie-break reads it. */
interface BonusCharacteristic {
    readonly bonus: number;
    readonly effectiveBonus?: number;
}

/** A roll as the tie-break reads it. */
interface TieBreakRoll {
    readonly sourceActor: { getCharacteristicFuzzy: (key: string) => BonusCharacteristic | undefined; readonly system: object } | null;
    readonly rollKey: string;
    readonly type: string;
    testedCharacteristicKey: () => string;
}

/**
 * The tie-break bonus of the characteristic a test called on — a characteristic
 * test's own, a skill's governing one (an NPC's from its skill row) — or 0 when
 * none is known.
 * @param rollData  The resolved test.
 */
export function tieBreakBonus(rollData: TieBreakRoll): number {
    const actor = rollData.sourceActor;
    if (actor === null) return 0;
    let key = rollData.testedCharacteristicKey();
    const system = actor.system;
    if (key === '' && rollData.type === 'Skill' && 'skillRowCharacteristic' in system && typeof system.skillRowCharacteristic === 'function') {
        key = (system as { skillRowCharacteristic: (skillKey: string) => string }).skillRowCharacteristic(rollData.rollKey);
    }
    if (key === '') return 0;
    const characteristic = actor.getCharacteristicFuzzy(key);
    return characteristic === undefined ? 0 : characteristic.effectiveBonus ?? characteristic.bonus;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag; narrowed field by field below
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * The opposed-test prompt a message carries, or null.
 * @param flag  `message.flags['wh40k-rpg'].opposedPrompt`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
export function readOpposedPrompt(flag: unknown): OpposedPromptContext | null {
    if (!isRecord(flag)) return null;
    const { opposedId, initiatorName, initiatorTest, opponentUuid, opponentName, test: opposing } = flag;
    if (typeof opposedId !== 'string' || typeof opponentUuid !== 'string' || !isRecord(opposing)) return null;
    const decoded =
        typeof opposing['kind'] === 'string' && typeof opposing['key'] === 'string' ? decodeOpposingTest(`${opposing['kind']}:${opposing['key']}`) : null;
    if (decoded === null) return null;
    return {
        opposedId,
        initiatorName: typeof initiatorName === 'string' ? initiatorName : '',
        initiatorTest: typeof initiatorTest === 'string' ? initiatorTest : '',
        opponentUuid,
        opponentName: typeof opponentName === 'string' ? opponentName : '',
        test: decoded,
    };
}

/**
 * The opponent's result a message carries, or null.
 * @param flag  `message.flags['wh40k-rpg'].opposedOutcome`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
export function readOpposedOutcome(flag: unknown): OpposedOutcome | null {
    if (!isRecord(flag)) return null;
    const { opposedId, opponentName, testLabel, success, dos, dof, charBonus, roll } = flag;
    if (typeof opposedId !== 'string' || typeof dos !== 'number' || typeof dof !== 'number' || typeof roll !== 'number') return null;
    return {
        opposedId,
        opponentName: typeof opponentName === 'string' ? opponentName : '',
        testLabel: typeof testLabel === 'string' ? testLabel : '',
        success: success === true,
        dos,
        dof,
        charBonus: typeof charBonus === 'number' ? charBonus : 0,
        roll,
    };
}

/**
 * The result already posted for a contest, or null while it is unanswered — read
 * off the chat log, which every client holds.
 * @param opposedId  The first test's ActionData id.
 */
export function findOpposedOutcome(opposedId: string): OpposedOutcome | null {
    for (const message of game.messages) {
        const outcome = readOpposedOutcome(message.getFlag(SYSTEM_ID, OPPOSED_OUTCOME_FLAG));
        if (outcome?.opposedId === opposedId) return outcome;
    }
    return null;
}

/**
 * Close a rendered prompt once its contest is answered: its controls disable and it
 * says so, so the opponent does not roll twice.
 * @param root        The prompt's element (or one containing it).
 * @param opposedId   The answered contest.
 * @param statusText  The localized "already answered" line.
 */
export function closeOpposedPrompt(root: HTMLElement, opposedId: string, statusText: string): void {
    const prompts = root.matches('[data-opposed-prompt]') ? [root] : Array.from(root.querySelectorAll<HTMLElement>('[data-opposed-prompt]'));
    for (const prompt of prompts) {
        if (prompt.dataset['opposedPrompt'] !== opposedId) continue;
        for (const control of prompt.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button, select')) control.disabled = true;
        const status = prompt.querySelector<HTMLElement>('[data-opposed-status]');
        if (status !== null) {
            status.textContent = statusText;
            status.hidden = false;
        }
    }
}

/** The first test's card while the opponent has yet to roll. */
export function pendingOpposedCard(opponentName: string, testLabel: string): OpposedCardState {
    return { status: 'pending', opponentName, testLabel, summary: t('WH40K.OpposedTest.Pending', { opponent: opponentName, test: testLabel }) };
}

/**
 * The first test's card once the opponent has rolled: who won and how.
 * @param initiatorName  The roller of the first test.
 * @param outcome        The opponent's result.
 * @param verdict        The decided contest.
 */
export function resolvedOpposedCard(initiatorName: string, outcome: OpposedOutcome, verdict: OpposedTestVerdict): OpposedCardState {
    const opponent = outcome.opponentName;
    const base = { status: 'resolved' as const, opponentName: opponent, testLabel: outcome.testLabel };
    if (verdict.winner === 'stalemate') {
        return { ...base, summary: t(verdict.decidedBy === 'bothFailed' ? 'WH40K.OpposedTest.Stalemate' : 'WH40K.OpposedTest.DeadHeat') };
    }
    const winner = verdict.winner === 'initiator' ? initiatorName : opponent;
    const loser = verdict.winner === 'initiator' ? opponent : initiatorName;
    let summary: string;
    if (verdict.decidedBy === 'charBonus') summary = t('WH40K.OpposedTest.WonOnBonus', { winner, loser });
    else if (verdict.decidedBy === 'roll') summary = t('WH40K.OpposedTest.WonOnRoll', { winner, loser });
    else summary = game.i18n.format(pluralKey('WH40K.OpposedTest.WonBy', verdict.margin, game.i18n.lang), { winner, loser, margin: String(verdict.margin) });
    return { ...base, summary };
}
