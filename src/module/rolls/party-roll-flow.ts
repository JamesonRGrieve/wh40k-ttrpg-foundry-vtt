/**
 * @file The chat side of a GM party roll (#785).
 *
 * The GM calls for one test from several characters. One card is posted with a row
 * per character; each row's owner (or the GM, for absent players and NPCs) rolls it
 * through their own roll dialog, so their own modifiers apply, and the result fills
 * that row in place. No card is posted per roll.
 *
 * Only a GM may update the card, so a player's result goes to the active GM over the
 * system socket, and the GM's client writes it. A hidden roll is two messages: the
 * public card, whose flag never carries a result (the players see who has rolled),
 * and the GM's copy, whispered to the GMs, which carries every result. Foundry sends a
 * whispered message to every client but shows it only to its author and recipients
 * (`ChatMessage#visible`; the copy is not a roll message, so the roll exception does
 * not apply), so no player's chat log shows a hidden result. This hides the result on
 * screen, as #785 asks; it is not a secret from a player who reads the client's data,
 * and neither is the result crossing the system socket on its way to the GM.
 */

import { WH40K } from '../config.ts';
import { SYSTEM_ID } from '../constants.ts';
import { t } from '../i18n/t.ts';
import {
    createPartyRoll,
    type PartyRollParticipant,
    partyRollPublicView,
    type PartyRollResult,
    type PartyRollState,
    type PartyRollSummary,
    partyRollSummary,
    type PartyRollTest,
    readPartyRoll,
    recordPartyRollResult,
} from '../rules/party-roll.ts';
import { prepareModifierTooltipData } from '../utils/modifier-tooltip.ts';
import { emitSystemSocket, onSystemSocket, type SystemSocketMessage } from '../utils/system-socket.ts';
import { opposingTestLabel } from './opposed-test-flow.ts';

/** The flag key the card (and the GM's copy) carries the party roll under. */
export const PARTY_ROLL_FLAG = 'partyRoll';
/** The flag key marking the GM's copy of a hidden roll. */
export const PARTY_ROLL_LEDGER_FLAG = 'partyRollLedger';
/** The card. */
const PARTY_ROLL_TEMPLATE = 'systems/wh40k-rpg/templates/chat/party-roll-chat.hbs';
/** The system-socket message a player's result travels to the GM in. */
const PARTY_ROLL_RESULT = 'partyRollResult';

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
    /** Whether this copy shows results: the public card of a hidden roll does not. */
    showResults: boolean;
    /** Whether this is the GM's copy of a hidden roll. */
    ledger: boolean;
    rows: PartyRollRowView[];
}

/**
 * The card's render context for one copy.
 * @param state   The roll as it stands.
 * @param ledger  True for the GM's copy of a hidden roll; false for the public card.
 */
export function partyRollCardContext(state: PartyRollState, ledger: boolean): PartyRollCardContext {
    const view = ledger ? state : partyRollPublicView(state);
    const testLabel = partyRollTestLabel(state.test);
    return {
        party: view,
        testLabel,
        difficultyLabel: partyRollDifficultyLabel(state.difficulty),
        summary: partyRollSummary(view),
        showResults: ledger || !state.hidden,
        ledger,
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

/** The flags a copy of the card carries: the public card never carries a hidden roll's results. */
// eslint-disable-next-line no-restricted-syntax -- boundary: Foundry ChatMessage flags are an untyped JSON bag
function partyRollFlags(state: PartyRollState, ledger: boolean): Record<string, unknown> {
    return { [PARTY_ROLL_FLAG]: ledger ? state : partyRollPublicView(state), ...(ledger ? { [PARTY_ROLL_LEDGER_FLAG]: true } : {}) };
}

/** The ids of the GM users, who receive a hidden roll's copy. */
function gmUserIds(): string[] {
    const ids: string[] = [];
    for (const user of game.users) if (user.isGM) ids.push(user.id);
    return ids;
}

/**
 * Post a party roll (#785): the public card, and for a hidden roll the GM's copy.
 * @returns The roll as posted.
 */
export async function postPartyRoll(
    test: PartyRollTest,
    difficulty: string,
    hidden: boolean,
    participants: readonly PartyRollParticipant[],
): Promise<PartyRollState> {
    const state = createPartyRoll(foundry.utils.randomID(), test, difficulty, hidden, participants);
    const speaker = ChatMessage.getSpeaker({ alias: game.user.name });
    const post = async (ledger: boolean): Promise<void> => {
        const content = await foundry.applications.handlebars.renderTemplate(PARTY_ROLL_TEMPLATE, { ...partyRollCardContext(state, ledger) });
        await ChatMessage.create({
            content,
            speaker,
            style: CONST.CHAT_MESSAGE_STYLES.OTHER,
            flags: { [SYSTEM_ID]: partyRollFlags(state, ledger) },
            whisper: ledger ? gmUserIds() : [],
        });
    };
    await post(false);
    if (hidden) await post(true);
    return state;
}

/** The copies of a party roll this client can see: the public card, and the GM's copy for a GM. */
function partyRollMessages(id: string): ChatMessage[] {
    return game.messages.filter((message) => readPartyRoll(message.getFlag(SYSTEM_ID, PARTY_ROLL_FLAG))?.id === id);
}

/** The roll with every result: the GM's copy when it is hidden, else the public card. */
function fullPartyRoll(id: string): PartyRollState | null {
    let found: PartyRollState | null = null;
    for (const message of partyRollMessages(id)) {
        const state = readPartyRoll(message.getFlag(SYSTEM_ID, PARTY_ROLL_FLAG));
        if (state === null) continue;
        if (message.getFlag(SYSTEM_ID, PARTY_ROLL_LEDGER_FLAG) === true || !state.hidden) return state;
        found = state;
    }
    return found;
}

/**
 * The GM's writes, one after another: two results arriving together would otherwise
 * each read the card before the other's update lands, and the second would drop the
 * first's row.
 */
let writes: Promise<void> = Promise.resolve();

/**
 * Write a character's result into the roll (GM only): every copy is re-rendered with
 * the row filled. A row already rolled is left as it is. Writes run in arrival order.
 */
export async function applyPartyRollResult(id: string, actorUuid: string, result: PartyRollResult): Promise<void> {
    const write = writes.then(async () => writePartyRollResult(id, actorUuid, result));
    // eslint-disable-next-line no-restricted-syntax -- boundary: Promise.prototype.catch hands over an untyped rejection reason
    writes = write.catch((err: unknown) => {
        console.error('WH40K | party roll write failed', err);
    });
    return write;
}

async function writePartyRollResult(id: string, actorUuid: string, result: PartyRollResult): Promise<void> {
    const current = fullPartyRoll(id);
    if (current === null) return;
    const next = recordPartyRollResult(current, actorUuid, result);
    if (next === current) return;
    await Promise.all(
        partyRollMessages(id).map(async (message) => {
            const ledger = message.getFlag(SYSTEM_ID, PARTY_ROLL_LEDGER_FLAG) === true;
            const content = await foundry.applications.handlebars.renderTemplate(PARTY_ROLL_TEMPLATE, { ...partyRollCardContext(next, ledger) });
            await message.update({ content, flags: { [SYSTEM_ID]: partyRollFlags(next, ledger) } });
        }),
    );
}

/** A player's result on its way to the GM. */
interface PartyRollResultMessage extends SystemSocketMessage {
    readonly type: typeof PARTY_ROLL_RESULT;
    readonly id: string;
    readonly actorUuid: string;
    readonly result: PartyRollResult;
}

function isPartyRollResultMessage(message: SystemSocketMessage): message is PartyRollResultMessage {
    return message.type === PARTY_ROLL_RESULT;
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

/** Let the active GM's client write the players' results. */
export function registerPartyRollSocket(): void {
    onSystemSocket((message) => {
        if (!isPartyRollResultMessage(message) || game.users.activeGM?.isSelf !== true) return;
        void applyPartyRollResult(message.id, message.actorUuid, message.result);
    });
}
