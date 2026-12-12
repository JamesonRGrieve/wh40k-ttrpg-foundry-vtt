import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';
import { cleanupProbes, openProbeSheet, showSheetTab } from './occult-sheet-flow';

/**
 * Tier B (#811): content packs from another package than the system are read
 * when their manifest entry declares a line and category.
 *
 * Owners of the books keep their content in a module of their own. A world
 * compendium stands in for that module here: its `packageName` is the world's,
 * not the system's, and it declares `flags["wh40k-rpg"] = { line, category }`
 * the way a module's `module.json` pack entry does. It holds a condition and a
 * default-granted weapon. After a reload (the loaders run at `ready`):
 * - the condition is a token status, and an actor can take it;
 * - a new NPC is granted the weapon;
 * - the pack's documents resolve to their names by UUID.
 */

const PACK_NAME = 'e2e-811-content';
const CONDITION_ID = 'e2e-811-dazzled';
const CONDITION_NAME = 'E2E 811 Dazzled';
const GRANT_NAME = 'E2E 811 Fist';

/** The ids of the two documents in the pack. */
interface PackIds {
    pack: string;
    condition: string;
    grant: string;
}

interface PackDoc {
    id: string;
}

interface WorldPack {
    collection: string;
    metadata: { packageName: string };
    deleteCompendium: () => Promise<object>;
}

interface PackWindow {
    CompendiumCollection: { createCompendium: (metadata: object) => Promise<WorldPack> };
    Item: { create: (data: object, options: { pack: string }) => Promise<PackDoc | null> };
    game: { packs: { get: (id: string) => WorldPack | undefined } };
}

/** Create the flagged world pack with its two documents, replacing any left by an aborted run. */
async function createContentPack(page: Page): Promise<PackIds> {
    return page.evaluate(
        async ({ name, conditionId, conditionName, grantName }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as PackWindow;
            await w.game.packs.get(`world.${name}`)?.deleteCompendium();
            const pack = await w.CompendiumCollection.createCompendium({
                name,
                label: 'E2E 811 Module Content',
                type: 'Item',
                flags: { 'wh40k-rpg': { line: 'dh2', category: 'conditions', homebrew: false } },
            });
            const condition = await w.Item.create(
                { name: conditionName, type: 'condition', system: { identifier: conditionId, nature: 'harmful' } },
                { pack: pack.collection },
            );
            const grant = await w.Item.create({ name: grantName, type: 'weapon', system: { grantedByDefault: true } }, { pack: pack.collection });
            if (condition === null || grant === null) throw new Error('pack documents were not created');
            return { pack: pack.collection, condition: condition.id, grant: grant.id };
        },
        { name: PACK_NAME, conditionId: CONDITION_ID, conditionName: CONDITION_NAME, grantName: GRANT_NAME },
    );
}

async function deleteContentPack(page: Page): Promise<void> {
    await page.evaluate(async (name) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const w = globalThis as unknown as PackWindow;
        await w.game.packs.get(`world.${name}`)?.deleteCompendium();
    }, PACK_NAME);
}

/** What the system read from the pack after `ready`. */
interface Loaded {
    packageName: string;
    status: string | null;
    names: string[];
}

interface LoadedWindow {
    CONFIG: { statusEffects: Array<{ id: string; name: string }> };
    Handlebars: { helpers: Record<string, (uuid: string) => string> };
    game: { packs: { get: (id: string) => WorldPack | undefined } };
}

async function readLoaded(page: Page, ids: PackIds): Promise<Loaded> {
    return page.evaluate(
        ({ packIds, conditionId }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as LoadedWindow;
            const pack = w.game.packs.get(packIds.pack);
            const uuidName = new Map(Object.entries(w.Handlebars.helpers)).get('uuid-name');
            if (pack === undefined || uuidName === undefined) throw new Error('pack or uuid-name helper missing');
            return {
                packageName: pack.metadata.packageName,
                status: w.CONFIG.statusEffects.find((row) => row.id === conditionId)?.name ?? null,
                names: [packIds.condition, packIds.grant].map((id) => uuidName(`Compendium.${packIds.pack}.Item.${id}`)),
            };
        },
        { packIds: ids, conditionId: CONDITION_ID },
    );
}

interface ProbeNpc {
    items: { contents: Array<{ name: string }> };
    statuses: Set<string>;
    toggleStatusEffect: (id: string, options: { active: boolean }) => Promise<object | undefined>;
}

interface NpcWindow {
    game: { actors: { get: (id: string) => ProbeNpc | undefined } };
}

test.describe.serial('content packs from another package (Tier B, #811)', () => {
    test.setTimeout(scaledMs(240_000));

    test.afterEach(async ({ page }) => {
        await cleanupProbes(page);
        await deleteContentPack(page);
    });

    test('a flagged pack outside the system supplies conditions, default grants and names', async ({ page }) => {
        await joinOrSkip(page);
        const ids = await createContentPack(page);

        // The loaders read the world's packs at `ready`.
        await page.reload();
        await joinOrSkip(page);

        const loaded = await readLoaded(page, ids);
        expect(loaded.packageName).not.toBe('wh40k-rpg');
        expect(loaded.status).toBe(CONDITION_NAME);
        expect(loaded.names).toEqual([CONDITION_NAME, GRANT_NAME]);

        const { actorId, sheetId } = await openProbeSheet(page, { name: 'Module Content NPC', type: 'dh2-npc', system: { gameSystem: 'dh2' } }, 'combat');
        await expect
            .poll(async () =>
                page.evaluate((id) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                    const actor = (globalThis as unknown as NpcWindow).game.actors.get(id);
                    return actor?.items.contents.map((item) => item.name) ?? [];
                }, actorId),
            )
            .toContain(GRANT_NAME);

        const statuses = await page.evaluate(
            async ({ id, conditionId }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const actor = (globalThis as unknown as NpcWindow).game.actors.get(id);
                if (actor === undefined) throw new Error(`actor ${id} missing`);
                await actor.toggleStatusEffect(conditionId, { active: true });
                return [...actor.statuses];
            },
            { id: actorId, conditionId: CONDITION_ID },
        );
        expect(statuses).toContain(CONDITION_ID);

        await showSheetTab(page, actorId, 'combat');
        const sheet = page.locator(`#${sheetId}`);
        await expect(sheet.getByText(CONDITION_NAME)).toBeVisible();
        await clearScreenOverlays(page, sheetId);
        await snap(page, 'module-pack-condition', { selector: `#${sheetId}` });

        // The granted weapon sits below the armour panel; bring its row into view.
        const grant = sheet.getByText(GRANT_NAME).first();
        await grant.scrollIntoViewIfNeeded();
        await expect(grant).toBeVisible();
        await snap(page, 'module-pack-default-grant', { selector: `#${sheetId}` });
        recordCoverage('sheet.render', 'actor.modulePackContent');
    });
});
