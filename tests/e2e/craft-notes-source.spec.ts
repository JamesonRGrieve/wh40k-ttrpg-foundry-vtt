import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { cleanupProbes, openProbeSheet, snapElement } from './occult-sheet-flow';

/**
 * Tier B: the craft sheet's Notes tab shows and edits its Source through the shared
 * Source control (#229), the same book and page inputs the item sheets use, read
 * from the structured `system.source`. An NPC's NPC tab uses the same control, and shows
 * the description a compendium NPC is stored with.
 */

const BOOK = 'Ordo Clerk Ledger';
const PAGE = '247';
const SOURCE_PANEL = 'section.tab[data-tab="notes"]';

test.describe.serial('craft Notes tab Source control (Tier B, #229)', () => {
    test.afterEach(async ({ page }) => {
        await cleanupProbes(page);
    });

    test('a DH2 vehicle shows its book and page through the shared control', async ({ page }) => {
        await joinOrSkip(page);
        const { sheetId } = await openProbeSheet(
            page,
            { name: 'Chimera', type: 'dh2-vehicle', system: { gameSystem: 'dh2', source: { book: BOOK, page: PAGE } } },
            'notes',
        );
        const notes = page.locator(`#${sheetId} ${SOURCE_PANEL}`);
        await expect(notes.locator('input[name="system.source.book"]')).toHaveValue(BOOK);
        await expect(notes.locator('input[name="system.source.page"]')).toHaveValue(PAGE);
        await expect(notes.locator('input[name="system.source.book"]')).toHaveAttribute('aria-label', /.+/);
        await snapElement(page, 'craft-notes-source', `#${sheetId} ${SOURCE_PANEL}`, sheetId);
        recordCoverage('sheet.tab', 'craft.notes.source');
    });

    test('a DH2 NPC shows its book, page and description', async ({ page }) => {
        await joinOrSkip(page);
        const text = 'A clerk who sells the ledgers they keep.';
        // Stored per game line, as a compendium NPC is.
        const system = { source: { dh2: { provenance: 'raw', book: BOOK, page: PAGE } }, description: { dh2: { value: `<p>${text}</p>` } } };
        const { sheetId } = await openProbeSheet(page, { name: 'Clerk', type: 'dh2-npc', system }, 'npc');
        const tab = page.locator(`#${sheetId} section.tab[data-tab="npc"]`);
        await expect(tab.locator('input[name="system.source.book"]')).toHaveValue(BOOK);
        await expect(tab.locator('input[name="system.source.page"]')).toHaveValue(PAGE);
        await expect(tab.locator('[data-wh40k-hook="npc-description"]')).toContainText(text);
        await expect(tab).not.toContainText('[object Object]');
        await tab.locator('[data-wh40k-hook="npc-description"]').scrollIntoViewIfNeeded();
        await snapElement(page, 'npc-source-and-description', `#${sheetId}`, sheetId);
        recordCoverage('sheet.tab', 'npc.npc.source');
    });
});
