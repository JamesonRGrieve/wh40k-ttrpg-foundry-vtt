import type { Page } from '@playwright/test';
import { createActor, deleteDocuments, openActorSheet, snapWindow } from './combat-resolution-flow';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B — the origin reconcile pass on a GM load (#750). It re-applies every
 * actor's origin paths on every GM load. Now the world-time widget no longer waits
 * for it, and an origin that changed nothing writes nothing: the first load after an
 * origin is added records its delta, every later load makes no update to the actor.
 * The widget's own render is asynchronous and an unchanged pass settles in
 * milliseconds, so which one lands first is a race; the spec checks that the widget
 * comes up on the load, not the order.
 */

const WIDGET_ID = 'wh40k-world-time-widget';

interface LoadLog {
    updates: Record<string, number>;
    reconciled: boolean;
}

/** Install, before Foundry boots, a recorder of actor updates and the reconcile hook. */
async function installRecorder(page: Page): Promise<void> {
    await page.addInitScript(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `Hooks` global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { Hooks?: { on: (hook: string, fn: (doc: { id: string }) => void) => void }; wh40kLoadLog?: LoadLog };
        const log: LoadLog = { updates: {}, reconciled: false };
        g.wh40kLoadLog = log;
        const waitForHooks = setInterval(() => {
            if (g.Hooks === undefined) return;
            clearInterval(waitForHooks);
            g.Hooks.on('updateActor', (actor) => {
                log.updates[actor.id] = (log.updates[actor.id] ?? 0) + 1;
            });
            g.Hooks.on('wh40k-rpg.originsReconciled', () => {
                log.reconciled = true;
            });
        }, 1);
    });
}

/** Reload the client and wait for the reconcile pass to settle; returns the load's log. */
async function reloadAndSettle(page: Page): Promise<LoadLog> {
    await page.reload();
    await page.waitForFunction(() => (globalThis as typeof globalThis & { wh40kLoadLog?: LoadLog }).wh40kLoadLog?.reconciled === true, undefined, {
        timeout: scaledMs(90_000),
    });
    return page.evaluate(
        () => (globalThis as typeof globalThis & { wh40kLoadLog?: LoadLog }).wh40kLoadLog ?? { updates: {}, reconciled: false },
    );
}

async function woundsMax(page: Page, actorId: string): Promise<number> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { actors: { get: (i: string) => { system: { wounds: { max: number } } } | undefined } } };
        return g.game.actors.get(id)?.system.wounds.max ?? -1;
    }, actorId);
}

test.describe.serial('Origin reconcile on a GM load (Tier B, #750)', () => {
    test.setTimeout(scaledMs(300_000));

    test('an unchanged origin makes no update on a later load, and the world-time widget comes up', async ({ page }) => {
        await installRecorder(page);
        await joinOrSkip(page);
        const settler = await createActor(page, {
            data: { name: 'Reconcile Settler', type: 'dh2-character', system: { gameSystem: 'dh2', wounds: { max: 10, value: 10 } } },
            items: [{ name: 'E2E Hardy World', type: 'originPath', system: { modifiers: { resources: { wounds: 2 } } } }],
        });
        try {
            // The first load (or the item's creation) records the origin's delta: +2 Wounds.
            await reloadAndSettle(page);
            expect(await woundsMax(page, settler.id), 'the origin grants its +2 Wounds').toBe(12);

            // A later load finds nothing changed and writes nothing.
            const second = await reloadAndSettle(page);
            expect(second.updates[settler.id] ?? 0, 'an unchanged origin makes no update').toBe(0);
            expect(await woundsMax(page, settler.id), 'the Wounds stay granted once').toBe(12);
            await expect(page.locator(`#${WIDGET_ID}`), 'the world-time widget is up on the load').toBeVisible({ timeout: scaledMs(30_000) });

            const sheetId = await openActorSheet(page, settler.id, 'overview');
            expect(await snapWindow(page, 'origin-reconcile-ready-unchanged-sheet', sheetId)).not.toBeNull();
        } finally {
            await deleteDocuments(page, { actors: [settler.id] });
        }
    });
});
