import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { cleanupProbes, messageIds, snapMessage } from './occult-sheet-flow';

/**
 * Tier B: a table drawn with a roll the system made reads that same roll (#809), and a
 * failed Fear test's Shock roll adds each line's own bonus (#808).
 *
 * Foundry re-rolls any roll handed to `RollTable#roll`, so the Psychic Phenomena card
 * once showed a row from a second roll while the first one decided Perils of the Warp.
 * World tables with one row per ten faces stand in for the books' tables: the system
 * looks in the world first, so this needs no content packs.
 */

interface DrawnTable {
    roll: { formula: string; total: number };
    results: Array<{ range: [number, number] }>;
}
interface TableWindow {
    RollTable: { createDocuments: (data: object[]) => Promise<Array<{ id: string }>>; deleteDocuments: (ids: string[]) => Promise<object[]> };
    game: {
        wh40k: {
            rollPsychicPhenomena: (actor: object | null, modifier: number) => Promise<DrawnTable | null>;
            rollFearEffects: (fear: number, degrees: number, line: string) => Promise<DrawnTable | null>;
        };
    };
}

interface Draw {
    total: number;
    range: [number, number] | null;
    formula: string;
    /** The messages the roll posted, in order: the table's own card, then the Perils card when there is one. */
    posted: Array<{ id: string; flavor: string; total: number | null }>;
}

const TABLES = ['Psychic Phenomena', 'Perils of the Warp', 'Fear Effects'];

async function createTables(page: Page): Promise<string[]> {
    return page.evaluate(async (names) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const w = globalThis as unknown as TableWindow;
        const rows = Array.from({ length: 20 }, (_, i) => ({
            type: 'text',
            name: `Row ${i * 10 + 1} to ${i * 10 + 10}`,
            weight: 1,
            range: [i * 10 + 1, i * 10 + 10],
        }));
        const made = await w.RollTable.createDocuments(names.map((name) => ({ name, formula: '1d100', results: rows })));
        return made.map((table) => table.id);
    }, TABLES);
}

async function draw(page: Page, kind: 'phenomena' | 'fear', value: number, line = 'dh2'): Promise<Draw> {
    return page.evaluate(
        async (args) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as TableWindow & {
                game: { messages: { contents: Array<{ id: string; flavor?: string; rolls: Array<{ total: number }> }> } };
            };
            const seen = new Set(w.game.messages.contents.map((m) => m.id));
            const drawn =
                args.kind === 'phenomena'
                    ? await w.game.wh40k.rollPsychicPhenomena(null, args.value)
                    : await w.game.wh40k.rollFearEffects(2, args.value, args.line);
            if (drawn === null) throw new Error('no table was found');
            return {
                total: drawn.roll.total,
                formula: drawn.roll.formula,
                range: drawn.results.at(0)?.range ?? null,
                posted: w.game.messages.contents
                    .filter((m) => !seen.has(m.id))
                    .map((m) => ({ id: m.id, flavor: m.flavor ?? '', total: m.rolls.at(0)?.total ?? null })),
            };
        },
        { kind, value, line },
    );
}

/** The row drawn, and the roll printed on the card, both come from the roll the system made. */
function expectOneRoll(drawn: Draw): void {
    expect(drawn.posted[0]?.total, 'the card prints the roll that was made').toBe(drawn.total);
    expect(drawn.range?.[0], `the row drawn for ${drawn.total}`).toBeLessThanOrEqual(drawn.total);
    expect(drawn.range?.[1], `the row drawn for ${drawn.total}`).toBeGreaterThanOrEqual(drawn.total);
}

test.describe.serial('Table draws (Tier B)', () => {
    test('the phenomenon shown and the Perils check read one roll (#809)', async ({ page }) => {
        await joinOrSkip(page);
        const before = await messageIds(page);
        const tables = await createTables(page);
        try {
            // Real dice: a second, hidden roll lands in the same ten-wide row by luck one time in ten, so eight draws leave no room for it.
            for (let i = 0; i < 8; i++) {
                // eslint-disable-next-line no-await-in-loop -- each draw reads the messages it posted
                const drawn = await draw(page, 'phenomena', 25);
                expectOneRoll(drawn);
                expect(drawn.posted, `a total of ${drawn.total}`).toHaveLength(drawn.total >= 75 ? 2 : 1);
            }
            const certain = await draw(page, 'phenomena', 80);
            expectOneRoll(certain);
            expect(certain.posted).toHaveLength(2);
            await snapMessage(page, 'psychic-phenomena-draw', certain.posted[0]?.id ?? '');
        } finally {
            await removeTables(page, tables);
            await cleanupProbes(page, before);
        }
    });

    test('a Shock roll adds ten per degree of failure, the first one free in Dark Heresy 2e (#808)', async ({ page }) => {
        await joinOrSkip(page);
        const before = await messageIds(page);
        const tables = await createTables(page);
        try {
            const bonus = { dh2: 20, dh1: 30, dw: 30, ow: 30, rt: 30 };
            let last: Draw | null = null;
            for (const [line, expected] of Object.entries(bonus)) {
                // eslint-disable-next-line no-await-in-loop -- each draw reads the messages it posted
                last = await draw(page, 'fear', 3, line);
                expect(last.formula.replace(/\s/g, ''), line).toBe(`1d100+${expected}`);
                expectOneRoll(last);
                expect(last.posted).toHaveLength(1);
            }
            await snapMessage(page, 'shock-table-draw', last?.posted[0]?.id ?? '');
        } finally {
            await removeTables(page, tables);
            await cleanupProbes(page, before);
        }
    });
});

async function removeTables(page: Page, ids: string[]): Promise<void> {
    await page.evaluate(async (list) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        await (globalThis as unknown as TableWindow).RollTable.deleteDocuments(list);
    }, ids);
}
