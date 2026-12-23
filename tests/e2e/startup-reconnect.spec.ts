import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: a connection that drops for a moment while the world loads. Foundry reloads
 * the page only after five seconds offline, and a reply lost in a shorter drop never
 * comes, so the startup waited for good and the Event Tracker and world-time widget
 * never appeared. The client now reloads itself when the connection returns.
 */

const DROP_NEXT_LOAD = 'e2eDropNextLoad';
const LOADS = 'e2eLoads';

test.describe.serial('A dropped connection during startup (Tier B)', () => {
    test.setTimeout(scaledMs(240_000));

    test('reloads the client, which then starts fully', async ({ page }) => {
        await page.addInitScript(
            ({ dropKey, loadsKey }) => {
                sessionStorage.setItem(loadsKey, String(Number(sessionStorage.getItem(loadsKey) ?? '0') + 1));
                if (sessionStorage.getItem(dropKey) === null) return;
                sessionStorage.removeItem(dropKey);
                interface Client {
                    Hooks?: { once: (hook: string, fn: () => void) => void };
                    game: { wh40k: { EventTracker: { loadGraph: () => Promise<void> } }; socket: { io: { engine: { close: () => void } } } };
                    ui: { notifications: { error: () => void } };
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as Client;
                const waitForHooks = setInterval(() => {
                    if (g.Hooks === undefined) return;
                    clearInterval(waitForHooks);
                    g.Hooks.once('setup', () => {
                        // The event graph's read is in flight when the connection drops: its reply never comes.
                        g.game.wh40k.EventTracker.loadGraph = async (): Promise<void> => {
                            // Core reports the drop as an error, which is the point of this test.
                            g.ui.notifications.error = (): void => undefined;
                            g.game.socket.io.engine.close();
                            return Promise.race<void>([]);
                        };
                    });
                }, 1);
            },
            { dropKey: DROP_NEXT_LOAD, loadsKey: LOADS },
        );
        await joinOrSkip(page);
        const before = await page.evaluate(
            ({ dropKey, loadsKey }) => {
                sessionStorage.setItem(dropKey, 'yes');
                return Number(sessionStorage.getItem(loadsKey));
            },
            { dropKey: DROP_NEXT_LOAD, loadsKey: LOADS },
        );
        await page.reload();
        // One load for the reload above, and one the client makes itself.
        await page.waitForFunction(
            ({ key, want }) => Number(sessionStorage.getItem(key)) >= want,
            { key: LOADS, want: before + 2 },
            { timeout: scaledMs(90_000) },
        );
        const widget = page.locator('#wh40k-world-time-widget');
        await expect(widget, 'startup finished after the client reloaded').toBeVisible({ timeout: scaledMs(90_000) });
        await snap(page, 'startup-after-dropped-connection', { selector: '#wh40k-world-time-widget' });
    });
});
