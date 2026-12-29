import type { Page } from '@playwright/test';
import { createPlayer, deleteDocuments, prepareStage, stageScene, viewScene } from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinAsUser, joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B: the Players list's "Pull to This Level", across three clients.
 *
 * The GM and two players are on a scene with two levels. The GM views the upper level
 * and pulls player one there from the Players list; player two stays where they were.
 * The GM then goes back down and pulls player one down again, on the same scene, which
 * Foundry's own "Pull To Scene" does not do. Once a player is on the GM's level the
 * entry is no longer offered for them.
 *
 * Each step records a `pull-to-level.flow` coverage key; keep PULL_TO_LEVEL_FLOWS in
 * sync with the denominator in scripts/e2e-coverage.mjs.
 */
const PULL_TO_LEVEL_FLOWS = ['one-player-up', 'other-player-stays', 'same-scene-down', 'hidden-when-there'] as const;

const PLAYER_ONE = 'E2E Level Player One';
const PLAYER_TWO = 'E2E Level Player Two';
const ENTRY = 'Pull to This Level';

/** The level a client is viewing on the scene; null on another scene. */
async function levelOn(client: Page, sceneId: string): Promise<string | null> {
    return client.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
        const g = globalThis as unknown as { canvas: { ready: boolean; scene: { id: string } | null; level: { id: string } | null } };
        return g.canvas.ready && g.canvas.scene?.id === id ? g.canvas.level?.id ?? null : null;
    }, sceneId);
}

/** View a scene's level on a client, as clicking it in the navigation does. */
async function viewLevel(client: Page, sceneId: string, level: string): Promise<void> {
    await client.evaluate(
        async ({ id, levelId }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { scenes: { get: (i: string) => { view: (o: object) => Promise<object> } | undefined } } };
            await g.game.scenes.get(id)?.view({ level: levelId });
        },
        { id: sceneId, levelId: level },
    );
    await expect.poll(async () => levelOn(client, sceneId)).toBe(level);
}

/** The level the GM's client believes a user is viewing. */
async function seenByGm(gm: Page, userId: string): Promise<string | null> {
    return gm.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { users: { get: (i: string) => { viewedLevel: string | null } | undefined } } };
        return g.game.users.get(id)?.viewedLevel ?? null;
    }, userId);
}

test.describe.serial('pull one player to a level (Tier B)', () => {
    test('the GM sends one player to the level on view', async ({ page, openClient }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const oneId = await createPlayer(page, PLAYER_ONE);
        const twoId = await createPlayer(page, PLAYER_TWO);
        const stage = await stageScene(page, 'Two levels', []);
        try {
            const levels = await page.evaluate(async (id) => {
                interface LevelledScene {
                    initialLevel: { id: string };
                    levels: { contents: Array<{ id: string; name: string }> };
                    createEmbeddedDocuments: (type: string, data: object[]) => Promise<object[]>;
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                const g = globalThis as unknown as { game: { scenes: { get: (i: string) => LevelledScene | undefined } } };
                const scene = g.game.scenes.get(id);
                await scene?.createEmbeddedDocuments('Level', [{ name: 'Upper gallery', elevation: { bottom: 20, top: 40 } }]);
                return { ground: scene?.initialLevel.id ?? '', upper: scene?.levels.contents.find((level) => level.name === 'Upper gallery')?.id ?? '' };
            }, stage.sceneId);
            expect(levels.upper, 'the scene has an upper level').not.toBe('');

            const one = await openClient();
            expect(await joinAsUser(one, PLAYER_ONE), 'player one joins on their own client').toBe(true);
            await prepareStage(one);
            const two = await openClient();
            expect(await joinAsUser(two, PLAYER_TWO), 'player two joins on their own client').toBe(true);
            await prepareStage(two);
            await viewLevel(one, stage.sceneId, levels.ground);
            await viewLevel(two, stage.sceneId, levels.ground);

            const entry = page.locator('.context-item', { hasText: ENTRY });
            const openMenu = async (): Promise<void> => {
                // A right-click on the row whose menu is still up only closes it.
                await page.evaluate(async () => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `ui` global has no browser-side types
                    await (globalThis as unknown as { ui: { context?: { close: (o: object) => Promise<void> } } }).ui.context?.close({ animate: false });
                });
                await expect(page.locator('#context-menu')).toHaveCount(0);
                await page.locator(`#players [data-user-id="${oneId}"]`).first().click({ button: 'right' });
                await expect(page.locator('.context-item', { hasText: 'User Configuration' })).toBeVisible();
            };

            /* ---- 1. Up: player one alone ---- */
            await viewLevel(page, stage.sceneId, levels.upper);
            await expect.poll(async () => seenByGm(page, oneId)).toBe(levels.ground);
            await openMenu();
            await expect(entry).toBeVisible();
            await snap(page, 'players-pull-to-level', { selector: '#context-menu' });
            await entry.click();
            await expect.poll(async () => levelOn(one, stage.sceneId)).toBe(levels.upper);
            recordCoverage('pull-to-level.flow', 'one-player-up');
            expect(await levelOn(two, stage.sceneId), 'player two was not moved').toBe(levels.ground);
            recordCoverage('pull-to-level.flow', 'other-player-stays');

            /* ---- 2. Not offered for a player already there ---- */
            await expect.poll(async () => seenByGm(page, oneId)).toBe(levels.upper);
            await openMenu();
            await expect(entry).toHaveCount(0);
            await page.keyboard.press('Escape');
            // The menu slides shut; reopened before that ends, the new one is taken away with it.
            await expect(page.locator('#context-menu')).toHaveCount(0);
            recordCoverage('pull-to-level.flow', 'hidden-when-there');

            /* ---- 3. Down again, on the same scene ---- */
            await viewLevel(page, stage.sceneId, levels.ground);
            expect(await seenByGm(page, oneId), 'player one is still on the upper level').toBe(levels.upper);
            // A late redraw of the player list takes an open menu with it, so open it again if it went.
            await expect(async () => {
                await openMenu();
                await expect(entry).toBeVisible({ timeout: 2000 });
                await entry.click({ timeout: 2000 });
            }).toPass({ timeout: 30_000 });
            await expect.poll(async () => levelOn(one, stage.sceneId)).toBe(levels.ground);
            recordCoverage('pull-to-level.flow', 'same-scene-down');
            expect(PULL_TO_LEVEL_FLOWS).toHaveLength(4);
        } finally {
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { scenes: [stage.sceneId], users: [oneId, twoId] });
        }
    });
});
