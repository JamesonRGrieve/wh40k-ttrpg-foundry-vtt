import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installApplicationV2Stub } from '../testing/app-v2-stub.ts';
import { buildLangStub } from '../testing/lang-stub.ts';
import { OPPOSED_OUTCOME_FLAG, type OpposedPromptContext, readOpposedOutcome } from './opposed-test-flow.ts';

installApplicationV2Stub();
const { OpposedResponseActionData } = await import('./opposed-response-action-data.ts');
const { SimpleSkillData } = await import('./action-data.ts');

const PROMPT: OpposedPromptContext = {
    opposedId: 'contest1',
    initiatorName: 'Ibnad',
    initiatorTest: 'Stealth',
    opponentUuid: 'Actor.guard',
    opponentName: 'Guard',
    test: { kind: 'skill', key: 'awareness' },
};

beforeEach(() => {
    vi.stubGlobal('game', { i18n: buildLangStub() });
    vi.stubGlobal('CONFIG', { wh40k: { characteristics: { willpower: { label: 'WH40K.Characteristic.Willpower' } } } });
    vi.spyOn(SimpleSkillData.prototype, 'descriptionText').mockImplementation(async () => Promise.resolve());
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** The opponent's resolved answer: 31, two degrees of success. */
function answer(actor: object | null): InstanceType<typeof OpposedResponseActionData> {
    const data = new OpposedResponseActionData(PROMPT, { kind: 'characteristic', key: 'willpower' });
    Object.assign(data.rollData, { sourceActor: actor, success: true, dos: 2, dof: 0, roll: { total: 31 } });
    return data;
}

describe('OpposedResponseActionData (#787)', () => {
    it('flags the result so the first test can read it back, naming the test really rolled', async () => {
        const data = answer({ name: 'Guard Captain', system: {}, getCharacteristicFuzzy: () => ({ bonus: 3 }) });
        data.rollData.testedCharacteristicKey = () => 'willpower';
        await data.descriptionText();
        expect(readOpposedOutcome(data.chatFlags[OPPOSED_OUTCOME_FLAG])).toEqual({
            opposedId: 'contest1',
            opponentName: 'Guard Captain',
            testLabel: 'Willpower',
            success: true,
            dos: 2,
            dof: 0,
            charBonus: 3,
            roll: 31,
        });
    });

    it('states whose contest it answers on its card', async () => {
        const data = answer(null);
        await data.descriptionText();
        expect(data.outcome?.opponentName, 'the prompt’s name when the actor is gone').toBe('Guard');
        expect(data.effectOutput).toEqual([{ name: 'Opposed test', effect: "Answers Ibnad's Stealth." }]);
    });
});
