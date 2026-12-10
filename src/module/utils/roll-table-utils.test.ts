import { afterEach, describe, expect, it, vi } from 'vitest';
import { RollTableUtils } from './roll-table-utils.ts';

/**
 * The out-of-range clamp and the ladder escalation of `RollTableUtils.rollTable`
 * (#187). Foundry hands `table.results` over as an EmbeddedCollection, not an
 * Array; the old `Array.isArray` guard made both dead in play, so a Crippled
 * ship's critical valued past the ship Critical Hit table (or any modified roll past a table's
 * last row) drew nothing.
 */

interface Row {
    readonly name: string;
    readonly range: [number, number];
}

/** A Collection stand-in: iterable and sized, but not an Array. */
class RowCollection implements Iterable<Row> {
    readonly #rows: Row[];
    constructor(rows: Row[]) {
        this.#rows = rows;
    }
    get size(): number {
        return this.#rows.length;
    }
    [Symbol.iterator](): Iterator<Row> {
        return this.#rows[Symbol.iterator]();
    }
}

const ROWS: Row[] = [
    { name: 'Holed', range: [1, 1] },
    { name: 'Hull Breach', range: [9, 10] },
    { name: 'Catastrophic Damage', range: [11, 11] },
];

function stubTable(drawn: Row[], total: number): void {
    const table = {
        results: new RowCollection(ROWS),
        roll: async () => Promise.resolve({ roll: { total }, results: [...drawn] }),
        toMessage: async () => Promise.resolve(),
    };
    vi.stubGlobal('game', { tables: { getName: () => table }, i18n: { format: (key: string) => key } });
    vi.stubGlobal('ui', { notifications: { warn: vi.fn() } });
}

afterEach(() => {
    vi.unstubAllGlobals();
});

/** The names of the rows a draw resolved to. */
async function drawnNames(escalateRows = 0): Promise<string[]> {
    const drawn = await RollTableUtils.rollTable('Ship Critical Hits', { displayChat: false, escalateRows });
    return (drawn?.results ?? []).map((result) => result.name);
}

describe('RollTableUtils.rollTable over a results Collection', () => {
    it('clamps a roll past the last row onto it', async () => {
        stubTable([], 14);
        expect(await drawnNames()).toEqual(['Catastrophic Damage']);
    });

    it('clamps a roll below the first row onto it', async () => {
        stubTable([], -2);
        expect(await drawnNames()).toEqual(['Holed']);
    });

    it('escalates a drawn row down the ladder', async () => {
        stubTable(ROWS.slice(0, 1), 1);
        expect(await drawnNames(1)).toEqual(['Hull Breach']);
    });
});

/**
 * A roll the caller made is drawn by its own total (#809). Foundry's
 * RollTable#roll re-rolls any roll it is handed, so the Psychic Phenomena card
 * showed a different roll from the one that decided Perils of the Warp.
 */
describe('RollTableUtils.rollTable with a caller-made roll', () => {
    interface StubRoll {
        total: number;
        evaluate: () => Promise<StubRoll>;
    }
    const rerolled = vi.fn();
    const formulas: string[] = [];

    function stubDrawByTotal(total: number): void {
        const table = {
            results: new RowCollection(ROWS),
            roll: rerolled,
            getResultsForRoll: (value: number) => ROWS.filter((row) => value >= row.range[0] && value <= row.range[1]),
            toMessage: async () => Promise.resolve(),
        };
        class FixedRoll implements StubRoll {
            total = total;
            constructor(formula: string) {
                formulas.push(formula);
            }
            async evaluate(): Promise<StubRoll> {
                return Promise.resolve(this);
            }
        }
        vi.stubGlobal('game', { tables: { getName: () => table }, i18n: { format: (key: string) => key } });
        vi.stubGlobal('ui', { notifications: { warn: vi.fn() } });
        vi.stubGlobal('Roll', FixedRoll);
        vi.stubGlobal('ChatMessage', { getSpeaker: () => ({}) });
    }

    afterEach(() => {
        rerolled.mockReset();
        formulas.length = 0;
    });

    it('draws the row the given total lands on, without re-rolling', async () => {
        stubDrawByTotal(10);
        const roll = { total: 10, evaluate: async () => Promise.resolve(roll) };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Roll class is a global with no constructor in the test runtime; the stub carries the surface rollTable reads
        const drawn = await RollTableUtils.rollTable('Ship Critical Hits', { displayChat: false, roll: roll as unknown as Roll });
        expect(rerolled).not.toHaveBeenCalled();
        expect(drawn?.roll.total).toBe(10);
        expect((drawn?.results ?? []).map((result) => result.name)).toEqual(['Hull Breach']);
    });

    it('Fear Effects: DH2 adds nothing for the first degree of failure, and the Fear rating adds nothing (#808)', async () => {
        stubDrawByTotal(1);
        await RollTableUtils.rollFearEffects(3, 1, 'dh2');
        await RollTableUtils.rollFearEffects(3, 2, 'dh2');
        expect(formulas).toEqual(['1d100 + 0', '1d100 + 10']);
    });

    it('Fear Effects: DH1 adds +10 for every degree of failure (#808)', async () => {
        stubDrawByTotal(1);
        await RollTableUtils.rollFearEffects(1, 1, 'dh1');
        await RollTableUtils.rollFearEffects(1, 3, 'dh1');
        expect(formulas).toEqual(['1d100 + 10', '1d100 + 30']);
    });
});
