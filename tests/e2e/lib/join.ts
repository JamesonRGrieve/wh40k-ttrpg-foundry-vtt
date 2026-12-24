import type { Frame, Page } from '@playwright/test';
import { clearTransientOverlays } from './screenshot';
import { test } from './test';
import { scaledMs } from './timing';

/**
 * Base TCP port for the e2e Foundry servers. Worker N talks to its own
 * isolated world on `E2E_PORT_BASE + N` (see {@link e2ePortForWorker}).
 */
const E2E_PORT_BASE = Number(process.env.FOUNDRY_TEST_PORT ?? 30001);

/**
 * The parallel slot for the current worker. Playwright's `TEST_PARALLEL_INDEX`
 * is the stable 0..(workers-1) slot (reused when a worker restarts), unlike
 * `TEST_WORKER_INDEX` which grows monotonically. Defaults to 0 for single-worker
 * runs.
 */
function currentParallelSlot(): number {
    const raw = process.env.TEST_PARALLEL_INDEX;
    const n = raw === undefined ? 0 : Number.parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * The Foundry server port for the current worker — one isolated world+server
 * per parallel slot, so concurrent workers never share a world (no websocket
 * cross-broadcast races).
 */
function e2ePortForWorker(): number {
    return E2E_PORT_BASE + currentParallelSlot();
}

/**
 * Join this worker's own isolated test world as its single auto-created
 * `Gamemaster`. Returns true on success, false if the join page never learns
 * the GM user (test should skip).
 *
 * This is the single canonical entry point for any Tier B spec that needs to
 * be in /game. Adding a new spec? Use this — do not re-implement the flow.
 * Uses an absolute per-worker base URL rather than the config `baseURL`, since
 * each worker targets a different port.
 */
/** The world's auto-created GM user, joined by name. */
const GM_USER_NAME = 'Gamemaster';

/** Per-attempt wait for the join page to know the GM user. */
const JOIN_ATTEMPT_TIMEOUT_MS = scaledMs(20_000);

// The ready wait needs its own retry, for a DIFFERENT reason than the loop
// above. Phase one buys time for the user list; `game.ready` is a separate
// phase, and on the first client to join a fresh server process it does not
// merely run slow — it never arrives. Raising the cap from 60s to 180s was
// measured: the wait consumed the whole 180s and still failed, so this is a
// wedged client boot, not a slow one. A page reload clears it (which is why
// the SECOND spec in a run always joins fine — a later spec arrives on a new
// page), so retry with reloads and keep the total budget where it was.
//
// Left unfixed this is a trap, not just a flake: in a full run `_aa_inventory`
// sorts first and absorbs the wedge, so the suite looks green, while ANY
// targeted subset fails on whichever spec happens to sort first — presenting
// as a product regression in an arbitrary spec. It cost a long bisect proving
// an unrelated refactor innocent, because the failure MOVES when you change
// which specs you run.
const READY_ATTEMPTS = 3;
const READY_TIMEOUT_MS = scaledMs(60_000);

/** Wait for the system's async ready handler to finish after `game.ready` (see joinAsGM). */
const SYSTEM_READY_TIMEOUT_MS = scaledMs(60_000);

/** How long a booted page must go without a navigation before a spec gets it, and how often to re-check (#741). */
const BOOT_SETTLE_MS = scaledMs(1_500);
const BOOT_SETTLE_CHECKS = 3;

/** Wait for the post-join navigation into /game. */
const GAME_NAVIGATION_TIMEOUT_MS = scaledMs(30_000);

/**
 * One attempt to reach /join and confirm the world's user list is loaded.
 * `backoff` inserts a short wait first (used on retries) to let a slow world boot
 * catch up. Returns true once the username field is present and the join page's
 * `game.users` contains the user joining.
 *
 * V14 (build 368) replaced the user `<select name="userid">` with a typed
 * `<input name="username">`, resolved client-side via `game.users` by name. The
 * old wait for a populated `<option>` never matched, so every spec burned its
 * whole join budget and then skipped.
 */
async function joinFormReady(page: Page, origin: string, userName: string, backoff: boolean): Promise<boolean> {
    if (backoff) await page.waitForTimeout(2_000);
    await page.goto(`${origin}/join`);
    await page.waitForLoadState('networkidle');
    try {
        await page.locator('input[name="username"]').waitFor({ state: 'attached', timeout: JOIN_ATTEMPT_TIMEOUT_MS });
        await page.waitForFunction(
            (name) =>
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime global `game` is injected by the licensed app; no shipped types
                (globalThis as unknown as { game?: { users?: { some?: (fn: (u: { name: string }) => boolean) => boolean } } }).game?.users?.some?.(
                    (u) => u.name === name,
                ) === true,
            userName,
            { timeout: JOIN_ATTEMPT_TIMEOUT_MS },
        );
        return true;
    } catch {
        return false;
    }
}

/**
 * Wait for a joined client to finish booting: core's `game.ready`, then the
 * system's own async ready handler (see the comments inside). False when the
 * client never becomes ready.
 */
async function waitForBootedGame(page: Page): Promise<boolean> {
    let ready = false;
    for (let attempt = 0; attempt < READY_ATTEMPTS; attempt++) {
        try {
            // eslint-disable-next-line no-await-in-loop -- sequential retry: the reload below must not race a still-pending ready wait
            await page.waitForFunction(
                () =>
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime global `game` is injected by the licensed app; no shipped types
                    (globalThis as unknown as { game?: { ready?: boolean } }).game?.ready === true,
                undefined,
                { timeout: READY_TIMEOUT_MS },
            );
            ready = true;
            break;
        } catch {
            // Reload straight back into /game — the session cookie re-joins as the
            // same user, so this is a fresh client boot rather than a fresh join.
            if (attempt < READY_ATTEMPTS - 1) {
                // eslint-disable-next-line no-await-in-loop -- sequential retry: see above
                await page.reload({ waitUntil: 'domcontentloaded' });
            }
        }
    }
    if (!ready) return false;
    // `game.ready` flips when core's ready hook fires, but the system's own ready
    // handler is async and keeps going (world migration, hydration, indexes) before it
    // registers its later hooks — the Event Tracker's completion triggers among them.
    // A spec that acted straight away ran before those hooks existed (its first item
    // acquisition resolved nothing; the second, 20 s later, did). The handler sets
    // `game.wh40k.tooltips` right after those registrations, so wait for it.
    try {
        await page.waitForFunction(
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime global `game` is injected by the licensed app; no shipped types
            () => (globalThis as unknown as { game?: { wh40k?: { tooltips?: object } } }).game?.wh40k?.tooltips !== undefined,
            undefined,
            { timeout: SYSTEM_READY_TIMEOUT_MS },
        );
    } catch {
        /* an older build without the marker: carry on as before */
    }
    return true;
}

export async function joinAsGM(page: Page): Promise<boolean> {
    return joinAsUser(page, GM_USER_NAME);
}

/**
 * Join this worker's test world as the named user (no password), the same way
 * {@link joinAsGM} joins as the GM. A player user must exist first: the GM creates
 * it, then a second client (`openClient()`) joins as it.
 */
export async function joinAsUser(page: Page, userName: string): Promise<boolean> {
    const origin = `http://127.0.0.1:${e2ePortForWorker()}`;
    // The first spec to reach /join can beat the world's boot: the user list
    // (`game.users` holding the Gamemaster) isn't loaded until the world finishes loading.
    // A single wait then races that startup and fails intermittently — which, for
    // the coverage-tracker spec (_aa_inventory), corrupts the whole run's coverage,
    // and elsewhere skips otherwise-green specs. Retry with reloads so a slow boot
    // is tolerated rather than fatal. The world boot loads a per-world copy of every
    // compendium pack (LevelDB single-process lock), so the FIRST spec's cold boot
    // under simultaneous multi-worker startup can take well over a minute; budget
    // ~180s total (≈ the webServer readiness timeout). Warm joins early-exit on the
    // first attempt, so only a genuine cold boot / failure pays the full budget.
    const JOIN_ATTEMPTS = 8;
    let populated = false;
    for (let attempt = 0; attempt < JOIN_ATTEMPTS; attempt++) {
        // eslint-disable-next-line no-await-in-loop -- sequential retry: each attempt must fully resolve (and fail) before the next reload; parallelizing defeats the world-boot backoff
        populated = await joinFormReady(page, origin, userName, attempt > 0);
        if (populated) break;
    }
    if (!populated) return false;
    await page.fill('input[name="username"]', userName);
    await page.click('button[name="join"]');
    // Only the move to /game is waited for here: the full `load` event can lag well past
    // it on a loaded machine (#741: /game reached and network idle, `load` still pending
    // at 30 s), and readiness is the `game.ready` wait below, which retries with reloads.
    await page.waitForURL(/\/game/, { timeout: GAME_NAVIGATION_TIMEOUT_MS, waitUntil: 'commit' });
    // Two specs (#741: evasion-counter-attack, talent-test-hooks) failed their first
    // evaluate with "Execution context was destroyed": the page navigated after the
    // join handed it over. What navigated is not pinned down. Core's own same-URL
    // history.pushState at setup (its Back-button trap) also fires framenavigated, so
    // every join sees at least one event here; the extra boot wait it costs returns
    // at once. So the join waits for the booted page to stay put, and waits for boot
    // again if it moves.
    let navigations = 0;
    const onNavigated = (frame: Frame): void => {
        if (frame === page.mainFrame()) navigations += 1;
    };
    page.on('framenavigated', onNavigated);
    try {
        if (!(await waitForBootedGame(page))) return false;
        for (let check = 0; check < BOOT_SETTLE_CHECKS; check++) {
            const seen = navigations;
            // eslint-disable-next-line no-await-in-loop -- each quiet window must elapse before the next is judged
            await page.waitForTimeout(BOOT_SETTLE_MS);
            if (navigations === seen) break;
            // eslint-disable-next-line no-await-in-loop -- the reloaded page must boot before it is judged again
            if (!(await waitForBootedGame(page))) return false;
        }
    } finally {
        page.off('framenavigated', onNavigated);
    }
    // Core saves explored fog two seconds behind the canvas. A spec that deletes its
    // scene can beat that save to the server, which then logs "Cannot read properties
    // of undefined (reading '_id')" for the fog record that went with the scene. No
    // spec reads saved fog, so the test client's fog manager never saves it.
    await page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `CONFIG` is injected by the licensed app; no shipped types
        const canvasConfig = (globalThis as unknown as { CONFIG: { Canvas: { fogManager: new () => { save: () => Promise<void> } } } }).CONFIG.Canvas;
        canvasConfig.fogManager = class UnsavedFogManager extends canvasConfig.fogManager {
            override save(): Promise<void> {
                return Promise.resolve();
            }
        };
    });
    // Disable the "build your unfinished character" sheet-open prompt so its
    // modal dialog never overlays sheets that other specs render/screenshot.
    // (Specs that exercise the prompt itself re-enable it explicitly.)
    await page.evaluate(async () => {
        try {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game.settings` is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game?: { settings?: { set?: (s: string, k: string, v: boolean) => Promise<unknown> } } };
            await g.game?.settings?.set?.('wh40k-rpg', 'prompt-incomplete-origin-path', false);
        } catch {
            /* setting not registered (older build) — non-fatal */
        }
        // Core floats "+(Blinded)" over a token for two seconds whenever a status
        // toggles; canvas captures caught it mid-flight as garbled overlapping text.
        try {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game.settings` is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game?: { settings?: { set?: (s: string, k: string, v: boolean) => Promise<unknown> } } };
            await g.game?.settings?.set?.('core', 'scrollingStatusText', false);
        } catch {
            /* non-fatal */
        }
    });
    // Core starts the welcome tour a moment after ready; its overlay would swallow
    // the spec's first click. The cheap overlay clear ends it and neuters its start.
    await clearTransientOverlays(page);
    return true;
}

/**
 * Join the seed world as the Gamemaster, or skip the current test when the join
 * did not succeed (the transient join race documented on {@link joinAsGM}). This
 * collapses the `const joined = await joinAsGM(page); test.skip(!joined, …)`
 * pair that opened nearly every Tier B test into one call.
 */
export async function joinOrSkip(page: Page, reason = 'GM join failed'): Promise<void> {
    const joined = await joinAsGM(page);
    test.skip(!joined, reason);
}

/**
 * The 7 game systems this codebase homologates. Tier B specs that exercise
 * actor/item behavior iterate this list to cover all of them in one pass.
 */
export const GAME_SYSTEM_IDS = ['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt', 'im'] as const;
export type GameSystemId = (typeof GAME_SYSTEM_IDS)[number];
