import type { Page } from '@playwright/test';
import { createActor, deleteDocuments, openActorSheet, snapWindow } from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B — an update to an actor redraws the sheet's header, tab strip and open tab, and a
 * hidden tab is redrawn with current data when it is opened (#747). Each sheet's drawn
 * parts are recorded by wrapping its part preparation. Keys MUST match
 * OPEN_TAB_RENDER_FLOWS in scripts/e2e-coverage.mjs.
 */

const OPEN_TAB_RENDER_FLOWS = ['update-draws-open-tab-only', 'opened-tab-shows-the-edit', 'unchanged-tab-not-redrawn'] as const;

/** Record every part the sheet draws from now on, in `globalThis.drawnParts`. */
async function recordParts(page: Page, sheetId: string): Promise<void> {
    await page.evaluate((id) => {
        interface SheetLike {
            _preparePartContext: (partId: string, context: object, options: object) => Promise<object>;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, SheetLike> } }; drawnParts: string[] };
        const sheet = g.foundry.applications.instances.get(id);
        if (sheet === undefined) throw new Error('the sheet is not open');
        g.drawnParts = [];
        const prepare = sheet._preparePartContext.bind(sheet);
        sheet._preparePartContext = async (partId, context, options) => {
            g.drawnParts.push(partId);
            return prepare(partId, context, options);
        };
    }, sheetId);
}

/** The parts drawn since the last call. */
async function drawnParts(page: Page): Promise<string[]> {
    return page.evaluate(() => (globalThis as typeof globalThis & { drawnParts: string[] }).drawnParts.splice(0));
}

test('an update redraws the open tab, and another tab shows the edit when opened (#747)', async ({ page }) => {
    await joinOrSkip(page);
    const pc = await createActor(page, {
        data: { name: 'Open Tab Probe', type: 'dh2-character', system: { gameSystem: 'dh2', wounds: { max: 12, value: 12 } } },
        items: [{ name: 'Probe Blade', type: 'weapon', system: { class: 'melee' } }],
    });
    try {
        const sheetId = await openActorSheet(page, pc.id, 'overview');
        const sheet = page.locator(`[id="${sheetId}"]`);
        await expect(sheet.locator('.tab[data-tab="overview"].active, [data-application-part="overview"].active').first()).toBeVisible({
            timeout: scaledMs(30_000),
        });
        await recordParts(page, sheetId);

        await page.evaluate(async (id) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as {
                game: { actors: { get: (id: string) => { items: { contents: Array<{ update: (data: object) => Promise<object> }> } } | undefined } };
            };
            await g.game.actors.get(id)?.items.contents[0]?.update({ name: 'Renamed Blade' });
        }, pc.id);
        const drawn: string[] = [];
        await expect
            .poll(
                async () => {
                    drawn.push(...(await drawnParts(page)));
                    return drawn.includes('overview');
                },
                { message: 'the update redraws the open tab', timeout: scaledMs(30_000) },
            )
            .toBe(true);
        expect([...new Set(drawn)].sort(), 'no hidden tab is drawn').toEqual(['header', 'overview', 'tabs']);
        recordCoverage('open-tab-render.flow', OPEN_TAB_RENDER_FLOWS[0]);

        await sheet.locator('[data-application-part="tabs"] [data-tab="equipment"]').first().click();
        await expect(sheet.locator('[data-application-part="equipment"]'), 'the opened tab shows the edit').toContainText('Renamed Blade', {
            timeout: scaledMs(30_000),
        });
        recordCoverage('open-tab-render.flow', OPEN_TAB_RENDER_FLOWS[1]);
        await snapWindow(page, 'open-tab-render-equipment', sheetId);

        // The tab just drawn is current: leaving and returning to it costs one redraw of the tab in between.
        await drawnParts(page);
        await sheet.locator('[data-application-part="tabs"] [data-tab="equipment"]').first().click();
        expect(await drawnParts(page), 'the open tab is not redrawn when clicked again').toEqual([]);
        recordCoverage('open-tab-render.flow', OPEN_TAB_RENDER_FLOWS[2]);
    } finally {
        await deleteDocuments(page, { actors: [pc.id] });
    }
});
