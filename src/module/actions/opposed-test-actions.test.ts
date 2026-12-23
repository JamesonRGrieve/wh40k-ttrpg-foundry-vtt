import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionData } from '../rolls/action-data.ts';
import { OPPOSED_OUTCOME_FLAG, OPPOSED_PROMPT_FLAG, type OpposedOutcome, type OpposedPromptContext } from '../rolls/opposed-test-flow.ts';
import type * as RollHelpers from '../rolls/roll-helpers.ts';
import { rerenderActionDataInChat } from '../rolls/roll-helpers.ts';
import { onOpposedTestMessage, wireOpposedPrompt } from './opposed-test-actions.ts';

vi.mock('../rolls/opposed-response-action-data.ts', () => ({
    OpposedResponseActionData: class {
        constructor(readonly prompt: object, readonly test: object) {}
    },
}));
vi.mock('../rolls/roll-helpers.ts', async (original) => ({
    ...(await original<typeof RollHelpers>()),
    rerenderActionDataInChat: vi.fn(),
}));

const PROMPT: OpposedPromptContext = {
    opposedId: 'contest1',
    initiatorName: 'Ibnad',
    initiatorTest: 'Stealth',
    opponentUuid: 'Actor.guard',
    opponentName: 'Guard',
    test: { kind: 'skill', key: 'awareness' },
};
const OUTCOME: OpposedOutcome = {
    opposedId: 'contest1',
    opponentName: 'Guard',
    testLabel: 'Awareness',
    success: true,
    dos: 2,
    dof: 0,
    charBonus: 3,
    roll: 31,
};

/** Stands in for Foundry's Actor class, so `instanceof Actor` holds. */
class ActorStub {
    readonly name = 'Guard';
    isOwner = true;
    rollSkill = vi.fn(async (_skill: string, _speciality: string | undefined, _options: { instance: { test: object } }) => Promise.resolve());
    rollCharacteristicTest = vi.fn((_key: string, _options: { instance: { test: object } }) => undefined);
}

type Flags = Partial<Record<typeof OPPOSED_PROMPT_FLAG | typeof OPPOSED_OUTCOME_FLAG, OpposedPromptContext | OpposedOutcome>>;

interface FakeMessage {
    flags: { 'wh40k-rpg': Flags };
    getFlag: (scope: string, key: keyof Flags) => Flags[keyof Flags];
    isAuthor: boolean;
    whisper: string[];
}

function message(flags: Flags, whisper: string[] = []): FakeMessage {
    return { flags: { 'wh40k-rpg': flags }, getFlag: (_scope, key) => flags[key], isAuthor: false, whisper };
}

// eslint-disable-next-line no-restricted-syntax -- test: structural stand-in for a Foundry ChatMessage, which cannot be built under happy-dom
const asChatMessage = (fake: FakeMessage): ChatMessage => fake as unknown as ChatMessage;

/** The prompt card, as its template lays it out. */
function promptCard(): HTMLElement {
    const root = document.createElement('div');
    root.innerHTML = `<div data-opposed-prompt="contest1">
        <label data-opposed-test-picker><select data-opposed-test-select>
            <option value="skill:awareness" selected>Awareness</option><option value="characteristic:willpower">Willpower</option>
        </select></label>
        <button type="button" class="roll-control__opposed-respond">Roll</button><p data-opposed-status hidden></p></div>`;
    document.body.append(root);
    return root;
}

let guard: ActorStub;
let isGM: boolean;
let log: FakeMessage[];
const warn = vi.fn();
const info = vi.fn();

const settle = async (): Promise<void> =>
    new Promise((resolve) => {
        setTimeout(resolve, 0);
    });

async function clickRoll(root: HTMLElement): Promise<void> {
    root.querySelector<HTMLButtonElement>('.roll-control__opposed-respond')?.click();
    await settle();
}

/** The GM chooses another opposing test in the prompt's picker. */
function pick(root: HTMLElement, value: string): void {
    const picker = root.querySelector('select');
    if (picker === null) throw new Error('the prompt has no picker');
    picker.value = value;
}

beforeEach(() => {
    guard = new ActorStub();
    isGM = true;
    log = [];
    vi.stubGlobal('Actor', ActorStub);
    vi.stubGlobal('CONFIG', { wh40k: { characteristics: { willpower: { label: 'WH40K.Characteristic.Willpower' } } } });
    vi.stubGlobal('CSS', { escape: (value: string) => value });
    vi.stubGlobal('fromUuid', async (uuid: string) => Promise.resolve(uuid === 'Actor.guard' ? guard : null));
    vi.stubGlobal('ui', { notifications: { warn, info } });
    vi.stubGlobal('game', {
        get user() {
            return { isGM, id: 'me' };
        },
        get messages() {
            return log;
        },
        i18n: { localize: (key: string) => key, format: (key: string) => key },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    document.body.innerHTML = '';
});

describe('wireOpposedPrompt (#787)', () => {
    it("rolls the named test through the opponent's own dialog", async () => {
        const root = promptCard();
        wireOpposedPrompt(root, message({ [OPPOSED_PROMPT_FLAG]: PROMPT }));
        await clickRoll(root);
        expect(guard.rollSkill).toHaveBeenCalledTimes(1);
        expect(guard.rollSkill.mock.calls[0]?.[0]).toBe('awareness');
        expect(guard.rollSkill.mock.calls[0]?.[2].instance.test).toEqual(PROMPT.test);
    });

    it('lets the GM pick another opposing test', async () => {
        const root = promptCard();
        wireOpposedPrompt(root, message({ [OPPOSED_PROMPT_FLAG]: PROMPT }));
        pick(root, 'characteristic:willpower');
        await clickRoll(root);
        expect(guard.rollCharacteristicTest.mock.calls[0]?.[0]).toBe('willpower');
        expect(guard.rollSkill).not.toHaveBeenCalled();
    });

    it("gives the opponent's owner no picker, and refuses anyone else", async () => {
        isGM = false;
        const root = promptCard();
        wireOpposedPrompt(root, message({ [OPPOSED_PROMPT_FLAG]: PROMPT }));
        expect(root.querySelector('select')).toBeNull();
        guard.isOwner = false;
        await clickRoll(root);
        expect(guard.rollSkill).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('WH40K.OpposedTest.NotYours');
    });

    it('closes a prompt already answered, and refuses an answer that arrived since it was drawn', async () => {
        const late = promptCard();
        wireOpposedPrompt(late, message({ [OPPOSED_PROMPT_FLAG]: PROMPT }));
        log.push(message({ [OPPOSED_OUTCOME_FLAG]: OUTCOME }));
        await clickRoll(late);
        expect(guard.rollSkill).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('WH40K.OpposedTest.AlreadyAnswered');

        const answered = promptCard();
        wireOpposedPrompt(answered, message({ [OPPOSED_PROMPT_FLAG]: PROMPT }));
        expect(answered.querySelector('button')?.disabled).toBe(true);
    });

    it('leaves a message without a prompt alone', async () => {
        const root = promptCard();
        wireOpposedPrompt(root, message({}));
        await clickRoll(root);
        expect(guard.rollSkill).not.toHaveBeenCalled();
    });
});

describe('onOpposedTestMessage (#787)', () => {
    it('tells the people asked to roll, and nobody else', () => {
        const holder = { getActionData: () => null };
        onOpposedTestMessage(holder, asChatMessage(message({ [OPPOSED_PROMPT_FLAG]: PROMPT }, ['other'])));
        expect(info).not.toHaveBeenCalled();
        onOpposedTestMessage(holder, asChatMessage(message({ [OPPOSED_PROMPT_FLAG]: PROMPT }, ['me'])));
        expect(info).toHaveBeenCalledTimes(1);
    });

    it('decides the contest this client holds, once, and closes the open prompt', () => {
        const root = promptCard();
        const opposed = { status: 'pending' };
        const held = {
            opposed,
            resolveOpposedTest: vi.fn(() => {
                opposed.status = 'resolved';
            }),
        };
        // eslint-disable-next-line no-restricted-syntax -- test: the two ActionData members the handler reads; the class needs a live roll
        const holder = { getActionData: () => held as unknown as ActionData };
        const result = asChatMessage(message({ [OPPOSED_OUTCOME_FLAG]: OUTCOME }));
        onOpposedTestMessage(holder, result);
        onOpposedTestMessage(holder, result);
        expect(held.resolveOpposedTest).toHaveBeenCalledTimes(1);
        expect(held.resolveOpposedTest).toHaveBeenCalledWith(OUTCOME);
        expect(rerenderActionDataInChat).toHaveBeenCalledTimes(1);
        expect(root.querySelector('button')?.disabled).toBe(true);
    });
});
