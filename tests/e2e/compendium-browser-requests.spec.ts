import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B — the Compendium Browser's pack reads and its result list (#748).
 *
 * It read every pack's index three times per render, with three different field
 * lists (so Foundry refetched each pack's index each time), and rendered on every
 * keystroke with a row per result. Now one open makes at most one index request
 * per pack, a search makes none (it filters the rows already read, once the typing
 * pauses), and the list renders a bounded number of rows with "Show all".
 */

const BROWSER_MODULE_URL = '/systems/wh40k-rpg/module/applications/compendium-browser.js';

interface RequestLog {
    perPack: Record<string, number>;
}

/** Count the index requests the client makes, per pack, until {@link stopCounting}. */
async function startCounting(page: Page): Promise<void> {
    await page.evaluate(() => {
        interface Request {
            pack?: string;
            index?: boolean;
        }
        interface Database {
            get: (cls: object, request: Request, user: object) => Promise<object[]>;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            CONFIG: { Item: { documentClass: { database: Database } } };
            wh40kRequests?: RequestLog;
            wh40kRestoreGet?: () => void;
        };
        const database = g.CONFIG.Item.documentClass.database;
        const original = database.get.bind(database);
        const log: RequestLog = { perPack: {} };
        g.wh40kRequests = log;
        database.get = async (cls, request, user) => {
            if (request.index === true && request.pack !== undefined) log.perPack[request.pack] = (log.perPack[request.pack] ?? 0) + 1;
            return original(cls, request, user);
        };
        g.wh40kRestoreGet = (): void => {
            database.get = original;
        };
    });
}

async function readRequests(page: Page): Promise<RequestLog> {
    return page.evaluate(() => (globalThis as typeof globalThis & { wh40kRequests?: RequestLog }).wh40kRequests ?? { perPack: {} });
}

async function stopCounting(page: Page): Promise<void> {
    await page.evaluate(() => {
        (globalThis as typeof globalThis & { wh40kRestoreGet?: () => void }).wh40kRestoreGet?.();
    });
}

async function openBrowser(page: Page): Promise<string | null> {
    return page.evaluate(async (url): Promise<string | null> => {
        interface BrowserInstance {
            id: string;
            element: HTMLElement | null;
            render: (o: { force: boolean }) => Promise<object>;
        }
        const mod = (await import(url)) as { RTCompendiumBrowser?: new (opts: object) => BrowserInstance };
        if (mod.RTCompendiumBrowser === undefined) return null;
        const browser = new mod.RTCompendiumBrowser({});
        await browser.render({ force: true });
        const ok = await globalThis.wh40kE2E.pollUntil(() => browser.element?.querySelector('[data-result-group]') != null);
        return ok ? browser.id : null;
    }, BROWSER_MODULE_URL);
}

async function closeBrowser(page: Page, id: string): Promise<void> {
    await page.evaluate(async (appId) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `foundry` global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { close: () => Promise<object> }> } } };
        await g.foundry.applications.instances.get(appId)?.close();
    }, id);
}

test.describe.serial('Compendium Browser pack reads and result list (Tier B, #748)', () => {
    test('one open reads each pack once, a search reads none, and the list is bounded', async ({ page }) => {
        await joinOrSkip(page);
        await startCounting(page);
        let id: string | null = null;
        try {
            id = await openBrowser(page);
            expect(id, 'the browser rendered').not.toBeNull();
            if (id === null) return;
            const browser = page.locator(`#${id}`);

            const opened = await readRequests(page);
            const repeated = Object.entries(opened.perPack).filter(([, count]) => count > 1);
            expect(repeated, 'no pack index is requested twice on one open').toEqual([]);

            // An empty search holds every row; the list renders the budget and says so.
            const capped = browser.locator('[data-wh40k-hook="cb-results-capped"]');
            await expect(capped).toBeVisible();
            await expect(browser.locator('[data-wh40k-hook="cb-item"]')).toHaveCount(200);
            await snap(page, 'compendium-browser-requests-capped', { selector: `#${id}`, keepWindow: id });

            // A search filters the rows already read: no pack request, after the typing pauses.
            const before = JSON.stringify((await readRequests(page)).perPack);
            await browser.locator('[data-wh40k-hook="cb-search"]').pressSequentially('Lasgun');
            await expect
                .poll(async () => browser.locator('[data-wh40k-hook="cb-item"]').evaluateAll((rows) => rows.every((row) => /lasgun/i.test(row.textContent))))
                .toBe(true);
            expect(JSON.stringify((await readRequests(page)).perPack), 'the search made no pack request').toBe(before);
            await snap(page, 'compendium-browser-requests-searched', { selector: `#${id}`, keepWindow: id });

            // "Show all" renders every row of a long list.
            await browser.locator('[data-action="clearFilters"]').click();
            await expect(capped).toBeVisible();
            await browser.locator('[data-action="showAllResults"]').click();
            await expect(capped).toHaveCount(0);
            expect(await browser.locator('[data-wh40k-hook="cb-item"]').count()).toBeGreaterThan(200);
        } finally {
            await stopCounting(page);
            if (id !== null) await closeBrowser(page, id);
        }
    });
});
