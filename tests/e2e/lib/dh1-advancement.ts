import type { Page } from '@playwright/test';
import { clearTransientOverlays } from './screenshot';
import { createProbeActor, openProbeSheet } from './sheet-probe';
import { scaledMs } from './timing';

/**
 * DH1 characters for the Advancement specs: create one with its origins, open its
 * Advancement dialog from the sheet, and read the advances a tab lists.
 */

/** Each click gets its own limit, so a covered or missing control fails at its step. */
export const STEP = { timeout: scaledMs(30_000) };

/**
 * A DH1 character with `total` XP earned and the given origins; returns its id. Its rank
 * follows the XP (Guardsman: Guard at 500, the rank-6 paths at 6,000). `system` adds to
 * its data (Corruption, for one).
 */
export async function dh1Character(page: Page, name: string, total: number, origins: string[], system: object = {}): Promise<string> {
    const id = await createProbeActor(page, { name, type: 'dh1-character', system: { ...system, experience: { total } } });
    if (id === null) throw new Error(`no actor ${name}`);
    await page.evaluate(
        async ({ actorId, uuids }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                fromUuid: (u: string) => Promise<{ toObject: () => object } | null>;
                game: { actors: { get: (i: string) => { createEmbeddedDocuments: (t: 'Item', d: object[]) => Promise<object[]> } | undefined } };
            };
            // Each copy names its compendium source, as a drag from the compendium or the
            // builder's commit does: that is what resolves the copy to its owner's line.
            const sources = await Promise.all(uuids.map(async (uuid) => ({ uuid, doc: await g.fromUuid(uuid) })));
            await g.game.actors.get(actorId)?.createEmbeddedDocuments(
                'Item',
                sources.flatMap(({ uuid, doc }) => (doc === null ? [] : [{ ...doc.toObject(), _stats: { compendiumSource: uuid } }])),
            );
        },
        { actorId: id, uuids: origins },
    );
    return id;
}

/** Open the actor's Advancement from its sheet; returns the dialog's element id. */
export async function openAdvancement(page: Page, actorId: string): Promise<string> {
    const sheet = await openProbeSheet(page, actorId);
    if (sheet === null) throw new Error('the sheet did not open');
    // Core can start its welcome tour after the join's clear; its overlay would take the click.
    await clearTransientOverlays(page);
    await page.locator(`#${sheet.appId} [data-action="openAdvancement"]`).first().click(STEP);
    return page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            foundry: { applications: { instances: Map<string, { id: string; actor?: { id: string }; constructor: { name: string } }> } };
        };
        const own = (): { id: string } | undefined =>
            [...g.foundry.applications.instances.values()].find((app) => app.constructor.name === 'AdvancementDialog' && app.actor?.id === id);
        await globalThis.wh40kE2E.waitFor(() => document.getElementById(own()?.id ?? '') !== null, 'advancement dialog', 10_000);
        await globalThis.wh40kE2E.settle(400);
        return own()?.id ?? '';
    }, actorId);
}

/** The listed advances' names on a tab of the dialog, as shown (the span beside each compendium link). */
export async function listed(page: Page, appId: string, tab: 'skills' | 'talents'): Promise<string[]> {
    await page.locator(`#${appId} [data-action="switchTab"][data-tab="${tab}"]`).click(STEP);
    await page.waitForTimeout(scaledMs(400));
    return page
        .locator(`#${appId} [data-action="openCompendiumItem"]`)
        .evaluateAll((els) => els.map((el) => (el.previousElementSibling?.textContent ?? '').replace(/\s+/gu, ' ').trim()));
}

/** Close every open application window. */
export async function closeAllWindows(page: Page): Promise<void> {
    await page.evaluate(async () => {
        for (const app of globalThis.foundry.applications.instances.values()) await app.close();
    });
}
