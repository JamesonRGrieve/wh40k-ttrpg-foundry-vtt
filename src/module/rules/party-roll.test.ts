import { describe, expect, it } from 'vitest';
import {
    createPartyRoll,
    defaultPartyRollParticipants,
    type PartyRollCandidate,
    mergePartyRollSecrets,
    PARTY_ROLL_SECRETS_KEPT,
    parsePartyRollSecrets,
    partyRollPublicView,
    type PartyRollResult,
    partyRollRow,
    partyRollSummary,
    readPartyRoll,
    readPartyRollResult,
    recordPartyRollResult,
    revealPartyRoll,
} from './party-roll.ts';

const AWARENESS = { kind: 'skill', key: 'awareness', specialisation: '' } as const;
const IBNAD = { actorUuid: 'Actor.ibnad', name: 'Ibnad' };
const PARTY = [IBNAD, { actorUuid: 'Actor.gus', name: 'Gus' }, { actorUuid: 'Actor.magnus', name: 'Magnus' }];

function result(success: boolean, dos: number, roll: number): PartyRollResult {
    return {
        roll,
        target: 45,
        success,
        dos: success ? dos : 0,
        dof: success ? 0 : dos,
        base: 35,
        components: [{ label: 'Aim', value: 10, source: 'Half Aim' }],
    };
}

describe('a party roll (#785)', () => {
    it('starts with one empty row per participant, each once', () => {
        const state = createPartyRoll('p1', AWARENESS, 'challenging', false, [...PARTY, IBNAD]);
        expect(state.rows.map((row) => row.name)).toEqual(['Ibnad', 'Gus', 'Magnus']);
        expect(state.rows.every((row) => !row.rolled && row.result === null)).toBe(true);
    });

    it("fills a character's row once; a second result for the row is ignored", () => {
        const state = createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY);
        const once = recordPartyRollResult(state, 'Actor.gus', result(true, 2, 20));
        expect(partyRollRow(once, 'Actor.gus')).toMatchObject({ rolled: true, result: { dos: 2 } });
        expect(recordPartyRollResult(once, 'Actor.gus', result(false, 1, 90))).toBe(once);
        expect(recordPartyRollResult(once, 'Actor.nobody', result(true, 1, 10))).toBe(once);
        // The original state is left as it was.
        expect(partyRollRow(state, 'Actor.gus')?.rolled).toBe(false);
    });

    it('summarises the passes and the best result, ties going to the lower roll', () => {
        let state = createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY);
        state = recordPartyRollResult(state, 'Actor.ibnad', result(true, 3, 12));
        state = recordPartyRollResult(state, 'Actor.gus', result(true, 3, 8));
        expect(partyRollSummary(state)).toEqual({ total: 3, rolled: 2, passed: 2, best: { name: 'Gus', dos: 3 }, complete: false });
        state = recordPartyRollResult(state, 'Actor.magnus', result(false, 2, 88));
        expect(partyRollSummary(state)).toMatchObject({ rolled: 3, passed: 2, complete: true });
    });

    it('has no best when nobody passed', () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'hard', false, PARTY), 'Actor.gus', result(false, 1, 70));
        expect(partyRollSummary(state)).toMatchObject({ passed: 0, best: null });
    });

    it("a hidden roll's public view shows who rolled but no result", () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), 'Actor.gus', result(true, 2, 20));
        const view = partyRollPublicView(state);
        expect(partyRollRow(view, 'Actor.gus')).toMatchObject({ rolled: true, result: null });
        expect(partyRollSummary(view)).toMatchObject({ rolled: 1, passed: 0, best: null });
        // An open roll's public view is the roll itself.
        const open = recordPartyRollResult(createPartyRoll('p2', AWARENESS, 'challenging', false, PARTY), 'Actor.gus', result(true, 2, 20));
        expect(partyRollRow(partyRollPublicView(open), 'Actor.gus')?.result?.dos).toBe(2);
    });

    it('reads a stored roll back from its flag and refuses a malformed one', () => {
        const state = recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', false, PARTY), 'Actor.gus', result(true, 2, 20));
        expect(readPartyRoll(JSON.parse(JSON.stringify(state)))).toEqual(state);
        expect(readPartyRoll(null)).toBeNull();
        expect(readPartyRoll({ id: 'p1' })).toBeNull();
        expect(readPartyRollResult({ roll: 'x' })).toBeNull();
        expect(readPartyRollResult(result(true, 1, 5))).toEqual(result(true, 1, 5));
    });
});

describe('who a party roll calls on by default (#785)', () => {
    const candidate = (actorUuid: string, flags: Partial<PartyRollCandidate>): PartyRollCandidate => ({
        actorUuid,
        name: actorUuid,
        controlled: false,
        playerCharacter: false,
        onScene: false,
        ...flags,
    });

    it('the selected tokens, when the GM selected any', () => {
        const candidates = [candidate('a', { controlled: true }), candidate('b', { playerCharacter: true, onScene: true })];
        expect(defaultPartyRollParticipants(candidates)).toEqual(['a']);
    });

    it('else the player characters on the scene, else every player character', () => {
        const pcs = [candidate('a', { playerCharacter: true, onScene: true }), candidate('b', { playerCharacter: true })];
        expect(defaultPartyRollParticipants(pcs)).toEqual(['a']);
        expect(defaultPartyRollParticipants([candidate('b', { playerCharacter: true }), candidate('c', {})])).toEqual(['b']);
        expect(defaultPartyRollParticipants([])).toEqual([]);
    });
});

describe("a hidden roll's results, kept on the GMs' clients (#785)", () => {
    const PASSED = result(true, 2, 20);
    const FAILED = result(false, 1, 70);

    it('fills the results a client holds into the card it draws', () => {
        const stored = partyRollPublicView(
            recordPartyRollResult(createPartyRoll('p1', AWARENESS, 'challenging', true, PARTY), 'Actor.gus', PASSED),
        );
        const shown = revealPartyRoll(stored, [{ id: 'p1', results: { 'Actor.gus': PASSED } }]);
        expect(partyRollRow(shown, 'Actor.gus')?.result).toEqual(PASSED);
        expect(partyRollRow(shown, 'Actor.ibnad')?.result).toBeNull();
        expect(revealPartyRoll(stored, [{ id: 'other', results: { 'Actor.gus': PASSED } }])).toBe(stored);
    });

    it('merges what another GM sends without replacing a result already held', () => {
        const held = [{ id: 'p1', results: { 'Actor.gus': PASSED } }];
        const merged = mergePartyRollSecrets(held, [
            { id: 'p1', results: { 'Actor.gus': FAILED, 'Actor.ibnad': FAILED } },
            { id: 'p2', results: { 'Actor.gus': FAILED } },
        ]);
        expect(merged).toEqual([
            { id: 'p1', results: { 'Actor.gus': PASSED, 'Actor.ibnad': FAILED } },
            { id: 'p2', results: { 'Actor.gus': FAILED } },
        ]);
    });

    it('forgets the oldest rolls past the limit', () => {
        const many = Array.from({ length: PARTY_ROLL_SECRETS_KEPT + 2 }, (_unused, index) => ({ id: `p${index}`, results: {} }));
        const kept = mergePartyRollSecrets([], many);
        expect(kept).toHaveLength(PARTY_ROLL_SECRETS_KEPT);
        expect(kept[0]?.id).toBe('p2');
    });

    it('reads the stored results back and drops what does not read', () => {
        const secrets = [{ id: 'p1', results: { 'Actor.gus': PASSED } }];
        expect(parsePartyRollSecrets(JSON.parse(JSON.stringify(secrets)))).toEqual(secrets);
        expect(parsePartyRollSecrets({})).toEqual([]);
        expect(parsePartyRollSecrets([null, { id: 1, results: {} }, { id: 'p2', results: { 'Actor.gus': { roll: 'x' } } }])).toEqual([{ id: 'p2', results: {} }]);
    });
});
