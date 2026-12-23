import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as PartyRollFlow from '../rolls/party-roll-flow.ts';
import { PARTY_ROLL_FLAG, PARTY_ROLL_LEDGER_FLAG, renderPartyRollForGM } from '../rolls/party-roll-flow.ts';
import { createPartyRoll, type PartyRollState, type PartyRollTest, recordPartyRollResult } from '../rules/party-roll.ts';
import { wirePartyRollCard } from './party-roll-actions.ts';

vi.mock('../rolls/party-roll-action-data.ts', () => ({
    PartyRollRowActionData: class {
        constructor(readonly partyId: string, readonly actorUuid: string, readonly difficulty: string, readonly hidden: boolean) {}
    },
}));
vi.mock('../rolls/party-roll-flow.ts', async (original) => ({
    ...(await original<typeof PartyRollFlow>()),
    renderPartyRollForGM: vi.fn(),
}));

interface RowInstance {
    partyId: string;
    actorUuid: string;
    difficulty: string;
    hidden: boolean;
}

/** Stands in for Foundry's Actor class, so `instanceof Actor` holds. */
class ActorStub {
    constructor(readonly name: string, public isOwner: boolean) {}
    rollSkill = vi.fn(async (_skill: string, _speciality: undefined, _options: { instance: RowInstance; specialisation?: string }) => Promise.resolve());
    rollCharacteristicTest = vi.fn((_key: string, _options: { instance: RowInstance }) => undefined);
}

const LORE: PartyRollTest = { kind: 'skill', key: 'commonLore', specialisation: 'Imperium' };
const WILL: PartyRollTest = { kind: 'characteristic', key: 'willpower', specialisation: '' };
const PARTY = [
    { actorUuid: 'Actor.ibnad', name: 'Ibnad' },
    { actorUuid: 'Actor.gus', name: 'Gus' },
];
const RESULT = { roll: 21, target: 45, success: true, dos: 3, dof: 0, base: 45, components: [] };

let ibnad: ActorStub;
let gus: ActorStub;
let isGM: boolean;
const warn = vi.fn();

const cardMarkup = (note = ''): string =>
    `<div data-wh40k-hook="party-roll-card">${note}${PARTY.map(
        (row) => `<button type="button" class="roll-control__party-roll" data-actor-uuid="${row.actorUuid}">Roll</button>`,
    ).join('')}</div>`;

function card(): HTMLElement {
    const root = document.createElement('div');
    root.innerHTML = cardMarkup();
    return root;
}

function messageFor(state: PartyRollState, ledger = false): object {
    return { flags: { 'wh40k-rpg': { [PARTY_ROLL_FLAG]: state, ...(ledger ? { [PARTY_ROLL_LEDGER_FLAG]: true } : {}) } } };
}

const buttonsOf = (root: HTMLElement): string[] =>
    [...root.querySelectorAll<HTMLButtonElement>('.roll-control__party-roll')].map((button) => button.dataset['actorUuid'] ?? '');

async function click(root: HTMLElement, uuid: string): Promise<void> {
    root.querySelector<HTMLButtonElement>(`[data-actor-uuid="${uuid}"]`)?.click();
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

beforeEach(() => {
    ibnad = new ActorStub('Ibnad', false);
    gus = new ActorStub('Gus', true);
    isGM = false;
    const byUuid = new Map([
        ['Actor.ibnad', ibnad],
        ['Actor.gus', gus],
    ]);
    vi.stubGlobal('Actor', ActorStub);
    vi.stubGlobal('CONFIG', { wh40k: { characteristics: { willpower: { label: 'WH40K.Characteristic.Willpower' } } } });
    vi.stubGlobal('fromUuid', async (uuid: string) => Promise.resolve(byUuid.get(uuid) ?? null));
    vi.stubGlobal('ui', { notifications: { warn } });
    vi.stubGlobal('game', {
        get user() {
            return { isGM };
        },
        i18n: { localize: (key: string) => key, format: (key: string) => key },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

describe('wirePartyRollCard (#785)', () => {
    it('leaves a player the Roll button of their own characters only', async () => {
        const root = card();
        await wirePartyRollCard(root, messageFor(createPartyRoll('p1', LORE, 'hard', false, PARTY)));
        expect(buttonsOf(root)).toEqual(['Actor.gus']);
    });

    it("opens the character's own roll with the GM's difficulty and specialisation", async () => {
        const root = card();
        await wirePartyRollCard(root, messageFor(createPartyRoll('p1', LORE, 'hard', true, PARTY)));
        await click(root, 'Actor.gus');
        expect(gus.rollSkill.mock.calls[0]?.[0]).toBe('commonLore');
        expect(gus.rollSkill.mock.calls[0]?.[2]).toMatchObject({
            specialisation: 'Imperium',
            instance: { partyId: 'p1', actorUuid: 'Actor.gus', difficulty: 'hard', hidden: true },
        });
    });

    it('rolls a characteristic for any row on the GM’s client', async () => {
        isGM = true;
        const root = card();
        await wirePartyRollCard(root, messageFor(createPartyRoll('p1', WILL, 'hard', false, PARTY)));
        expect(buttonsOf(root)).toEqual(['Actor.ibnad', 'Actor.gus']);
        await click(root, 'Actor.ibnad');
        expect(ibnad.rollCharacteristicTest.mock.calls[0]?.[0]).toBe('willpower');
    });

    it('refuses a second roll of a filled row', async () => {
        const rolled = recordPartyRollResult(createPartyRoll('p1', LORE, 'hard', false, PARTY), 'Actor.gus', RESULT);
        const root = card();
        await wirePartyRollCard(root, messageFor(rolled));
        await click(root, 'Actor.gus');
        expect(gus.rollSkill).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('WH40K.PartyRoll.AlreadyRolled');
    });

    it("redraws a hidden roll with the results the GM's client holds, and never on a player's", async () => {
        vi.mocked(renderPartyRollForGM).mockResolvedValue(cardMarkup('<p class="secret">Passed</p>'));
        const hidden = createPartyRoll('p1', LORE, 'hard', true, PARTY);

        const seenByPlayer = card();
        await wirePartyRollCard(seenByPlayer, messageFor(hidden));
        expect(renderPartyRollForGM).not.toHaveBeenCalled();
        expect(seenByPlayer.querySelector('.secret')).toBeNull();

        isGM = true;
        const seenByGM = card();
        await wirePartyRollCard(seenByGM, messageFor(hidden));
        expect(seenByGM.querySelector('.secret')).not.toBeNull();
        expect(buttonsOf(seenByGM), 'the redrawn card is wired').toHaveLength(2);
    });

    it('leaves a message without a party roll alone', async () => {
        const root = card();
        await wirePartyRollCard(root, { flags: {} });
        expect(buttonsOf(root)).toHaveLength(2);
        await click(root, 'Actor.gus');
        expect(gus.rollSkill).not.toHaveBeenCalled();
    });
});
