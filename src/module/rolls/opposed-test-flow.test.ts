import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    closeOpposedPrompt,
    findOpposedOutcome,
    isPlainSkillTest,
    type OpposedOutcome,
    type OpposedPromptContext,
    opposingTestLabel,
    opposingTestOptions,
    pendingOpposedCard,
    readOpposedOutcome,
    readOpposedPrompt,
    resolvedOpposedCard,
    tieBreakBonus,
} from './opposed-test-flow.ts';

/** Echo localiser: a format renders `key{param=value,…}` so the test can see what was asked for. */
function echoI18n(): { lang: string; localize: (key: string) => string; format: (key: string, data: Record<string, string>) => string } {
    return {
        lang: 'en',
        localize: (key: string) => key,
        format: (key: string, data: Record<string, string>) =>
            `${key}{${Object.entries(data)
                .map(([k, v]) => `${k}=${v}`)
                .join(',')}}`,
    };
}

const PROMPT: OpposedPromptContext = {
    opposedId: 'roll-1',
    initiatorName: 'Vex',
    initiatorTest: 'Stealth Test',
    opponentUuid: 'Actor.guard',
    opponentName: 'Sentry',
    test: { kind: 'skill', key: 'awareness' },
};

const OUTCOME: OpposedOutcome = {
    opposedId: 'roll-1',
    opponentName: 'Sentry',
    testLabel: 'Awareness',
    success: true,
    dos: 1,
    dof: 0,
    charBonus: 3,
    roll: 27,
};

beforeEach(() => {
    vi.stubGlobal('game', { i18n: echoI18n(), messages: [] });
    vi.stubGlobal('CONFIG', { wh40k: { characteristics: { willpower: { label: 'WH40K.Characteristic.Willpower' } } } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('flag payloads (#787)', () => {
    it('a prompt and an outcome survive the round trip through message flags', () => {
        expect(readOpposedPrompt(JSON.parse(JSON.stringify(PROMPT)))).toEqual(PROMPT);
        expect(readOpposedOutcome(JSON.parse(JSON.stringify(OUTCOME)))).toEqual(OUTCOME);
    });

    it('anything else reads as no payload', () => {
        expect(readOpposedPrompt(undefined)).toBeNull();
        expect(readOpposedPrompt({ opposedId: 'x', opponentUuid: 'y', test: { kind: 'talent', key: 'z' } })).toBeNull();
        expect(readOpposedOutcome({ opposedId: 'x', dos: 'one', dof: 0, roll: 5 })).toBeNull();
    });

    it('a missing tie-break bonus reads as 0', () => {
        const { charBonus: _dropped, ...rest } = OUTCOME;
        expect(readOpposedOutcome(rest)?.charBonus).toBe(0);
    });
});

describe('answered prompts', () => {
    it('finds the result already posted for a contest', () => {
        const message = { getFlag: (_scope: string, key: string) => (key === 'opposedOutcome' ? OUTCOME : undefined) };
        vi.stubGlobal('game', { i18n: echoI18n(), messages: [message] });
        expect(findOpposedOutcome('roll-1')?.roll).toBe(27);
        expect(findOpposedOutcome('roll-2')).toBeNull();
    });

    it('closes the prompt for that contest and leaves others open', () => {
        const root = document.createElement('div');
        root.innerHTML = `
            <div data-opposed-prompt="roll-1"><select><option>a</option></select><button>Roll</button><p data-opposed-status hidden></p></div>
            <div data-opposed-prompt="roll-2"><button>Roll</button></div>`;
        closeOpposedPrompt(root, 'roll-1', 'answered');
        expect(root.querySelector<HTMLSelectElement>('select')?.disabled).toBe(true);
        const buttons = root.querySelectorAll('button');
        expect(buttons.item(0).disabled).toBe(true);
        expect(buttons.item(1).disabled).toBe(false);
        const status = root.querySelector<HTMLElement>('[data-opposed-status]');
        expect(status?.hidden).toBe(false);
        expect(status?.textContent).toBe('answered');
    });
});

describe('card text', () => {
    it('waits on the opponent', () => {
        const card = pendingOpposedCard('Sentry', 'Awareness');
        expect(card.status).toBe('pending');
        expect(card.summary).toBe('WH40K.OpposedTest.Pending{opponent=Sentry,test=Awareness}');
    });

    it('names the winner and the margin, the tie-break that decided it, or the stalemate', () => {
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'initiator', margin: 2, decidedBy: 'degrees' }).summary).toBe(
            'WH40K.OpposedTest.WonBy.Other{winner=Vex,loser=Sentry,margin=2}',
        );
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'target', margin: 1, decidedBy: 'degrees' }).summary).toBe(
            'WH40K.OpposedTest.WonBy.One{winner=Sentry,loser=Vex,margin=1}',
        );
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'initiator', margin: 0, decidedBy: 'charBonus' }).summary).toBe(
            'WH40K.OpposedTest.WonOnBonus{winner=Vex,loser=Sentry}',
        );
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'target', margin: 0, decidedBy: 'roll' }).summary).toBe(
            'WH40K.OpposedTest.WonOnRoll{winner=Sentry,loser=Vex}',
        );
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'stalemate', margin: 0, decidedBy: 'bothFailed' }).summary).toBe('WH40K.OpposedTest.Stalemate');
        expect(resolvedOpposedCard('Vex', OUTCOME, { winner: 'stalemate', margin: 0, decidedBy: 'deadHeat' }).summary).toBe('WH40K.OpposedTest.DeadHeat');
    });
});

describe('the "Opposed by" choices', () => {
    it('names a skill from the catalog and a characteristic from the langpack', () => {
        expect(opposingTestLabel({ kind: 'skill', key: 'sleightOfHand' })).toBe('Sleight of Hand');
        expect(opposingTestLabel({ kind: 'characteristic', key: 'willpower' })).toBe('WH40K.Characteristic.Willpower');
    });

    it("lists the line's skills (no specialist groups) and the nine characteristics, the chosen one selected", () => {
        const groups = opposingTestOptions('dh2', { kind: 'skill', key: 'awareness' });
        const skillValues = groups.skills.map((option) => option.value);
        expect(skillValues).toContain('skill:awareness');
        expect(skillValues).toContain('skill:deceive');
        // DH1/RT-only skills and specialist groups are left out of a DH2 roll.
        expect(skillValues).not.toContain('skill:silentMove');
        expect(skillValues).not.toContain('skill:commonLore');
        expect(groups.skills.filter((option) => option.isSelected).map((option) => option.value)).toEqual(['skill:awareness']);
        expect(groups.characteristics).toHaveLength(9);
        expect(groups.characteristics.some((option) => option.value === 'characteristic:influence')).toBe(false);
        // Sorted by name for the select.
        const labels = groups.skills.map((option) => option.label);
        expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));
    });

    it('lists the specialist skills apart, for a party roll that names a specialisation (#785)', () => {
        const groups = opposingTestOptions('dh2', { kind: 'skill', key: 'commonLore' });
        const specialistValues = groups.specialists.map((option) => option.value);
        expect(specialistValues).toContain('skill:commonLore');
        expect(specialistValues).not.toContain('skill:awareness');
        expect(groups.specialists.filter((option) => option.isSelected).map((option) => option.value)).toEqual(['skill:commonLore']);
    });

    it('a DH1 roll lists the DH1 skills', () => {
        expect(opposingTestOptions('dh1', { kind: 'characteristic', key: 'willpower' }).skills.map((option) => option.value)).toContain('skill:silentMove');
    });
});

describe('which skill tests may be made opposed', () => {
    it('a plain test may; one routed through an action or carrying sourced rows may not', () => {
        expect(isPlainSkillTest({})).toBe(true);
        expect(isPlainSkillTest({ instance: {} })).toBe(false);
        expect(isPlainSkillTest({ sourcedModifiers: { bucket: 'vehicle', components: [] } })).toBe(false);
    });
});

describe('the tie-break bonus', () => {
    const characteristics: Record<string, { bonus: number; effectiveBonus?: number }> = {
        agility: { bonus: 4 },
        perception: { bonus: 3, effectiveBonus: 5 },
    };
    const lookup = (key: string): { bonus: number; effectiveBonus?: number } | undefined =>
        characteristics[key.toLowerCase()] ?? (key === 'Per' ? characteristics['perception'] : undefined);

    it("reads the test's characteristic, preferring the effective bonus", () => {
        const actor = { getCharacteristicFuzzy: lookup, system: {} };
        expect(tieBreakBonus({ sourceActor: actor, rollKey: 'agility', type: 'Characteristic', testedCharacteristicKey: () => 'agility' })).toBe(4);
        expect(tieBreakBonus({ sourceActor: actor, rollKey: 'awareness', type: 'Skill', testedCharacteristicKey: () => 'perception' })).toBe(5);
    });

    it("falls back to an NPC's skill row for a skill's governing characteristic", () => {
        const npc = { getCharacteristicFuzzy: lookup, system: { skillRowCharacteristic: (key: string) => (key === 'awareness' ? 'Per' : '') } };
        expect(tieBreakBonus({ sourceActor: npc, rollKey: 'awareness', type: 'Skill', testedCharacteristicKey: () => '' })).toBe(5);
    });

    it('is 0 with no tester or no known characteristic', () => {
        expect(tieBreakBonus({ sourceActor: null, rollKey: 'agility', type: 'Characteristic', testedCharacteristicKey: () => 'agility' })).toBe(0);
        const actor = { getCharacteristicFuzzy: lookup, system: {} };
        expect(tieBreakBonus({ sourceActor: actor, rollKey: 'awareness', type: 'Skill', testedCharacteristicKey: () => '' })).toBe(0);
    });
});
