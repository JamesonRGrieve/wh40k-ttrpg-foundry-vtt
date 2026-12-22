import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPartyRoll, type PartyRollResult, type PartyRollSecret, type PartyRollState, readPartyRoll, recordPartyRollResult } from '../rules/party-roll.ts';
import { buildLangStub } from '../testing/lang-stub.ts';
import { emitSystemSocket, emitSystemSocketTo, onSystemSocket, type SystemSocketMessage } from '../utils/system-socket.ts';
import { WH40KSettings } from '../wh40k-rpg-settings.ts';
import {
    applyPartyRollResult,
    type HiddenPartyTest,
    PARTY_ROLL_FLAG,
    PARTY_ROLL_LEDGER_FLAG,
    partyRollCardContext,
    partyRollDifficultyLabel,
    partyRollTestLabel,
    registerPartyRollSocket,
    renderPartyRollForGM,
    scoreHiddenPartyTest,
    submitHiddenPartyTest,
    submitPartyRollResult,
} from './party-roll-flow.ts';

vi.mock('../utils/system-socket.ts', () => ({ emitSystemSocket: vi.fn(), emitSystemSocketTo: vi.fn(), onSystemSocket: vi.fn() }));

const AWARENESS = { kind: 'skill', key: 'awareness', specialisation: '' } as const;
const PARTY = [
    { actorUuid: 'Actor.ibnad', name: 'Ibnad' },
    { actorUuid: 'Actor.gus', name: 'Gus' },
];
const PASS: PartyRollResult = {
    roll: 21,
    target: 45,
    success: true,
    dos: 3,
    dof: 0,
    base: 35,
    components: [{ label: 'Aim', value: 10, source: 'Half Aim' }],
};

/** A chat message holding one copy of a party roll, recording the updates it receives. */
/** What a copy of the card carries in its flags: the roll, and the GM copy's marker. */
type FakeFlagValue = PartyRollState | boolean;

interface FakeMessage {
    flags: Record<string, FakeFlagValue>;
    getFlag: (scope: string, key: string) => FakeFlagValue | undefined;
    update: (data: { content: string; flags: Record<string, Record<string, FakeFlagValue>> }) => Promise<void>;
    contents: string[];
}

function fakeMessage(state: PartyRollState, ledger: boolean): FakeMessage {
    const message: FakeMessage = {
        flags: { [PARTY_ROLL_FLAG]: state, ...(ledger ? { [PARTY_ROLL_LEDGER_FLAG]: true } : {}) },
        getFlag: (_scope, key) => message.flags[key],
        update: async (data) => {
            message.flags = data.flags['wh40k-rpg'] ?? {};
            message.contents.push(data.content);
            return Promise.resolve();
        },
        contents: [],
    };
    return message;
}

/** The users of a table with two GMs and a player; `game.users` filters like an array. */
const USERS = [
    { id: 'gm1', isGM: true, active: true, isSelf: true },
    { id: 'gm2', isGM: true, active: true, isSelf: false },
    { id: 'gm3', isGM: true, active: false, isSelf: false },
    { id: 'player', isGM: false, active: true, isSelf: false },
];

function stubGame(isGM: boolean, messages: FakeMessage[], activeGM: { id?: string; isSelf: boolean } | null = { isSelf: false }): void {
    vi.stubGlobal('game', { i18n: buildLangStub(), user: { isGM, id: 'gm1' }, users: Object.assign([...USERS], { activeGM }), messages });
    vi.stubGlobal('ui', { notifications: { warn: vi.fn() }, chat: { updateMessage: vi.fn() } });
    vi.stubGlobal('foundry', {
        applications: {
            handlebars: {
                renderTemplate: async (_path: string, context: { showResults: boolean }): Promise<string> =>
                    Promise.resolve(`showResults=${String(context.showResults)}`),
            },
        },
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(emitSystemSocket).mockClear();
    vi.mocked(emitSystemSocketTo).mockClear();
    vi.mocked(onSystemSocket).mockClear();
    vi.restoreAllMocks();
});

describe('the party roll card (#785)', () => {
    beforeEach(() => {
        stubGame(true, []);
    });

    it('names the test, with its specialisation when one is called for', () => {
        expect(partyRollTestLabel(AWARENESS)).toBe('Awareness');
        expect(partyRollTestLabel({ kind: 'skill', key: 'commonLore', specialisation: 'Imperium' })).toBe('Common Lore (Imperium)');
    });

    it('names the difficulty with its modifier', () => {
        expect(partyRollDifficultyLabel('hard')).toBe('Hard (-20)');
        expect(partyRollDifficultyLabel('easy')).toBe('Easy (+30)');
        expect(partyRollDifficultyLabel('challenging')).toBe('Challenging (+0)');
    });

    it("hovers each rolled row's tested value and every modifier with its source", () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY), 'Actor.gus', PASS);
        const context = partyRollCardContext(state, false);
        const gus = context.rows.find((row) => row.actorUuid === 'Actor.gus');
        expect(JSON.parse(gus?.tooltip ?? '{}')).toEqual({
            title: 'Gus: Awareness',
            sources: [
                { name: 'Awareness', value: 35 },
                { name: 'Aim (Half Aim)', value: 10 },
            ],
        });
        expect(context.rows.find((row) => row.actorUuid === 'Actor.ibnad')?.tooltip).toBe('');
        expect(context).toMatchObject({ showResults: true, summary: { passed: 1, best: { name: 'Gus', dos: 3 } } });
    });

    it("a hidden roll's stored card carries no result; a GM's client draws them all", () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), 'Actor.gus', PASS);
        const card = partyRollCardContext(state, false);
        expect(card.showResults).toBe(false);
        expect(card.rows.find((row) => row.actorUuid === 'Actor.gus')).toMatchObject({ rolled: true, result: null, tooltip: '' });
        expect(card.summary).toMatchObject({ rolled: 1, passed: 0, best: null });
        const gmView = partyRollCardContext(state, true);
        expect(gmView.showResults).toBe(true);
        expect(gmView.rows.find((row) => row.actorUuid === 'Actor.gus')?.result?.dos).toBe(3);
    });
});

describe("writing a character's result into the roll (#785)", () => {
    it('takes no result from a client for a hidden roll', async () => {
        const card = fakeMessage(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), false);
        stubGame(true, [card]);
        await applyPartyRollResult('p1', 'Actor.gus', PASS);
        expect(card.contents).toEqual([]);
    });

    it('two results arriving together both land', async () => {
        const state = createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY);
        const card = fakeMessage(state, false);
        stubGame(true, [card]);
        await Promise.all([applyPartyRollResult('p1', 'Actor.gus', PASS), applyPartyRollResult('p1', 'Actor.ibnad', { ...PASS, dos: 1 })]);
        expect(readPartyRoll(card.flags[PARTY_ROLL_FLAG])?.rows.map((row) => row.result?.dos)).toEqual([1, 3]);
    });

    it('leaves a row already rolled as it is', async () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY), 'Actor.gus', PASS);
        const card = fakeMessage(state, false);
        stubGame(true, [card]);
        await applyPartyRollResult('p1', 'Actor.gus', { ...PASS, dos: 0, success: false });
        expect(card.contents).toEqual([]);
    });

    it("a player's result goes to the GM over the socket; with no GM on, the player is told", async () => {
        stubGame(false, []);
        await submitPartyRollResult('p1', 'Actor.gus', PASS);
        expect(emitSystemSocket).toHaveBeenCalledWith({ type: 'partyRollResult', id: 'p1', actorUuid: 'Actor.gus', result: PASS });
        vi.mocked(emitSystemSocket).mockClear();
        stubGame(false, [], null);
        await submitPartyRollResult('p1', 'Actor.gus', PASS);
        expect(emitSystemSocket).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalledWith('No GM is connected to record the roll.');
    });
});

describe('a hidden roll is rolled by the GM and told to nobody else (#785)', () => {
    const TEST: HiddenPartyTest = {
        target: 45,
        base: 35,
        components: [{ label: 'Aim', value: 10, source: 'Half Aim' }],
        degreesMethod: 'gen2',
        keepMode: 'normal',
        autoFail: false,
        entered: 21,
    };

    /** Stand in for this client's own store of hidden results. */
    function stubSecrets(initial: PartyRollSecret[] = []): { held: () => PartyRollSecret[] } {
        let held = initial;
        vi.spyOn(WH40KSettings, 'getPartyRollSecrets').mockImplementation(() => held);
        vi.spyOn(WH40KSettings, 'setPartyRollSecrets').mockImplementation(async (secrets) => {
            held = [...secrets];
            return Promise.resolve();
        });
        return { held: () => held };
    }

    /** The roll a card holds. */
    function rollOn(card: ReturnType<typeof fakeMessage>): PartyRollState {
        const stored = readPartyRoll(card.flags[PARTY_ROLL_FLAG]);
        if (stored === null) throw new Error('the card lost its roll');
        return stored;
    }

    /** What the client does with a message that arrives on the socket. */
    function receiver(): (message: SystemSocketMessage) => void {
        registerPartyRollSocket();
        const handler = vi.mocked(onSystemSocket).mock.calls.at(0)?.[0];
        if (handler === undefined) throw new Error('no socket handler registered');
        return handler;
    }

    it('scores the die: a pass, a fail, and a condition that fails the test whatever the die says', () => {
        expect(scoreHiddenPartyTest(TEST, 21)).toEqual(PASS);
        expect(scoreHiddenPartyTest(TEST, 66)).toMatchObject({ success: false, dos: 0, dof: 3 });
        const failed = scoreHiddenPartyTest({ ...TEST, autoFail: true }, 21);
        expect(failed).toMatchObject({ success: false, dos: 0 });
        expect(failed.dof).toBeGreaterThanOrEqual(0);
    });

    it("a player's client sends the target to the active GM alone, and no result", async () => {
        stubGame(false, [], { id: 'gm1', isSelf: false });
        await submitHiddenPartyTest('p1', 'Actor.gus', { ...TEST, entered: null });
        expect(emitSystemSocket).not.toHaveBeenCalled();
        expect(emitSystemSocketTo).toHaveBeenCalledExactlyOnceWith(['gm1'], {
            type: 'partyRollHidden',
            id: 'p1',
            actorUuid: 'Actor.gus',
            test: { ...TEST, entered: null },
        });
    });

    it('with no GM on, the player is told', async () => {
        stubGame(false, [], null);
        await submitHiddenPartyTest('p1', 'Actor.gus', TEST);
        expect(emitSystemSocketTo).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalledWith('No GM is connected to record the roll.');
    });

    it("keeps the result on the GMs' clients; the stored card says only who rolled", async () => {
        const secrets = stubSecrets();
        const card = fakeMessage(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), false);
        stubGame(true, [card], { id: 'gm1', isSelf: true });
        await submitHiddenPartyTest('p1', 'Actor.gus', TEST);
        expect(secrets.held()).toEqual([{ id: 'p1', results: { 'Actor.gus': PASS } }]);
        const stored = rollOn(card);
        expect(stored.rows.find((row) => row.actorUuid === 'Actor.gus')).toMatchObject({ rolled: true, result: null });
        expect(card.contents).toEqual(['showResults=false']);
        // The other connected GM, and nobody else.
        expect(emitSystemSocketTo).toHaveBeenCalledExactlyOnceWith(['gm2'], { type: 'partyRollSecrets', secrets: secrets.held() });
        expect(emitSystemSocket).not.toHaveBeenCalled();
        expect(await renderPartyRollForGM(stored)).toBe('showResults=true');
    });

    it('rolls a row once', async () => {
        const secrets = stubSecrets();
        const card = fakeMessage(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), false);
        stubGame(true, [card], { id: 'gm1', isSelf: true });
        await submitHiddenPartyTest('p1', 'Actor.gus', TEST);
        await submitHiddenPartyTest('p1', 'Actor.gus', { ...TEST, entered: 99 });
        expect(secrets.held()).toEqual([{ id: 'p1', results: { 'Actor.gus': PASS } }]);
    });

    it('a GM who connects asks the other GMs, and an answering GM replies to that GM alone', () => {
        const held = [{ id: 'p1', results: { 'Actor.gus': PASS } }];
        stubSecrets(held);
        stubGame(true, []);
        const receive = receiver();
        expect(emitSystemSocketTo).toHaveBeenCalledExactlyOnceWith(['gm2'], { type: 'partyRollSecretsWanted', userId: 'gm1' });
        vi.mocked(emitSystemSocketTo).mockClear();
        const wanted: SystemSocketMessage & { userId: string } = { type: 'partyRollSecretsWanted', userId: 'gm2' };
        receive(wanted);
        expect(emitSystemSocketTo).toHaveBeenCalledExactlyOnceWith(['gm2'], { type: 'partyRollSecrets', secrets: held });
    });

    it('a player asks for nothing, answers nothing and keeps nothing', () => {
        const secrets = stubSecrets();
        stubGame(false, []);
        const receive = receiver();
        const sent: SystemSocketMessage & { secrets: PartyRollSecret[] } = {
            type: 'partyRollSecrets',
            secrets: [{ id: 'p1', results: { 'Actor.gus': PASS } }],
        };
        receive(sent);
        expect(secrets.held()).toEqual([]);
        expect(emitSystemSocketTo).not.toHaveBeenCalled();
    });

    it("another GM's results are kept and the card is redrawn", async () => {
        const secrets = stubSecrets();
        const card = fakeMessage(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), false);
        stubGame(true, [card]);
        const receive = receiver();
        const sent: SystemSocketMessage & { secrets: PartyRollSecret[] } = {
            type: 'partyRollSecrets',
            secrets: [{ id: 'p1', results: { 'Actor.gus': PASS } }],
        };
        receive(sent);
        await vi.waitFor(() => {
            expect(ui.chat.updateMessage).toHaveBeenCalledWith(card);
        });
        expect(secrets.held()).toEqual(sent.secrets);
    });
});
