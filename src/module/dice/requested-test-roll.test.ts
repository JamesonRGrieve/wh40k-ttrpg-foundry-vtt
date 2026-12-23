import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { REQUESTED_TEST_OPTION, type RequestedTest, requestedTestOf } from '../rules/requested-test.ts';
import { buildLangStub } from '../testing/lang-stub.ts';

interface RollJSON {
    class: string;
    formula: string;
    total: number;
    options: { [key: string]: RequestedTest | string };
}

/** Stands in for Foundry's Roll: it rebuilds itself from its JSON and draws a dice tooltip. */
class RollStub {
    readonly formula: string;
    readonly total: number;
    readonly options: RollJSON['options'];
    readonly dice: Array<{ total: number }>;
    constructor(data: RollJSON, die = data.total) {
        this.formula = data.formula;
        this.total = data.total;
        this.options = data.options;
        this.dice = [{ total: die }];
    }
    static fromJSON(json: string): RollStub {
        const data = JSON.parse(json) as RollJSON;
        return new this(data);
    }
    toJSON(): RollJSON {
        return { class: 'Roll', formula: this.formula, total: this.total, options: this.options };
    }
    async getTooltip(): Promise<string> {
        return Promise.resolve('<div class="dice-tooltip"><ol class="dice-rolls"></ol></div>');
    }
}

vi.stubGlobal('Roll', RollStub);
const { default: RequestedTestRoll } = await import('./requested-test-roll.ts');

const TEST: RequestedTest = {
    target: 55,
    base: 45,
    parts: [
        { label: 'Aim', value: 20 },
        { label: 'Fatigue', value: -10 },
    ],
    autoFail: false,
    degreesMethod: 'gen2',
    charBonus: 4,
};

/** The plain roll a module makes, as this class takes it. */
function plainRoll(total: number, options: RollJSON['options'] = {}): Roll {
    // eslint-disable-next-line no-restricted-syntax -- test: the structural Roll stand-in above; a Foundry Roll cannot be built under happy-dom
    return new RollStub({ class: 'Roll', formula: '1d100', total, options }) as unknown as Roll;
}

beforeEach(() => vi.stubGlobal('game', { i18n: buildLangStub() }));
afterAll(() => vi.unstubAllGlobals());

describe('RequestedTestRoll', () => {
    it("keeps the module's roll and its options, and carries the test", () => {
        const roll = RequestedTestRoll.forTest(plainRoll(23, { flavor: 'Awareness' }), TEST);
        expect(roll).toBeInstanceOf(RequestedTestRoll);
        expect(roll.total).toBe(23);
        expect(roll.options).toMatchObject({ flavor: 'Awareness', [REQUESTED_TEST_OPTION]: TEST });
        expect(requestedTestOf(roll)).toEqual(TEST);
    });

    it('explains the target with every modifier named, then the result', async () => {
        const html = await RequestedTestRoll.forTest(plainRoll(23), TEST).getTooltip();
        const holder = document.createElement('div');
        holder.innerHTML = html;
        const rows = [...holder.querySelectorAll('.dice-tooltip > div')].map((row) => row.textContent);
        expect(rows).toHaveLength(2);
        expect(rows[0]).toBe('Target: 45 (base) +20 (Aim) -10 (Fatigue) = 55');
        expect(rows[1]).toContain('4 DoS');
        expect(rows[1]).toContain('23');
    });

    it('leaves the tooltip of a roll that carries no test alone', async () => {
        const roll = RequestedTestRoll.fromJSON(JSON.stringify({ class: 'RequestedTestRoll', formula: '1d100', total: 23, options: {} }));
        expect(await roll.getTooltip()).toBe('<div class="dice-tooltip"><ol class="dice-rolls"></ol></div>');
    });

    it("reads the die rather than the total, which a contest replaces with its score", () => {
        const roll = RequestedTestRoll.forTest(plainRoll(23), TEST);
        Object.assign(roll, { total: 404_077 });
        expect(roll.dieResult).toBe(23);
    });
});
