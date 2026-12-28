import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B: the guide's "Set up a console, step by step" works as printed. The macros are
 * read out of docs/guide/09-other-tools.mdx and run as Script macros with a tile, then a
 * door, selected. The console they make must open from the token HUD and open the door.
 */

const GUIDE = readFileSync(resolve(__dirname, '../../docs/guide/09-other-tools.mdx'), 'utf8');

/** The JavaScript blocks of the step-by-step section, in order. */
function guideMacros(): Array<string | undefined> {
    const section = GUIDE.split('#### Set up a console, step by step')[1]?.split('#### Everything a console can do')[0] ?? '';
    return [...section.matchAll(/```js\n([\s\S]*?)```/g)].map((block) => block[1]);
}

interface Placeable {
    control: (options: object) => boolean;
}
interface PlaceableLayer {
    activate: () => object;
    get: (id: string) => Placeable | undefined;
}
interface ProbeWindow {
    canvas: { tiles: PlaceableLayer; walls: PlaceableLayer; tokens: PlaceableLayer; hud: { token: { bind: (token: Placeable) => Promise<object> } } };
    game: {
        scenes: {
            get: (id: string) =>
                | {
                      createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>>;
                      walls: { get: (id: string) => { ds: number } | undefined };
                  }
                | undefined;
        };
    };
    Macro: { create: (data: object) => Promise<{ execute: () => Promise<object | undefined>; delete: () => Promise<object> }> };
}

/** Select one object on its layer and run a guide macro, as a GM pressing the macro bar does. */
async function runOnSelected(page: Page, layer: 'tiles' | 'walls', id: string, command: string): Promise<void> {
    await page.evaluate(
        async (args) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as ProbeWindow;
            const target = g.canvas[args.layer];
            target.activate();
            const object = target.get(args.id);
            if (object === undefined) throw new Error(`no ${args.layer} object to select`);
            object.control({ releaseOthers: true });
            const macro = await g.Macro.create({ name: 'e2e guide macro', type: 'script', command: args.command });
            await macro.execute();
            await macro.delete();
        },
        { layer, id, command },
    );
}

test('the guide’s macros make a console that opens a door', async ({ page }) => {
    const [consoleMacro, tagMacro] = guideMacros();
    if (consoleMacro === undefined || tagMacro === undefined) throw new Error('the guide no longer shows both macros');
    await joinOrSkip(page);
    await installAttackHarness(page);
    try {
        const tokens = [{ key: 'tester', name: 'Tester', type: 'dh2-character', x: 500, y: 500, system: {} }];
        const scene: HarnessScene = await page.evaluate(async (list) => globalThis.wh40kAttack.setup({ width: 1400, height: 1000, tokens: list }), tokens);
        const placed = await page.evaluate(async (sceneId) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const target = (globalThis as unknown as ProbeWindow).game.scenes.get(sceneId);
            const tile = await target?.createEmbeddedDocuments('Tile', [{ x: 600, y: 500, width: 100, height: 100, texture: { src: 'icons/svg/book.svg' } }]);
            const door = await target?.createEmbeddedDocuments('Wall', [{ c: [400, 300, 400, 400], door: 1, ds: 0 }]);
            await globalThis.wh40kE2E.settle(500);
            return { tileId: tile?.at(0)?.id ?? '', doorId: door?.at(0)?.id ?? '' };
        }, scene.sceneId);

        await runOnSelected(page, 'tiles', placed.tileId, consoleMacro);
        await runOnSelected(page, 'walls', placed.doorId, tagMacro);

        await page.evaluate(async (tokenId) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const { canvas: board } = globalThis as unknown as ProbeWindow;
            board.tokens.activate();
            const token = board.tokens.get(tokenId);
            if (token === undefined) throw new Error('no tester token');
            token.control({ releaseOthers: true });
            await board.hud.token.bind(token);
        }, scene.tokens['tester'] ?? '');
        await page.locator('#token-hud [data-action="useCogitator"]').click();
        const cogitator = page.locator('[id^="wh40k-cogitator-console-"]');
        await expect(cogitator.locator('[data-action="runEntry"]')).toHaveText([/Open crypt gate/]);
        await snap(page, 'cogitator-guide-console', { selector: '[id^="wh40k-cogitator-console-"]', keepWindow: 'wh40k-cogitator-console' });
        await cogitator.locator('[data-action="runEntry"]').click();
        await expect
            .poll(async () =>
                page.evaluate(
                    ({ sceneId, doorId }) => {
                        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                        return (globalThis as unknown as ProbeWindow).game.scenes.get(sceneId)?.walls.get(doorId)?.ds;
                    },
                    { sceneId: scene.sceneId, doorId: placed.doorId },
                ),
            )
            .toBe(1);
        await cogitator.locator('[data-action="close"]').click();
        recordCoverage('action', 'CogitatorConsole.guideMacros');
    } finally {
        await page.evaluate(async () => globalThis.wh40kAttack.teardown());
    }
});
