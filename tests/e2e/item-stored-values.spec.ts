import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { cleanupProbes, messageIds, openProbeSheet, readActorSystem, showSheetTab, snapElement, snapMessage, waitForMessage } from './occult-sheet-flow';

/**
 * Tier B: three read-outs that named fields no item stores. The force field header
 * shows the overload band the protection roll uses, and no input edits a threshold
 * that is never saved. A ship component's chat card shows its hull, power, space and
 * Ship Points. Gear grants its extra Reactions only while it is equipped. And one
 * stored value no sheet could change: a vehicle's or a ship's type.
 */

interface ProbeItem {
    id: string;
    name: string;
    sheet: { id: string; render: (options: { force: boolean }) => Promise<object> };
    sendToChat: () => Promise<object | null>;
    update: (data: object) => Promise<object>;
}
interface ProbeActor {
    id: string;
    items: { contents: ProbeItem[] };
    getTokenDocument: (data: object) => Promise<{ toObject: () => object }>;
}
interface EmbedParent {
    id: string;
    createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>>;
    delete: () => Promise<object>;
}
interface ProbeScene extends EmbedParent {
    view: () => Promise<object>;
}
interface ProbeWindow {
    canvas: { ready: boolean; scene: { id: string } | null };
    game: {
        actors: { get: (id: string) => ProbeActor | undefined };
        combats: { get: (id: string) => EmbedParent | undefined };
        scenes: { get: (id: string) => EmbedParent | undefined };
    };
    Scene: { create: (data: object) => Promise<ProbeScene> };
    Combat: { create: (data: object) => Promise<EmbedParent & { startCombat: () => Promise<object> }> };
}

/** The Evasion Reactions the actor has left, as the Evasion flow gates on them. */
async function evasionReactions(page: Page, actorId: string): Promise<number | null> {
    return page.evaluate(async (id) => {
        const moduleUrl = '/systems/wh40k-rpg/module/rolls/evasion-flow.js';
        const flow = (await import(/* @vite-ignore */ moduleUrl)) as {
            evasionGateFor: (actor: object) => { reactionRemaining: number | null };
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const actor = (globalThis as unknown as ProbeWindow).game.actors.get(id);
        if (actor === undefined) throw new Error(`actor ${id} missing`);
        return flow.evasionGateFor(actor).reactionRemaining;
    }, actorId);
}

test.describe.serial('sheets and cards use the stored values', () => {
    let before: string[] = [];

    test.beforeEach(async ({ page }) => {
        await joinOrSkip(page);
        before = await messageIds(page);
    });

    test.afterEach(async ({ page }) => {
        await cleanupProbes(page, before);
    });

    test('the force field sheet shows the overload band and has no unstored threshold', async ({ page }) => {
        const { actorId } = await openProbeSheet(page, {
            name: 'Field Bearer',
            type: 'dh2-character',
            system: { gameSystem: 'dh2' },
            items: [{ name: 'Probe Field', type: 'forceField', system: { protectionRating: 30, overloadMin: 1, overloadMax: 15 } }],
        });
        const sheetId = await page.evaluate(async (id) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const field = (globalThis as unknown as ProbeWindow).game.actors.get(id)?.items.contents.find((i) => i.name === 'Probe Field');
            if (field === undefined) throw new Error('probe field missing');
            await field.sheet.render({ force: true });
            return field.sheet.id;
        }, actorId);
        const sheet = page.locator(`#${sheetId}`);
        await expect(sheet.getByText('1–15', { exact: true })).toBeVisible();
        await expect(sheet.locator('[name="system.overloadThreshold"]')).toHaveCount(0);
        await snapElement(page, 'force-field-sheet-overload-band', `#${sheetId}`, sheetId);
    });

    test('a ship component card shows its hull, power, space and Ship Points', async ({ page }) => {
        const { actorId } = await openProbeSheet(
            page,
            {
                name: 'Card Ship',
                type: 'rt-voidcraft',
                system: { gameSystem: 'rt' },
                items: [
                    {
                        name: 'Probe Drive',
                        type: 'shipComponent',
                        system: { componentType: 'plasmaDrive', hullType: ['raider', 'frigate'], power: { used: 0, generated: 35 }, space: 8, shipPoints: 2 },
                    },
                ],
            },
            'components',
        );
        await page.evaluate(async (id) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const drive = (globalThis as unknown as ProbeWindow).game.actors.get(id)?.items.contents.find((i) => i.name === 'Probe Drive');
            if (drive === undefined) throw new Error('probe component missing');
            await drive.sendToChat();
        }, actorId);
        const message = await waitForMessage(page, before, 'Probe Drive');
        const card = page.locator(`#sidebar .chat-log .message[data-message-id="${message.id}"]`);
        for (const value of ['Raider, Frigate', '+35', '8', '2']) await expect(card.getByText(value, { exact: true }), value).toHaveCount(1);
        await snapMessage(page, 'ship-component-card-stats', message.id);
    });

    for (const { type, line, tab } of [
        { type: 'dh2-terracraft', line: 'dh2', tab: 'overview' },
        { type: 'rt-voidcraft', line: 'rt', tab: 'stats' },
    ]) {
        test(`the ${type} sheet changes its vehicle type`, async ({ page }) => {
            const { actorId, sheetId } = await openProbeSheet(page, { name: 'Typed Craft', type, system: { gameSystem: line } }, tab);
            const select = page.locator(`#${sheetId} select[name="system.type"]`);
            await expect(select).toHaveValue('vehicle');
            await select.selectOption({ label: 'Skimmer' });
            await expect.poll(async () => readActorSystem(page, actorId, 'type')).toBe('skimmer');
            await expect(select).toHaveValue('skimmer');
            await select.scrollIntoViewIfNeeded();
            await snapElement(page, `${type}-vehicle-type`, `#${sheetId}`, sheetId);
        });
    }

    test('gear grants its extra Reaction only while equipped', async ({ page }) => {
        const { actorId, sheetId } = await openProbeSheet(page, {
            name: 'Clone Bearer',
            type: 'dh2-character',
            system: { gameSystem: 'dh2' },
            items: [
                {
                    name: 'Probe Projector',
                    type: 'gear',
                    system: {
                        state: { equipped: false },
                        modifiers: { dynamicModifiers: [{ target: 'additionalReactions', targetKey: 'evasion', value: 1 }] },
                    },
                },
            ],
        });
        const ids = await page.evaluate(async (id) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as ProbeWindow;
            const actor = w.game.actors.get(id);
            if (actor === undefined) throw new Error(`actor ${id} missing`);
            const scene = await w.Scene.create({ name: 'Equipped Reaction Probe', width: 800, height: 800 });
            const tokens = await scene.createEmbeddedDocuments('Token', [(await actor.getTokenDocument({ x: 200, y: 200, actorLink: true })).toObject()]);
            const combat = await w.Combat.create({ scene: scene.id, active: true });
            await combat.createEmbeddedDocuments(
                'Combatant',
                tokens.map((token) => ({ tokenId: token.id, sceneId: scene.id })),
            );
            await combat.startCombat();
            // Foundry refreshes the token of an actor whose items change, and throws while
            // its scene is still being drawn: change nothing until it is on screen.
            await scene.view();
            const { waitFor, scaledMs } = globalThis.wh40kE2E;
            await waitFor(() => w.canvas.ready && w.canvas.scene?.id === scene.id, 'probe scene drawn', scaledMs(20_000));
            return { sceneId: scene.id, combatId: combat.id };
        }, actorId);
        try {
            const row = page.locator(`#${sheetId} [data-evasion-reactions]`);
            await expect.poll(async () => evasionReactions(page, actorId), 'stowed: the one Reaction everyone has').toBe(1);
            await showSheetTab(page, actorId, 'combat');
            await expect(row).toHaveCount(0);

            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const gear = (globalThis as unknown as ProbeWindow).game.actors.get(id)?.items.contents.find((i) => i.name === 'Probe Projector');
                await gear?.update({ 'system.state.equipped': true });
            }, actorId);
            await expect.poll(async () => evasionReactions(page, actorId), 'equipped: one more for Evasion').toBe(2);
            await showSheetTab(page, actorId, 'combat');
            await expect(row).toContainText('2');
            await snapElement(page, 'reaction-gear-equipped', `#${sheetId}`, sheetId);
        } finally {
            await page.evaluate(async ({ sceneId, combatId }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const w = globalThis as unknown as ProbeWindow;
                await w.game.combats.get(combatId)?.delete();
                await w.game.scenes.get(sceneId)?.delete();
            }, ids);
        }
    });
});
