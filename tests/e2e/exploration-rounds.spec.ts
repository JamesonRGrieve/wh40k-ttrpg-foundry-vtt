import type { Page } from '@playwright/test';
import { prepareStage, snapWindow, viewScene } from './combat-resolution-flow';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { canvasClip } from './lib/canvas-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinAsUser, joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: exploration rounds on a live canvas.
 *
 * A DH2 character owned by a player account stands on a 1 m grid. The GM opens the
 * Exploration Rounds window from its one WH40K toolbar button and starts rounds there; the
 * token HUD then shows the
 * metres the character has left this round. Moving as the player (this client's user
 * reads as a player for the moves; the server still takes the GM's writes):
 * - a move within the Full Move goes through and is recorded on the token;
 * - a move past what is left goes as far as it can, and the rest is queued on the token;
 * - the next round walks the queued part on by itself, and the HUD's button drops it;
 * - the window's Next round refills the allowance and the same move then goes through;
 * - the GM's own moves and a displacement are not metered;
 * - a started combat on the scene suspends the meter, and its HUD readout;
 * - switching rounds off frees movement again.
 * The window stays open on Escape and comes back from the toolbar once closed. Its speed
 * limit changes how far the player may move, counting what was moved this round. With its
 * timer set, the next round starts by itself. Last, a player on a client of their own makes
 * one long move, and only the GM's Next round takes the token to its end, once the game is
 * no longer paused. A character with a second token on the scene is listed once, by the
 * token that has moved most.
 *
 * Each flow records under `exploration.flow`. Keys MUST match EXPLORATION_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const EXPLORATION_FLOWS = [
    'toolbar-opens-window',
    'window-starts-rounds',
    'hud-shows-remaining',
    'move-within-allowance',
    'spend-recorded',
    'move-past-queued',
    'queue-walks-on',
    'queue-dropped',
    'queue-player-client',
    'queue-waits-while-paused',
    'tick-refills',
    'gm-move-exempt',
    'teleport-exempt',
    'combat-suspends',
    'switch-off-frees',
    'window-lists-characters',
    'window-lists-once',
    'window-stays-on-escape',
    'window-next-round',
    'window-speed-limit',
    'movement-style',
    'window-timer',
] as const;
type FlowName = (typeof EXPLORATION_FLOWS)[number];

/** The GM's exploration round window. */
const WINDOW = 'wh40k-exploration-window';

/** The player account that owns the walker. */
const PLAYER = 'Exploration Player';

const GRID = 100;
const START = { x: 200, y: 500 };

const TOKENS = [
    {
        key: 'walker',
        name: 'Walker',
        type: 'dh2-character',
        x: START.x,
        y: START.y,
        system: { characteristics: { agility: { base: 30 } } },
    },
];

/** Make the walker player-owned and the grid 1 m a square; returns the player account's id and the Full Move. */
async function prepare(page: Page, sceneId: string, tokenId: string): Promise<{ userId: string; fullMove: number }> {
    return page.evaluate(
        async ({ scene, token, player }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { scenes: { get: (i: string) => { update: (d: object) => Promise<object> } | undefined } };
                canvas: {
                    tokens: {
                        get: (i: string) => { actor: { update: (d: object) => Promise<object>; system: { movement: { full: number } } } | null } | undefined;
                    };
                };
                User: { create: (d: object) => Promise<{ id: string }> };
            };
            await g.game.scenes.get(scene)?.update({ grid: { distance: 1, units: 'm' } });
            const user = await g.User.create({ name: player, role: 1 });
            const actor = g.canvas.tokens.get(token)?.actor ?? null;
            if (actor === null) throw new Error('no walker actor');
            await actor.update({ ownership: { [user.id]: 3 } });
            return { userId: user.id, fullMove: actor.system.movement.full };
        },
        { scene: sceneId, token: tokenId, player: PLAYER },
    );
}

/** Place an unlinked copy of the walker's token that has moved a metre this round; returns its id. */
async function placeCopy(page: Page, sceneId: string, tokenId: string, round: number): Promise<string> {
    return page.evaluate(
        async ({ scene, token, spentIn }) => {
            interface SceneLike {
                tokens: { get: (i: string) => { toObject: () => { y: number } } | undefined };
                createEmbeddedDocuments: (t: string, d: object[]) => Promise<Array<{ id: string }>>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game: { scenes: { get: (i: string) => SceneLike | undefined } } };
            const doc = g.game.scenes.get(scene);
            const original = doc?.tokens.get(token)?.toObject();
            if (doc === undefined || original === undefined) throw new Error('no walker token');
            const copies = await doc.createEmbeddedDocuments('Token', [
                { ...original, _id: null, y: original.y + 200, actorLink: false, flags: { 'wh40k-rpg': { explorationSpent: { round: spentIn, metres: 1 } } } },
            ]);
            return copies.map((copy) => copy.id).join();
        },
        { scene: sceneId, token: tokenId, spentIn: round },
    );
}

/** Pause or unpause the game for every client, as the GM's space bar does. */
async function setPaused(page: Page, paused: boolean): Promise<void> {
    await page.evaluate((value) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { togglePause: (pause: boolean, options: { broadcast: boolean }) => boolean } };
        g.game.togglePause(value, { broadcast: true });
    }, paused);
}

/** Whether a client has the game paused. */
async function isPaused(client: Page): Promise<boolean> {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
    return client.evaluate(() => (globalThis as unknown as { game: { paused: boolean } }).game.paused);
}

/** Click a WH40K toolbar tool; returns whether the tool was there to click. */
async function clickTool(page: Page, tool: string): Promise<boolean> {
    await page.locator('#scene-controls [data-control="wh40k"]').first().click();
    const button = page.locator(`#scene-controls [data-tool="${tool}"]`).first();
    if ((await button.count()) === 0) return false;
    await button.click();
    return true;
}

/** The scene's exploration flag and the walker's spend flag. */
async function flags(
    page: Page,
    sceneId: string,
    tokenId: string,
): Promise<{ state: { active?: boolean; round?: number; speed?: number } | null; spent: { round?: number; metres?: number } | null; queued: number | null }> {
    return page.evaluate(
        ({ scene, token }) => {
            interface Flagged {
                getFlag: (s: string, k: string) => object | null | undefined;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { scenes: { get: (i: string) => (Flagged & { tokens: { get: (t: string) => Flagged | undefined } }) | undefined } };
            };
            const doc = g.game.scenes.get(scene);
            return {
                state: (doc?.getFlag('wh40k-rpg', 'exploration') ?? null) as { active?: boolean; round?: number; speed?: number } | null,
                spent: (doc?.tokens.get(token)?.getFlag('wh40k-rpg', 'explorationSpent') ?? null) as { round?: number; metres?: number } | null,
                queued: ((doc?.tokens.get(token)?.getFlag('wh40k-rpg', 'explorationQueue') ?? null) as { metres: number } | null)?.metres ?? null,
            };
        },
        { scene: sceneId, token: tokenId },
    );
}

/** Poll until `ok` holds of the flags, then return them. */
async function waitForFlags(
    page: Page,
    sceneId: string,
    tokenId: string,
    ok: (f: Awaited<ReturnType<typeof flags>>) => boolean,
): Promise<Awaited<ReturnType<typeof flags>>> {
    const deadline = Date.now() + scaledMs(8000);
    let current = await flags(page, sceneId, tokenId);
    while (!ok(current) && Date.now() < deadline) {
        // eslint-disable-next-line no-await-in-loop -- polling: each read waits for the last write to land
        await page.waitForTimeout(150);
        // eslint-disable-next-line no-await-in-loop -- polling
        current = await flags(page, sceneId, tokenId);
    }
    return current;
}

/**
 * Move the walker `squares` along x (negative is west), as a player or the GM. Returns
 * the metres it actually moved and the warnings raised.
 */
async function moveWalker(
    page: Page,
    tokenId: string,
    squares: number,
    as: { player: boolean; action?: string },
): Promise<{ moved: number; warnings: string[] }> {
    return page.evaluate(
        async ({ token, dx, player, action, grid }) => {
            interface TokenDoc {
                x: number;
                y: number;
                move: (waypoints: object, options?: object) => Promise<boolean>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { user: object };
                canvas: { tokens: { get: (i: string) => { document: TokenDoc; movementAnimationPromise?: Promise<void> | null } | undefined } };
                ui: { notifications: { warn: (m: string) => object } };
            };
            const placeable = g.canvas.tokens.get(token);
            if (placeable === undefined) return { moved: 0, warnings: ['no token'] };
            const doc = placeable.document;
            // A token still walking reads as standing on the way.
            await placeable.movementAnimationPromise;
            const from = doc.x;
            const warnings: string[] = [];
            const notifications = g.ui.notifications;
            const warn = notifications.warn;
            notifications.warn = (m: string): object => {
                warnings.push(m);
                return warn.call(notifications, m);
            };
            // This client's user reads as a player for the move: the meter is the mover's.
            if (player) Object.defineProperty(g.game.user, 'isGM', { get: () => false, configurable: true });
            try {
                await doc.move({ x: from + dx * grid, y: doc.y, action: action ?? 'walk' }, { animate: false });
                await placeable.movementAnimationPromise;
                await globalThis.wh40kE2E.settle(300);
            } finally {
                if (player) delete (g.game.user as { isGM?: boolean }).isGM;
                Object.assign(notifications, { warn });
            }
            return { moved: Math.abs(doc.x - from) / grid, warnings };
        },
        { token: tokenId, dx: squares, player: as.player, action: as.action, grid: GRID },
    );
}

/** Where the walker stands (its stored x, in squares) and the metres queued on it, as a client sees them. */
async function walkerAt(client: Page, tokenId: string): Promise<{ square: number; queued: number | null }> {
    return client.evaluate(
        ({ id, grid }) => {
            interface Walker {
                _source: { x: number };
                getFlag: (s: string, k: string) => { metres: number } | null | undefined;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as { canvas: { tokens: { get: (i: string) => { document: Walker } | undefined } } };
            const doc = g.canvas.tokens.get(id)?.document;
            return { square: (doc?._source.x ?? -1) / grid, queued: doc?.getFlag('wh40k-rpg', 'explorationQueue')?.metres ?? null };
        },
        { id: tokenId, grid: GRID },
    );
}

/** Wait for the walker to stand on a square with that much queued; returns what it came to. */
async function waitForWalker(client: Page, tokenId: string, square: number, queued: number | null): Promise<{ ok: boolean; detail: string }> {
    const deadline = Date.now() + scaledMs(12_000);
    let at = await walkerAt(client, tokenId);
    while ((at.square !== square || at.queued !== queued) && Date.now() < deadline) {
        // eslint-disable-next-line no-await-in-loop -- polling: the walk and its writes land in their own time
        await client.waitForTimeout(150);
        // eslint-disable-next-line no-await-in-loop -- polling
        at = await walkerAt(client, tokenId);
    }
    return { ok: at.square === square && at.queued === queued, detail: `at ${JSON.stringify(at)}, expected square ${square} with ${String(queued)} queued` };
}

/** Open the walker's token HUD; returns its exploration readout's text, or null when it has none. */
async function hudReadout(page: Page, tokenId: string): Promise<string | null> {
    return page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: {
                pan: (view: { x: number; y: number }) => void;
                tokens: { get: (i: string) => { center: { x: number; y: number }; movementAnimationPromise?: Promise<void> | null } | undefined };
                hud: { render: (o: object) => Promise<object>; token: { bind: (t: object) => Promise<object>; close: () => Promise<object> } };
            };
        };
        const token = g.canvas.tokens.get(id);
        if (token === undefined) return null;
        // A token still walking has its centre on the way, and Foundry moves a HUD that is not drawn yet.
        await token.movementAnimationPromise;
        // A window capture closes the HUD layer; the token HUD left in it would never be inserted again.
        if (document.getElementById('hud') === null) {
            await g.canvas.hud.token.close();
            await g.canvas.hud.render({ force: true });
        }
        // Right of the middle, clear of the exploration window and the sidebar.
        g.canvas.pan({ x: token.center.x - 200, y: token.center.y });
        await g.canvas.hud.token.bind(token);
        await globalThis.wh40kE2E.settle(300);
        return document.querySelector('#token-hud [data-wh40k-hook="exploration-remaining"]')?.textContent.trim() ?? null;
    }, tokenId);
}

/** Whether the HUD's readout stands clear above the token's own buttons and bars. */
async function readoutIsClear(page: Page): Promise<boolean> {
    return page.evaluate(() => {
        const readout = document.querySelector('#token-hud [data-wh40k-hook="exploration-remaining"] span')?.getBoundingClientRect();
        if (readout === undefined || readout.width === 0) return false;
        const others = [...document.querySelectorAll('#token-hud .control-icon, #token-hud .attribute')].map((el) => el.getBoundingClientRect());
        return (
            others.length > 0 && others.every((box) => box.width === 0 || box.top >= readout.bottom || box.left >= readout.right || box.right <= readout.left)
        );
    });
}

/** Start a combat on the scene with the walker in it; returns the combat's id. */
async function startCombat(page: Page, sceneId: string, tokenId: string): Promise<string> {
    return page.evaluate(
        async ({ scene, token }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                Combat: {
                    create: (
                        d: object,
                    ) => Promise<{ id: string; createEmbeddedDocuments: (t: string, d: object[]) => Promise<object[]>; startCombat: () => Promise<object> }>;
                };
            };
            const combat = await g.Combat.create({ scene, active: true });
            await combat.createEmbeddedDocuments('Combatant', [{ tokenId: token, sceneId: scene }]);
            await combat.startCombat();
            return combat.id;
        },
        { scene: sceneId, token: tokenId },
    );
}

test.describe.serial('exploration rounds (Tier B)', () => {
    test.setTimeout(scaledMs(240_000));
    test('exploration rounds meter player movement outside combat', async ({ page, openClient }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        let userId: string | null = null;
        let combatId: string | null = null;
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1600, height: 1000, tokens }), TOKENS);
            const tokenId = scene.tokens['walker'] ?? '';
            const prepared = await prepare(page, scene.sceneId, tokenId);
            userId = prepared.userId;
            const full = prepared.fullMove;
            const within = Math.max(1, full - 2);

            const panel = page.locator(`#${WINDOW}`);
            const closePanel = async (): Promise<void> => {
                await panel.locator('[data-action="close"]').first().click();
                await panel.waitFor({ state: 'detached' });
            };

            // --- The toolbar's one button opens the window, which starts the rounds ----------------------------------------------------
            const clicked = await clickTool(page, 'explorationWindow');
            await panel.waitFor({ state: 'visible' });
            const tools = await page
                .locator('#scene-controls [data-tool^="exploration"]')
                .evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-tool')));
            const opened = await flags(page, scene.sceneId, tokenId);
            pass(
                'toolbar-opens-window',
                clicked && tools.length === 1 && opened.state?.active !== true,
                `clicked ${String(clicked)}; tools ${tools.join(', ')}; state ${JSON.stringify(opened.state)}`,
            );
            await panel.locator('[data-action="toggleRounds"]').click();
            const on = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.active === true);
            pass('window-starts-rounds', on.state?.active === true && (on.state.round ?? 0) >= 1, `state ${JSON.stringify(on.state)}`);
            const round = on.state?.round ?? 0;
            if (clicked) {
                const menus = await page.evaluate(() => {
                    const boxes = ['#scene-controls-layers', '#scene-controls-tools']
                        .map((id) => document.querySelector(id)?.getBoundingClientRect())
                        .filter((box): box is DOMRect => box !== undefined && box.width > 0);
                    if (boxes.length === 0) return null;
                    const x = Math.min(...boxes.map((b) => b.left));
                    const y = Math.min(...boxes.map((b) => b.top));
                    return { x, y, width: Math.max(...boxes.map((b) => b.right)) - x, height: Math.max(...boxes.map((b) => b.bottom)) - y };
                });
                if (menus !== null) await snap(page, 'exploration-toolbar', { clip: menus });
            }

            // --- The window lists the characters, and Escape leaves it open ---------------------
            await expect(panel.locator('[data-exploration-rows] li')).toHaveCount(1);
            const rowText = (await panel.locator('[data-exploration-rows] li').allTextContents()).map((text) => text.replace(/\s+/gu, ' ').trim());
            pass('window-lists-characters', rowText.length === 1 && rowText[0] === `Walker ${full} / ${full} m left`, `rows ${JSON.stringify(rowText)}`);
            await snapWindow(page, 'exploration-window-fresh', WINDOW);

            // --- A second token of the same character adds no second row ------------------------
            const copyId = await placeCopy(page, scene.sceneId, tokenId, round);
            const listed = panel.locator('[data-exploration-rows] li');
            await expect(listed.first()).toContainText(`${full - 1} / ${full} m left`);
            const listedRows = await listed.count();
            await snapWindow(page, 'exploration-window-two-tokens', WINDOW);
            await page.evaluate(
                async ({ sceneId, id }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as {
                        game: { scenes: { get: (i: string) => { deleteEmbeddedDocuments: (t: string, ids: string[]) => Promise<object[]> } | undefined } };
                    };
                    await g.game.scenes.get(sceneId)?.deleteEmbeddedDocuments('Token', [id]);
                },
                { sceneId: scene.sceneId, id: copyId },
            );
            await expect(listed.first()).toContainText(`${full} / ${full} m left`);
            pass('window-lists-once', copyId !== '' && listedRows === 1, `copy ${copyId}; rows ${listedRows}`);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(500);
            pass('window-stays-on-escape', await panel.isVisible(), 'Escape closed the window');
            // With no window for it to close, Escape opened Foundry's main menu over the page.
            if (await page.locator('#menu').isVisible()) await page.keyboard.press('Escape');
            await expect(page.locator('#menu')).toBeHidden();
            // Out of the way of the canvas captures; the toolbar brings it back below.
            await closePanel();

            const fresh = await hudReadout(page, tokenId);
            const clear = await readoutIsClear(page);
            pass(
                'hud-shows-remaining',
                fresh?.includes(`${full} / ${full} m`) === true && clear,
                `readout ${JSON.stringify(fresh)}; full move ${full}; clear of the HUD's buttons ${String(clear)}`,
            );
            if (fresh !== null) {
                const clip = await canvasClip(page, [{ x: START.x + GRID / 2, y: START.y + GRID / 2 }], 250);
                await snap(page, 'exploration-hud-fresh', clip === null ? { selector: '#board' } : { clip });
            }

            // --- The player moves --------------------------------------------------------------
            const first = await moveWalker(page, tokenId, within, { player: true });
            pass(
                'move-within-allowance',
                first.moved === within && first.warnings.length === 0,
                `moved ${first.moved} of ${within}; warnings ${first.warnings.join(' | ')}`,
            );
            const spent = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.spent?.metres === within);
            pass('spend-recorded', spent.spent?.round === round && spent.spent.metres === within, `spent ${JSON.stringify(spent.spent)}; round ${round}`);

            const reached = START.x / GRID + within;
            const second = await moveWalker(page, tokenId, -3, { player: true });
            const split = await waitForWalker(page, tokenId, reached - 2, 1);
            pass('move-past-queued', split.ok && second.warnings.length === 0, `${split.detail}; warnings ${second.warnings.join(' | ')}`);
            const low = await hudReadout(page, tokenId);
            if (low !== null) {
                const clip = await canvasClip(page, [{ x: (reached - 2) * GRID + GRID / 2, y: START.y + GRID / 2 }], 250);
                await snap(page, 'exploration-hud-spent', clip === null ? { selector: '#board' } : { clip });
            }

            // --- The GM starts the next round ----------------------------------------------------------
            const ticked = await clickTool(page, 'explorationWindow');
            await panel.locator('[data-action="nextRound"]').click();
            const next = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.round === round + 1);
            const walkedOn = await waitForWalker(page, tokenId, reached - 3, null);
            pass('queue-walks-on', walkedOn.ok, walkedOn.detail);
            await closePanel();
            const third = await moveWalker(page, tokenId, -3, { player: true });
            pass(
                'tick-refills',
                ticked && next.state?.round === round + 1 && third.moved === 3 && third.warnings.length === 0,
                `ticked ${String(ticked)}; state ${JSON.stringify(next.state)}; moved ${third.moved}; warnings ${third.warnings.join(' | ')}`,
            );

            // --- Unmetered moves -----------------------------------------------------------------
            const gm = await moveWalker(page, tokenId, full + 2, { player: false });
            pass('gm-move-exempt', gm.moved === full + 2 && gm.warnings.length === 0, `moved ${gm.moved}; warnings ${gm.warnings.join(' | ')}`);
            const displaced = await moveWalker(page, tokenId, -(full + 2), { player: true, action: 'displace' });
            pass(
                'teleport-exempt',
                displaced.moved === full + 2 && displaced.warnings.length === 0,
                `moved ${displaced.moved}; warnings ${displaced.warnings.join(' | ')}`,
            );

            // --- Combat suspends the meter -------------------------------------------------------
            combatId = await startCombat(page, scene.sceneId, tokenId);
            const inCombat = await hudReadout(page, tokenId);
            const combatMove = await moveWalker(page, tokenId, full + 2, { player: true });
            pass(
                'combat-suspends',
                inCombat === null && !combatMove.warnings.some((w) => w.includes('exploration round')),
                `readout ${JSON.stringify(inCombat)}; warnings ${combatMove.warnings.join(' | ')}`,
            );
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { combats: { get: (i: string) => { delete: () => Promise<object> } | undefined } };
                    foundry: { applications: { instances: Map<string, { element?: HTMLElement; close: () => Promise<object> }> } };
                };
                // Combat's own rules may have asked which move action this is; that prompt is not this spec's.
                const prompts = [...g.foundry.applications.instances.values()].filter((app) => app.element?.classList.contains('dialog') === true);
                await Promise.all(prompts.map(async (app) => app.close().catch(() => undefined)));
                await g.game.combats.get(id)?.delete();
            }, combatId);
            combatId = null;

            // --- The window comes back from the toolbar, and starts the next round --------------
            const before = (await flags(page, scene.sceneId, tokenId)).state?.round ?? 0;
            // The walker stands on the map's west edge here, so this step goes east.
            const spentRow = await moveWalker(page, tokenId, 1, { player: true });
            const reopened = await clickTool(page, 'explorationWindow');
            await panel.waitFor({ state: 'visible' });
            await page.evaluate((id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as { foundry: { applications: { instances: Map<string, { setPosition: (p: object) => object }> } } };
                g.foundry.applications.instances.get(id)?.setPosition({ left: 130, top: 60 });
            }, WINDOW);
            await snapWindow(page, 'exploration-window-part-spent', WINDOW);
            await panel.locator('[data-action="nextRound"]').click();
            const advanced = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.round === before + 1);
            await expect(panel.locator('[data-exploration-round]')).toHaveText(`Round ${before + 1}`);
            const refilled = (await panel.locator('[data-exploration-rows] li').first().textContent())?.replace(/\s+/gu, ' ').trim();
            pass(
                'window-next-round',
                reopened && spentRow.moved === 1 && advanced.state?.round === before + 1 && refilled === `Walker ${full} / ${full} m left`,
                `reopened ${String(reopened)}; moved ${spentRow.moved}; state ${JSON.stringify(advanced.state)}; row ${String(refilled)}`,
            );

            // --- The speed limit: double, then half, in the same round --------------------------
            const row = panel.locator('[data-exploration-rows] li').first();
            const setSpeed = async (speed: number): Promise<void> => {
                await panel.locator(`[data-action="setSpeed"][data-value="${speed}"]`).click();
                await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.speed === speed);
                await expect(panel.locator('[data-action="setSpeed"][aria-pressed="true"]')).toHaveText(`${speed}x`);
            };
            await setSpeed(2);
            await expect(row).toContainText(`${full * 2} / ${full * 2} m left`);
            await snapWindow(page, 'exploration-window-double-speed', WINDOW);
            const away = await page.evaluate((id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as { canvas: { tokens: { get: (i: string) => { document: { x: number } } | undefined } } };
                return (g.canvas.tokens.get(id)?.document.x ?? 0) >= 800 ? -1 : 1;
            }, tokenId);
            const fast = await moveWalker(page, tokenId, away * (full + 2), { player: true });
            await expect(row).toContainText(`${full - 2} / ${full * 2} m left`);
            await setSpeed(0.5);
            await expect(row).toContainText(`0 / ${full / 2} m left`);
            const slow = await moveWalker(page, tokenId, -away, { player: true });
            const waiting = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.queued === 1);
            await expect(row).toContainText('1 m queued');
            await snapWindow(page, 'exploration-window-queued', WINDOW);
            pass(
                'window-speed-limit',
                fast.moved === full + 2 && fast.warnings.length === 0 && slow.moved === 0 && waiting.queued === 1,
                `at 2x moved ${fast.moved} (${fast.warnings.join(' | ')}); at 0.5x moved ${slow.moved} (${slow.warnings.join(' | ')})`,
            );

            // --- The HUD's queue button drops what is queued ---------------------------------------
            const dropQueue = async (): Promise<string | null> => {
                const readout = await hudReadout(page, tokenId);
                await page.locator('#token-hud [data-exploration-queue]').click();
                await expect.poll(async () => (await flags(page, scene.sceneId, tokenId)).queued).toBeNull();
                return readout;
            };
            const dropped = await dropQueue();
            await expect(panel.locator('[data-exploration-queued]')).toHaveCount(0);
            pass('queue-dropped', dropped?.includes('1 m queued') === true, `readout ${JSON.stringify(dropped)}`);

            // --- The movement style picked on the token sets the distance --------------------------
            await setSpeed(1);
            const pickStyle = async (style: string): Promise<number> => {
                await hudReadout(page, tokenId);
                await page.locator(`#token-hud [data-movement-type="${style}"]`).click();
                return page.evaluate(
                    ({ id, mode }) => {
                        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                        const g = globalThis as unknown as {
                            canvas: { tokens: { get: (i: string) => { actor: { system: { movement: Record<string, number> } } } | undefined } };
                        };
                        return g.canvas.tokens.get(id)?.actor.system.movement[mode] ?? 0;
                    },
                    { id: tokenId, mode: style },
                );
            };
            await panel.locator('[data-action="nextRound"]').click();
            const run = await pickStyle('run');
            await expect(row).toContainText(`${run} / ${run} m left`);
            await snapWindow(page, 'exploration-window-run', WINDOW);
            const ran = await moveWalker(page, tokenId, -away * (full + 1), { player: true });
            await expect(row).toContainText(`${run - full - 1} / ${run} m left`);
            const half = await pickStyle('half');
            await expect(row).toContainText(`0 / ${half} m left`);
            const walked = await moveWalker(page, tokenId, away, { player: true });
            pass(
                'movement-style',
                run > full && half < full && ran.moved === full + 1 && ran.warnings.length === 0 && walked.moved === 0 && walked.warnings.length === 0,
                `run ${run}, half ${half}; running moved ${ran.moved} (${ran.warnings.join(' | ')}); half moved ${walked.moved} (${walked.warnings.join(
                    ' | ',
                )})`,
            );
            await dropQueue();
            await pickStyle('full');

            // --- The timer starts rounds by itself, until it is switched off ----------------------
            const timedFrom = (await flags(page, scene.sceneId, tokenId)).state?.round ?? 0;
            await panel.locator('[data-action="setTimer"][data-value="5"]').click();
            await expect(panel.locator('[data-exploration-countdown]')).toHaveText(/^Next round in [1-5] s$/u);
            await snapWindow(page, 'exploration-window-timer', WINDOW);
            await expect(panel.locator('[data-exploration-round]')).toHaveText(`Round ${timedFrom + 1}`, { timeout: scaledMs(15_000) });
            await expect(row).toContainText(`${full} / ${full} m left`);
            await panel.locator('[data-action="setTimer"][data-value="0"]').click();
            await expect(panel.locator('[data-exploration-countdown]')).toHaveCount(0);
            const stoppedAt = (await flags(page, scene.sceneId, tokenId)).state?.round ?? 0;
            await page.waitForTimeout(6500);
            const still = (await flags(page, scene.sceneId, tokenId)).state?.round ?? 0;
            pass('window-timer', stoppedAt > timedFrom && still === stoppedAt, `from round ${timedFrom}; switched off at ${stoppedAt}; then ${still}`);

            // --- A player on their own client: one long move, walked to its end by the GM's rounds ---
            const player = await openClient();
            expect(await joinAsUser(player, PLAYER), 'the player joins on their own client').toBe(true);
            await prepareStage(player);
            await viewScene(player, scene.sceneId);
            await expect.poll(async () => (await walkerAt(player, tokenId)).square).toBeGreaterThanOrEqual(0);
            await panel.locator('[data-action="nextRound"]').click();
            const from = (await walkerAt(page, tokenId)).square;
            const way = from >= 8 ? -1 : 1;
            await player.evaluate(
                ({ id, dx }) => {
                    interface Doc {
                        x: number;
                        y: number;
                        move: (waypoint: object) => Promise<boolean>;
                    }
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as { canvas: { tokens: { get: (i: string) => { document: Doc } | undefined } } };
                    const doc = g.canvas.tokens.get(id)?.document;
                    void doc?.move({ x: doc.x + dx, y: doc.y, action: 'walk' });
                },
                { id: tokenId, dx: way * (full + 2) * GRID },
            );
            const partWay = await waitForWalker(page, tokenId, from + way * full, 2);
            await expect(row).toContainText('2 m queued');
            const playerReadout = await hudReadout(player, tokenId);
            const queueClip = await canvasClip(player, [{ x: (from + way * full) * GRID + GRID / 2, y: START.y + GRID / 2 }], 250);
            await snap(player, 'exploration-hud-queued-player', queueClip === null ? { selector: '#board' } : { clip: queueClip });
            await setPaused(page, true);
            await expect.poll(async () => isPaused(player)).toBe(true);
            const pausedIn = (await flags(page, scene.sceneId, tokenId)).state?.round ?? 0;
            await panel.locator('[data-action="nextRound"]').click();
            await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.round === pausedIn + 1);
            await page.waitForTimeout(2000);
            const heldAt = await walkerAt(page, tokenId);
            pass('queue-waits-while-paused', heldAt.square === from + way * full && heldAt.queued === 2, `paused at ${JSON.stringify(heldAt)}`);
            await setPaused(page, false);
            const arrived = await waitForWalker(page, tokenId, from + way * (full + 2), null);
            const charged = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.spent?.metres === 2);
            pass(
                'queue-player-client',
                partWay.ok && playerReadout?.includes('2 m queued') === true && arrived.ok && charged.spent?.metres === 2,
                `first ${partWay.detail}; readout ${JSON.stringify(playerReadout)}; then ${arrived.detail}; spent ${JSON.stringify(charged.spent)}`,
            );

            // --- The GM switches rounds off ------------------------------------------------------
            await panel.locator('[data-action="toggleRounds"]').click();
            const off = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.active === false);
            // Back the way it came and out again: both ends are on the map.
            const free = await moveWalker(page, tokenId, -way * (full + 2), { player: true });
            const freeBack = await moveWalker(page, tokenId, way * (full + 2), { player: true });
            pass(
                'switch-off-frees',
                off.state?.active === false && free.moved === full + 2 && freeBack.moved === full + 2 && free.warnings.length + freeBack.warnings.length === 0,
                `state ${JSON.stringify(off.state)}; moved ${free.moved}+${freeBack.moved}; warnings ${[...free.warnings, ...freeBack.warnings].join(' | ')}`,
            );
        } finally {
            await setPaused(page, false);
            await page.evaluate(
                async ({ user, combat }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as {
                        game: {
                            users: { get: (i: string) => { delete: () => Promise<object> } | undefined };
                            combats: { get: (i: string) => { delete: () => Promise<object> } | undefined };
                        };
                    };
                    if (combat !== null) await g.game.combats.get(combat)?.delete();
                    if (user !== null) await g.game.users.get(user)?.delete();
                },
                { user: userId, combat: combatId },
            );
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of EXPLORATION_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('exploration.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
