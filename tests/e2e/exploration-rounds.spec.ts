import type { Page } from '@playwright/test';
import { snapWindow } from './combat-resolution-flow';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { canvasClip } from './lib/canvas-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: exploration rounds on a live canvas.
 *
 * A DH2 character owned by a player account stands on a 1 m grid. The GM switches the
 * scene into exploration rounds from the WH40K toolbar, and the token HUD then shows the
 * metres the character has left this round. Moving as the player (this client's user
 * reads as a player for the moves; the server still takes the GM's writes):
 * - a move within the Full Move goes through and is recorded on the token;
 * - a move past what is left is refused before the token moves, with a notice;
 * - the GM's tick refills the allowance and the same move then goes through;
 * - the GM's own moves and a displacement are not metered;
 * - a started combat on the scene suspends the meter, and its HUD readout;
 * - switching rounds off frees movement again.
 * The GM's exploration round window opens with the rounds, stays open on Escape, comes
 * back from the toolbar once closed, and its Next round starts the next round.
 *
 * Each flow records under `exploration.flow`. Keys MUST match EXPLORATION_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const EXPLORATION_FLOWS = [
    'toolbar-switch-on',
    'tick-tool-shown',
    'hud-shows-remaining',
    'move-within-allowance',
    'spend-recorded',
    'move-past-refused',
    'tick-refills',
    'gm-move-exempt',
    'teleport-exempt',
    'combat-suspends',
    'switch-off-frees',
    'window-opens-with-rounds',
    'window-stays-on-escape',
    'window-next-round',
] as const;
type FlowName = (typeof EXPLORATION_FLOWS)[number];

/** The GM's exploration round window. */
const WINDOW = 'wh40k-exploration-window';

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
        async ({ scene, token }) => {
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
            const user = await g.User.create({ name: 'Exploration Player', role: 1 });
            const actor = g.canvas.tokens.get(token)?.actor ?? null;
            if (actor === null) throw new Error('no walker actor');
            await actor.update({ ownership: { [user.id]: 3 } });
            return { userId: user.id, fullMove: actor.system.movement.full };
        },
        { scene: sceneId, token: tokenId },
    );
}

/** Click a WH40K toolbar tool; returns whether the tool was there to click. */
async function clickTool(page: Page, tool: string): Promise<boolean> {
    await page.locator('#scene-controls [data-control="wh40k"]').first().click();
    const button = page.locator(`#scene-controls [data-tool="${tool}"]`).first();
    if ((await button.count()) === 0) return false;
    await button.click();
    return true;
}

async function toolShown(page: Page, tool: string): Promise<boolean> {
    await page.locator('#scene-controls [data-control="wh40k"]').first().click();
    return (await page.locator(`#scene-controls [data-tool="${tool}"]`).count()) > 0;
}

/** The scene's exploration flag and the walker's spend flag. */
async function flags(
    page: Page,
    sceneId: string,
    tokenId: string,
): Promise<{ state: { active?: boolean; round?: number } | null; spent: { round?: number; metres?: number } | null }> {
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
                state: (doc?.getFlag('wh40k-rpg', 'exploration') ?? null) as { active?: boolean; round?: number } | null,
                spent: (doc?.tokens.get(token)?.getFlag('wh40k-rpg', 'explorationSpent') ?? null) as { round?: number; metres?: number } | null,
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

/** Open the walker's token HUD; returns its exploration readout's text, or null when it has none. */
async function hudReadout(page: Page, tokenId: string): Promise<string | null> {
    return page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: {
                tokens: { get: (i: string) => object | undefined };
                hud: { render: (o: object) => Promise<object>; token: { bind: (t: object) => Promise<object> } };
            };
        };
        const token = g.canvas.tokens.get(id);
        if (token === undefined) return null;
        if (document.getElementById('hud') === null) await g.canvas.hud.render({ force: true });
        await g.canvas.hud.token.bind(token);
        await globalThis.wh40kE2E.settle(300);
        return document.querySelector('#token-hud [data-wh40k-hook="exploration-remaining"]')?.textContent.trim() ?? null;
    }, tokenId);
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
    test('exploration rounds meter player movement outside combat', async ({ page }) => {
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

            // --- The GM switches rounds on ----------------------------------------------------
            const clicked = await clickTool(page, 'explorationRounds');
            const on = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.active === true);
            pass(
                'toolbar-switch-on',
                clicked && on.state?.active === true && (on.state.round ?? 0) >= 1,
                `clicked ${String(clicked)}; state ${JSON.stringify(on.state)}`,
            );
            const round = on.state?.round ?? 0;
            const tick = await toolShown(page, 'explorationTick');
            pass('tick-tool-shown', tick, 'no tick tool in the WH40K group');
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

            // --- The window opened with the rounds, and Escape leaves it open -------------------
            const panel = page.locator(`#${WINDOW}`);
            await panel.waitFor({ state: 'visible' });
            const rowText = (await panel.locator('[data-exploration-rows] li').allTextContents()).map((text) => text.replace(/\s+/gu, ' ').trim());
            pass('window-opens-with-rounds', rowText.length === 1 && rowText[0] === `Walker ${full} / ${full} m left`, `rows ${JSON.stringify(rowText)}`);
            await snapWindow(page, 'exploration-window-fresh', WINDOW);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(500);
            pass('window-stays-on-escape', await panel.isVisible(), 'Escape closed the window');
            // Out of the way of the canvas captures; the toolbar brings it back below.
            await panel.locator('[data-action="close"]').first().click();
            await panel.waitFor({ state: 'detached' });

            const fresh = await hudReadout(page, tokenId);
            pass('hud-shows-remaining', fresh?.includes(`${full} / ${full} m`) === true, `readout ${JSON.stringify(fresh)}; full move ${full}`);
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

            const second = await moveWalker(page, tokenId, -3, { player: true });
            pass(
                'move-past-refused',
                second.moved === 0 && second.warnings.some((w) => w.includes('left this exploration round')),
                `moved ${second.moved}; warnings ${second.warnings.join(' | ')}`,
            );
            const low = await hudReadout(page, tokenId);
            if (low !== null) {
                const clip = await canvasClip(page, [{ x: START.x + within * GRID + GRID / 2, y: START.y + GRID / 2 }], 250);
                await snap(page, 'exploration-hud-spent', clip === null ? { selector: '#board' } : { clip });
            }

            // --- The GM ticks the round ----------------------------------------------------------
            const ticked = await clickTool(page, 'explorationTick');
            const next = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.round === round + 1);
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
            const spentRow = await moveWalker(page, tokenId, -1, { player: true });
            const reopened = await clickTool(page, 'explorationWindow');
            await panel.waitFor({ state: 'visible' });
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

            // --- The GM switches rounds off ------------------------------------------------------
            const offClicked = await clickTool(page, 'explorationRounds');
            const off = await waitForFlags(page, scene.sceneId, tokenId, (f) => f.state?.active === false);
            const free = await moveWalker(page, tokenId, full + 2, { player: true });
            const freeBack = await moveWalker(page, tokenId, -(full + 2), { player: true });
            pass(
                'switch-off-frees',
                offClicked && off.state?.active === false && free.moved + freeBack.moved > full + 2 && free.warnings.length + freeBack.warnings.length === 0,
                `state ${JSON.stringify(off.state)}; moved ${free.moved}+${freeBack.moved}; warnings ${[...free.warnings, ...freeBack.warnings].join(' | ')}`,
            );
        } finally {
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
