import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPartyRoll, type PartyRollResult, type PartyRollState, readPartyRoll, recordPartyRollResult } from '../rules/party-roll.ts';
import { buildLangStub } from '../testing/lang-stub.ts';
import { emitSystemSocket } from '../utils/system-socket.ts';
import {
    applyPartyRollResult,
    PARTY_ROLL_FLAG,
    PARTY_ROLL_LEDGER_FLAG,
    partyRollCardContext,
    partyRollDifficultyLabel,
    partyRollTestLabel,
    submitPartyRollResult,
} from './party-roll-flow.ts';

vi.mock('../utils/system-socket.ts', () => ({ emitSystemSocket: vi.fn(), onSystemSocket: vi.fn() }));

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

function stubGame(isGM: boolean, messages: FakeMessage[], activeGM: object | null = { isSelf: false }): void {
    vi.stubGlobal('game', { i18n: buildLangStub(), user: { isGM }, users: { activeGM }, messages });
    vi.stubGlobal('ui', { notifications: { warn: vi.fn() } });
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

    it("a hidden roll's public card carries no result; the GM's copy carries them all", () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), 'Actor.gus', PASS);
        const card = partyRollCardContext(state, false);
        expect(card.showResults).toBe(false);
        expect(card.rows.find((row) => row.actorUuid === 'Actor.gus')).toMatchObject({ rolled: true, result: null, tooltip: '' });
        expect(card.summary).toMatchObject({ rolled: 1, passed: 0, best: null });
        const ledger = partyRollCardContext(state, true);
        expect(ledger.showResults).toBe(true);
        expect(ledger.rows.find((row) => row.actorUuid === 'Actor.gus')?.result?.dos).toBe(3);
    });
});

describe("writing a character's result into the roll (#785)", () => {
    it('fills the row on every copy; the public card of a hidden roll stays result-free', async () => {
        const state = createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY);
        const card = fakeMessage(state, false);
        const ledger = fakeMessage(state, true);
        stubGame(true, [card, ledger]);
        await applyPartyRollResult('p1', 'Actor.gus', PASS);
        const publicRow = readPartyRoll(card.flags[PARTY_ROLL_FLAG])?.rows.find((row) => row.actorUuid === 'Actor.gus');
        expect(publicRow).toMatchObject({ rolled: true, result: null });
        expect(readPartyRoll(ledger.flags[PARTY_ROLL_FLAG])?.rows.find((row) => row.actorUuid === 'Actor.gus')?.result).toEqual(PASS);
        expect(card.contents).toEqual(['showResults=false']);
        expect(ledger.contents).toEqual(['showResults=true']);
    });

    it('builds on the GM copy, so an earlier hidden result is not lost', async () => {
        let full = createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY);
        full = recordPartyRollResult(full, 'Actor.ibnad', { ...PASS, dos: 1 });
        const card = fakeMessage({ ...full, rows: full.rows.map((row) => ({ ...row, result: null })) }, false);
        const ledger = fakeMessage(full, true);
        stubGame(true, [card, ledger]);
        await applyPartyRollResult('p1', 'Actor.gus', PASS);
        const rows = readPartyRoll(ledger.flags[PARTY_ROLL_FLAG])?.rows ?? [];
        expect(rows.map((row) => row.result?.dos)).toEqual([1, 3]);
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
