/**
 * @file The chat side of a GM party roll (#785).
 *
 * The GM calls for one test from several characters. One card is posted with a row
 * per character; each row's owner (or the GM, for absent players and NPCs) rolls it
 * through their own roll dialog, so their own modifiers apply, and the result fills
 * that row in place. No card is posted per roll.
 *
 * Only a GM may update the card, so a player's result goes to the active GM over the
 * system socket, and the GM's client writes it.
 *
 * A hidden roll is secret, not only unseen. Foundry sends world data, chat whispers
 * included, to every client, and a client that rolls knows its result, so neither may
 * happen: the player's dialog sends the row's target to the active GM alone, the GM's
 * client rolls the d100, and the result is stored on the GMs' own clients
 * (`WH40KSettings.getPartyRollSecrets`). The card's flag and content only ever say who
 * has rolled; a GM's client fills the results in as it draws the card.
 */

import { WH40K } from '../config.ts';
import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import {
    createPartyRoll,
    mergePartyRollSecrets,
    type PartyRollParticipant,
    partyRollPublicView,
    type PartyRollResult,
    type PartyRollSecret,
    type PartyRollState,
    type PartyRollSummary,
    partyRollSummary,
    type PartyRollTest,
    readPartyRoll,
    recordPartyRollResult,
    revealPartyRoll,
} from '../rules/party-roll.ts';
import { prepareModifierTooltipData } from '../utils/modifier-tooltip.ts';
import { emitSystemSocket, emitSystemSocketTo, onSystemSocket, type SystemSocketMessage } from '../utils/system-socket.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import { opposingTestLabel } from './opposed-test-flow.ts';
import { type DegreesMethod, isD100Success, printedDegrees, roll1d100 } from './roll-helpers.ts';
import type { RollKeepMode } from './roll-keep.ts';

/** The flag key the card carries the party roll under. */
export const PARTY_ROLL_FLAG = 'partyRoll';
/**
 * The flag of the whispered GM copy that hidden rolls posted before 0.5.0. Such a copy
 * is left as it is; nothing writes one any more.
 */
export const PARTY_ROLL_LEDGER_FLAG = 'partyRollLedger';
/** The card. */
const PARTY_ROLL_TEMPLATE = 'systems/wh40k-rpg/templates/chat/party-roll-chat.hbs';
/** The system-socket message a player's result travels to the GM in. */
const PARTY_ROLL_RESULT = 'partyRollResult';
/** A hidden row's target, sent to the active GM alone, who rolls it. */
const PARTY_ROLL_HIDDEN = 'partyRollHidden';
/** Hidden results, sent between the GMs' clients alone. */
const PARTY_ROLL_SECRETS = 'partyRollSecrets';
/** A GM who has just connected asks the others for the hidden results they hold. */
const PARTY_ROLL_SECRETS_WANTED = 'partyRollSecretsWanted';

/** The test's display name: "Awareness", or "Common Lore (Imperium)" for a specialisation. */
export function partyRollTestLabel(test: PartyRollTest): string {
    const label = opposingTestLabel(test);
    return test.specialisation === '' ? label : t('WH40K.PartyRoll.Specialised', { skill: label, specialisation: test.specialisation });
}

/** The difficulty's display name with its modifier: "Hard (-20)". */
export function partyRollDifficultyLabel(difficulty: string): string {
    const entry = Object.entries(WH40K.difficulties).find(([key]) => key === difficulty)?.[1];
    if (entry === undefined) return difficulty;
    const modifier = entry.modifier >= 0 ? `+${entry.modifier}` : String(entry.modifier);
    return t('WH40K.PartyRoll.DifficultyLabel', { label: game.i18n.localize(entry.label), modifier });
}

/** One row as the card renders it. */
interface PartyRollRowView {
    actorUuid: string;
    name: string;
    rolled: boolean;
    result: PartyRollResult | null;
    /** The row's `data-wh40k-tooltip-data`: the tested value and every modifier with its source. */
    tooltip: string;
}

/** The card's render context. */
interface PartyRollCardContext {
    party: PartyRollState;
    testLabel: string;
    difficultyLabel: string;
    summary: PartyRollSummary;
    /** Whether the card shows results: a hidden roll's does so only as a GM's client draws it. */
    showResults: boolean;
    /** Whether this is a hidden roll as a GM's client draws it. */
    gmView: boolean;
    rows: PartyRollRowView[];
}

/**
 * The card's render context.
 * @param state   The roll as it stands.
 * @param gmView  True for a hidden roll drawn on a GM's client; false for the stored card.
 */
export function partyRollCardContext(state: PartyRollState, gmView: boolean): PartyRollCardContext {
    const view = gmView ? state : partyRollPublicView(state);
    const testLabel = partyRollTestLabel(state.test);
    return {
        party: view,
        testLabel,
        difficultyLabel: partyRollDifficultyLabel(state.difficulty),
        summary: partyRollSummary(view),
        showResults: gmView || !state.hidden,
        gmView,
        rows: view.rows.map((row) => ({
            actorUuid: row.actorUuid,
            name: row.name,
            rolled: row.rolled,
            result: row.result,
            tooltip:
                row.result === null
                    ? ''
                    : prepareModifierTooltipData(`${row.name}: ${testLabel}`, [
                          { name: testLabel, value: row.result.base },
                          ...row.result.components.map((component) => ({
                              name: component.source === '' ? component.label : `${component.label} (${component.source})`,
                              value: component.value,
                          })),
                      ]),
        })),
    };
}

/** The card's stored content and flags: neither ever carries a hidden roll's results. */
async function storedCard(state: PartyRollState): Promise<{ content: string; flags: Record<string, Record<string, PartyRollState>> }> {
    return { content: await renderCard(state, false), flags: { [SYSTEM_ID]: { [PARTY_ROLL_FLAG]: partyRollPublicView(state) } } };
}

async function renderCard(state: PartyRollState, gmView: boolean): Promise<string> {
    return foundry.applications.handlebars.renderTemplate(PARTY_ROLL_TEMPLATE, { ...partyRollCardContext(state, gmView) });
}

/** A hidden roll's card as this GM's client draws it, with the results it holds. */
export async function renderPartyRollForGM(state: PartyRollState): Promise<string> {
    return renderCard(revealPartyRoll(state, WH40KSettings.getPartyRollSecrets()), true);
}

/** Post a party roll's card (#785). */
export async function postPartyRoll(
    test: PartyRollTest,
    difficulty: string,
    hidden: boolean,
    participants: readonly PartyRollParticipant[],
): Promise<PartyRollState> {
    const state = createPartyRoll(foundry.utils.randomID(), test, difficulty, hidden, participants);
    await ChatMessage.create({
        ...(await storedCard(state)),
        speaker: ChatMessage.getSpeaker({ alias: game.user.name }),
        style: CONST.CHAT_MESSAGE_STYLES.OTHER,
    });
    return state;
}

/** The roll's cards. */
function partyRollMessages(id: string): ChatMessage[] {
    return game.messages.filter(
        (message) => message.getFlag(SYSTEM_ID, PARTY_ROLL_LEDGER_FLAG) !== true && readPartyRoll(message.getFlag(SYSTEM_ID, PARTY_ROLL_FLAG))?.id === id,
    );
}

/** The roll as its card stores it; null when the card is gone. */
function storedPartyRoll(id: string): PartyRollState | null {
    const [message] = partyRollMessages(id);
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess parser mismatch: tsc types the element as possibly undefined
    return message === undefined ? null : readPartyRoll(message.getFlag(SYSTEM_ID, PARTY_ROLL_FLAG));
}

/**
 * The GM's writes, one after another: two results arriving together would otherwise
 * each read the card before the other's update lands, and the second would drop the
 * first's row.
 */
let writes: Promise<void> = Promise.resolve();

/** Run a write after the ones before it; a failed one is logged and does not stop the next. */
async function inTurn(write: () => Promise<void>): Promise<void> {
    const turn = writes.then(write);
    // eslint-disable-next-line no-restricted-syntax -- boundary: Promise.prototype.catch hands over an untyped rejection reason
    writes = turn.catch((err: unknown) => {
        console.error('WH40K | party roll write failed', err);
    });
    return turn;
}

/** Record `result` in the row and redraw the card. */
async function fillRow(current: PartyRollState, actorUuid: string, result: PartyRollResult): Promise<void> {
    const next = recordPartyRollResult(current, actorUuid, result);
    if (next === current) return;
    const card = await storedCard(next);
    await Promise.all(partyRollMessages(current.id).map(async (message) => message.update(card)));
}

/**
 * Write a character's result into an open roll (GM only). A row already rolled is left
 * as it is. Writes run in arrival order.
 */
export async function applyPartyRollResult(id: string, actorUuid: string, result: PartyRollResult): Promise<void> {
    return inTurn(async () => {
        const current = storedPartyRoll(id);
        // A hidden roll takes no result from a client: the GM's own client rolls it.
        if (current === null || current.hidden) return;
        await fillRow(current, actorUuid, result);
    });
}

/** What a hidden row's roller sends the GM: everything the test needs except the die. */
export interface HiddenPartyTest {
    readonly target: number;
    /** The tested value before modifiers. */
    readonly base: number;
    readonly components: PartyRollResult['components'];
    readonly degreesMethod: DegreesMethod;
    readonly keepMode: RollKeepMode;
    /** A condition of the roller fails the test whatever the die says. */
    readonly autoFail: boolean;
    /** Physical dice the roller entered by hand, or null for the GM's client to roll. */
    readonly entered: number | null;
}

/** A hidden test's result for a d100 of `roll`. */
export function scoreHiddenPartyTest(test: HiddenPartyTest, roll: number): PartyRollResult {
    const success = !test.autoFail && isD100Success(roll, test.target);
    const degrees = Math.max(0, printedDegrees(test.degreesMethod, success, test.target, roll));
    return { roll, target: test.target, success, dos: success ? degrees : 0, dof: success ? 0 : degrees, base: test.base, components: test.components };
}

/** Roll a hidden row on this GM's client, keep the result among the GMs, and mark the row rolled. */
async function rollHiddenRow(id: string, actorUuid: string, test: HiddenPartyTest): Promise<void> {
    return inTurn(async () => {
        const current = storedPartyRoll(id);
        const row = current?.rows.find((candidate) => candidate.actorUuid === actorUuid);
        if (current?.hidden !== true || row === undefined || row.rolled) return;
        const keepMode = WH40KSettings.isRollKeepModes() ? test.keepMode : 'normal';
        const roll = test.entered ?? (await roll1d100(keepMode)).total ?? 0;
        const result = scoreHiddenPartyTest(test, roll);
        const secret: PartyRollSecret = { id, results: { [actorUuid]: result } };
        await holdSecrets([secret]);
        sendSecrets(otherGMs(), [secret]);
        await fillRow(current, actorUuid, result);
    });
}

/** The other connected GMs' user ids. */
function otherGMs(): string[] {
    return game.users.filter((user) => user.isGM && user.active && !user.isSelf).map((user) => user.id);
}

/** Keep hidden results on this client. */
async function holdSecrets(secrets: readonly PartyRollSecret[]): Promise<void> {
    await WH40KSettings.setPartyRollSecrets(mergePartyRollSecrets(WH40KSettings.getPartyRollSecrets(), secrets));
}

function sendSecrets(recipients: readonly string[], secrets: readonly PartyRollSecret[]): void {
    if (recipients.length === 0 || secrets.length === 0) return;
    const message: PartyRollSecretsMessage = { type: PARTY_ROLL_SECRETS, secrets };
    emitSystemSocketTo(recipients, message);
}

/** Hand a hidden row's test to the active GM's client, which rolls it. */
export async function submitHiddenPartyTest(id: string, actorUuid: string, test: HiddenPartyTest): Promise<void> {
    const gm = game.users.activeGM;
    if (gm === null) {
        ui.notifications.warn(t('WH40K.PartyRoll.NoGM'));
        return;
    }
    if (gm.isSelf) {
        await rollHiddenRow(id, actorUuid, test);
        return;
    }
    const message: HiddenPartyTestMessage = { type: PARTY_ROLL_HIDDEN, id, actorUuid, test };
    emitSystemSocketTo([gm.id], message);
}

interface HiddenPartyTestMessage extends SystemSocketMessage {
    readonly type: typeof PARTY_ROLL_HIDDEN;
    readonly id: string;
    readonly actorUuid: string;
    readonly test: HiddenPartyTest;
}

interface PartyRollSecretsMessage extends SystemSocketMessage {
    readonly type: typeof PARTY_ROLL_SECRETS;
    readonly secrets: readonly PartyRollSecret[];
}

interface PartyRollSecretsWantedMessage extends SystemSocketMessage {
    readonly type: typeof PARTY_ROLL_SECRETS_WANTED;
    /** The GM asking. */
    readonly userId: string;
}

/** A player's result on its way to the GM. */
interface PartyRollResultMessage extends SystemSocketMessage {
    readonly type: typeof PARTY_ROLL_RESULT;
    readonly id: string;
    readonly actorUuid: string;
    readonly result: PartyRollResult;
}

/**
 * Hand a character's result to the roll: a GM writes it, anyone else sends it to the
 * active GM, whose client writes it.
 */
export async function submitPartyRollResult(id: string, actorUuid: string, result: PartyRollResult): Promise<void> {
    if (game.user.isGM) {
        await applyPartyRollResult(id, actorUuid, result);
        return;
    }
    if (game.users.activeGM === null) {
        ui.notifications.warn(t('WH40K.PartyRoll.NoGM'));
        return;
    }
    const message: PartyRollResultMessage = { type: PARTY_ROLL_RESULT, id, actorUuid, result };
    emitSystemSocket(message);
}

type PartyRollMessage = PartyRollResultMessage | HiddenPartyTestMessage | PartyRollSecretsMessage | PartyRollSecretsWantedMessage;

const PARTY_ROLL_MESSAGES: readonly string[] = [PARTY_ROLL_RESULT, PARTY_ROLL_HIDDEN, PARTY_ROLL_SECRETS, PARTY_ROLL_SECRETS_WANTED];

function isPartyRollMessage(message: SystemSocketMessage): message is PartyRollMessage {
    return PARTY_ROLL_MESSAGES.includes(message.type);
}

/** Keep the results another GM sent, and redraw the cards they belong to. */
async function receiveSecrets(secrets: readonly PartyRollSecret[]): Promise<void> {
    await inTurn(async () => holdSecrets(secrets));
    await Promise.all(secrets.flatMap(({ id }) => partyRollMessages(id)).map(async (message) => ui.chat.updateMessage(message)));
}

/**
 * Let the active GM's client write the players' results and roll the hidden rows, and
 * the GMs' clients share hidden results. A GM who connects asks the others for theirs.
 */
export function registerPartyRollSocket(): void {
    onSystemSocket((message) => {
        if (!game.user.isGM || !isPartyRollMessage(message)) return;
        const active = game.users.activeGM?.isSelf === true;
        switch (message.type) {
            case PARTY_ROLL_RESULT:
                if (active) void applyPartyRollResult(message.id, message.actorUuid, message.result);
                break;
            case PARTY_ROLL_HIDDEN:
                if (active) void rollHiddenRow(message.id, message.actorUuid, message.test);
                break;
            case PARTY_ROLL_SECRETS:
                void receiveSecrets(message.secrets);
                break;
            case PARTY_ROLL_SECRETS_WANTED:
                sendSecrets([message.userId], WH40KSettings.getPartyRollSecrets());
                break;
        }
    });
    if (!game.user.isGM) return;
    const others = otherGMs();
    const wanted: PartyRollSecretsWantedMessage = { type: PARTY_ROLL_SECRETS_WANTED, userId: game.user.id };
    if (others.length > 0) emitSystemSocketTo(others, wanted);
}
