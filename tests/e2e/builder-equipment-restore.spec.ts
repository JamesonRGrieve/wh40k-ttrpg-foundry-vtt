import type { Page } from '@playwright/test';
import { closeWindow, createActor, deleteDocuments } from './combat-resolution-flow';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: the Origin Path Builder shows the equipment picked before when it is opened
 * again. The picks were stored under their compendium UUIDs, and Foundry reads a dot in
 * a key as nesting, so the builder came back with one unnamed pick instead of the
 * player's. A character saved that way by an earlier release gets its picks back too.
 */

const BUILDER_URL = '/systems/wh40k-rpg/module/applications/character-creation/origin-path-builder.js';

interface Pick {
    uuid: string;
    name?: string;
}
interface Builder {
    id: string;
    showEquipment: boolean;
    showCharacteristics: boolean;
    equipmentSelections: Map<string, Pick>;
    _influenceRolled: number;
    _persistBuilderFlagState: () => Promise<void>;
    render: (options: object) => Promise<object>;
}
interface FlaggedActor {
    unsetFlag: (scope: string, key: string) => Promise<object>;
    setFlag: (scope: string, key: string, value: object) => Promise<object>;
}
interface BuilderWindow {
    game: { actors: { get: (id: string) => FlaggedActor | undefined } };
    foundry: { applications: { instances: Map<string, Builder> } };
}

/** Open a new builder on its Equip Acolyte step; returns its element id. */
async function openEquipStep(page: Page, actorId: string): Promise<string> {
    return page.evaluate(
        async ({ id, url }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const actor = (globalThis as unknown as BuilderWindow).game.actors.get(id);
            if (actor === undefined) throw new Error('probe actor missing');
            const mod = (await import(/* @vite-ignore */ url)) as { default: new (a: object, o: object) => Builder };
            const builder = new mod.default(actor, {});
            if (builder._influenceRolled === 0) builder._influenceRolled = 35;
            builder.showCharacteristics = false;
            builder.showEquipment = true;
            await builder.render({ force: true });
            return builder.id;
        },
        { id: actorId, url: BUILDER_URL },
    );
}

/** The picks the open builder holds, by UUID. */
async function heldPicks(page: Page, builderId: string): Promise<string[]> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: see above
        const builder = (globalThis as unknown as BuilderWindow).foundry.applications.instances.get(id);
        return [...(builder?.equipmentSelections.keys() ?? [])].sort();
    }, builderId);
}

test.describe.serial('Equipment picks in a re-opened builder (Tier B)', () => {
    test.setTimeout(scaledMs(180_000));

    test('are the ones picked before, including those an earlier release stored', async ({ page }) => {
        await joinOrSkip(page);
        const actor = await createActor(page, { data: { name: 'e2e Equipped Acolyte', type: 'dh2-character', system: { gameSystem: 'dh2' } } });
        try {
            const first = await openEquipStep(page, actor.id);
            const rows = page.locator(`#${first} [data-wh40k-hook="equip-row"]`);
            const picked: string[] = [];
            for (const index of [0, 1]) {
                // eslint-disable-next-line no-await-in-loop -- each pick redraws the table the next one clicks
                picked.push((await rows.nth(index).getAttribute('data-uuid')) ?? '');
                // eslint-disable-next-line no-await-in-loop -- see above
                await rows.nth(index).locator('td').nth(2).click();
                // eslint-disable-next-line no-await-in-loop -- see above
                await expect(rows.nth(index).locator('input')).toBeChecked();
            }
            picked.sort();
            expect(await heldPicks(page, first)).toEqual(picked);
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: see above
                await (globalThis as unknown as BuilderWindow).foundry.applications.instances.get(id)?._persistBuilderFlagState();
            }, first);
            await closeWindow(page, first);

            const second = await openEquipStep(page, actor.id);
            expect(await heldPicks(page, second)).toEqual(picked);
            await expect(page.locator(`#${second} [data-wh40k-hook="equip-row"] input:checked`)).toHaveCount(2);
            await clearScreenOverlays(page, second);
            await snap(page, 'builder-equipment-picks-restored', { selector: `#${second}` });
            await closeWindow(page, second);

            // The way 0.1.0 to 0.4.0 stored them: a map keyed by UUID, which Foundry nests.
            await page.evaluate(
                async ({ id, uuids }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: see above
                    const stored = (globalThis as unknown as BuilderWindow).game.actors.get(id);
                    await stored?.unsetFlag('wh40k-rpg', 'originPathBuilderState');
                    await stored?.setFlag('wh40k-rpg', 'originPathBuilderState', {
                        equipmentSelections: Object.fromEntries(uuids.map((uuid) => [uuid, { uuid, name: 'Stored before', type: 'gear' }])),
                    });
                },
                { id: actor.id, uuids: picked },
            );
            const third = await openEquipStep(page, actor.id);
            expect(await heldPicks(page, third)).toEqual(picked);
            await closeWindow(page, third);
        } finally {
            await deleteDocuments(page, { actors: [actor.id] });
        }
    });
});
