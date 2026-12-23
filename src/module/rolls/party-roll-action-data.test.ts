import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installApplicationV2Stub } from '../testing/app-v2-stub.ts';
import { submitHiddenPartyTest, submitPartyRollResult } from './party-roll-flow.ts';

vi.mock('./party-roll-flow.ts', () => ({ submitHiddenPartyTest: vi.fn(), submitPartyRollResult: vi.fn() }));

installApplicationV2Stub();
const { PartyRollRowActionData } = await import('./party-roll-action-data.ts');
const { SimpleSkillData } = await import('./action-data.ts');

const warn = vi.fn();
const AIM = { label: 'Aim', value: 10, source: 'Half Aim' };

/** A row whose test has been set up: base 35, +10 for Aim, so 45. */
function row(hidden: boolean): InstanceType<typeof PartyRollRowActionData> {
    const data = new PartyRollRowActionData('party1', 'Actor.gus', 'challenging', hidden);
    data.rollData.baseTarget = 35;
    data.rollData.modifierTotal = 10;
    vi.spyOn(data.rollData, 'buildModifierSources').mockImplementation(() => undefined);
    data.rollData.modifierSources = [{ key: 'aim', ...AIM }];
    return data;
}

beforeEach(() => {
    vi.stubGlobal('game', { i18n: { localize: (key: string) => key, format: (key: string) => key }, settings: { get: () => 'raw' } });
    vi.stubGlobal('ui', { notifications: { warn } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('PartyRollRowActionData (#785)', () => {
    it("presets the GM's difficulty and fills the row with the result and every named modifier", async () => {
        const data = row(false);
        expect(data.presetDifficulty).toBe('challenging');
        Object.assign(data.rollData, { roll: { total: 21 }, success: true, dos: 3, dof: 0 });
        await data.sendSimpleTestToChat();
        expect(submitPartyRollResult).toHaveBeenCalledWith(
            'party1',
            'Actor.gus',
            expect.objectContaining({ roll: 21, target: 45, base: 35, success: true, components: [AIM] }),
        );
        expect(submitHiddenPartyTest).not.toHaveBeenCalled();
    });

    it("sends a hidden row's target to the GM without rolling or scoring it here", async () => {
        const data = row(true);
        const scored = vi.spyOn(SimpleSkillData.prototype, 'calculateSuccessOrFailure');
        await data.calculateSuccessOrFailure();
        expect(scored).not.toHaveBeenCalled();
        await data.sendSimpleTestToChat();
        expect(submitHiddenPartyTest).toHaveBeenCalledWith(
            'party1',
            'Actor.gus',
            expect.objectContaining({ target: 45, base: 35, entered: null, autoFail: false }),
        );
        expect(submitPartyRollResult).not.toHaveBeenCalled();
        expect(data.rollData.success, 'no cue plays for a hidden pass').toBe(false);
    });

    it('passes on hand-entered dice, and a condition that fails the test whatever they say', () => {
        const data = row(true);
        Object.assign(data.rollData, { roll: { total: 12 }, success: false });
        expect(data.hiddenTest()).toMatchObject({ entered: 12, autoFail: true });
    });

    it('asks for a roll when only the target was posted', async () => {
        const data = row(false);
        data.rollData.isTargetOnly = true;
        await data.sendSimpleTestToChat();
        expect(warn).toHaveBeenCalledWith('WH40K.PartyRoll.EnterRoll');
        expect(submitPartyRollResult).not.toHaveBeenCalled();
    });
});
