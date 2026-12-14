import type { Locator, Page } from '@playwright/test';
import {
    awaitCard,
    cardHtml,
    clickInCard,
    closeWindow,
    createActor,
    deleteDocuments,
    messageIds,
    openActorSheet,
    prepareStage,
    snapCard,
    stageScene,
    startCombat,
    viewScene,
} from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B — drop what is in hand, and draw as a Half Action (#778).
 *
 * A DH2 gunner holds an autogun (30 rounds loaded) with a laspistol holstered, in an
 * encounter where it acts first. From the Combat tab and the token HUD:
 *
 *   1. The Combat tab offers "Drop held" in the arsenal header and on the held row.
 *   2. Drop held: the autogun lands in a pile at the token's feet, still loaded and out
 *      of hand; a Free Action is spent and the card offers Undo.
 *   3. Undo: the autogun is back in hand with its rounds, the Free Action is refunded,
 *      the emptied pile is gone and the card says the drop is undone.
 *   4. Draw/Stow: stowing the autogun and drawing the laspistol each spend a Half Action.
 *   5. The token HUD carries "Drop held"; pressing it drops the laspistol.
 *
 * Each flow records a `held-drop.flow` coverage key.
 */

const HELD_DROP_FLOWS = ['sheet-controls', 'drop', 'undo', 'ready-half', 'token-hud'] as const;

const AUTOGUN_UUID = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'r5S6t7U8v9W0x1Y2');

const LASPISTOL = {
    name: 'Laspistol',
    type: 'weapon',
    img: 'icons/svg/sword.svg',
    system: { class: 'pistol', twoHanded: false, state: { equipped: false } },
};

interface Spent {
    free: number;
    half: number;
}

interface HeldState {
    /** The gunner's weapons: name → [equipped, rounds loaded]. */
    weapons: Record<string, [boolean, number]>;
    /** Every scene token's pile contents that still carry this drop's weapons: weapon name → [equipped, rounds]. */
    piled: Record<string, [boolean, number]>;
    /** How many loot tokens stand on the scene. */
    pileTokens: number;
    spent: Spent;
}

/** The gunner's hand, the scene's piles and its action budget this turn. */
async function heldState(page: Page, actorId: string): Promise<HeldState> {
    return page.evaluate((id): HeldState => {
        interface ItemLike {
            name: string;
            type: string;
            system: { state?: { equipped?: boolean }; clip?: { value?: number } };
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (game, canvas) have no browser-side types
        const g = globalThis as unknown as {
            game: {
                actors: { get: (i: string) => { items: ItemLike[] } | undefined };
                combat: { combatants: Array<{ actorId: string; getFlag: (s: string, k: string) => Partial<Spent> | undefined }> } | null;
            };
            canvas: { scene: { tokens: Array<{ actor: { type: string; items: ItemLike[] } | null }> } };
        };
        const entry = (item: ItemLike): [string, [boolean, number]] => [item.name, [item.system.state?.equipped === true, item.system.clip?.value ?? 0]];
        const weapons = Object.fromEntries((g.game.actors.get(id)?.items ?? []).filter((i) => i.type === 'weapon').map(entry));
        const piles = g.canvas.scene.tokens.filter((t) => t.actor?.type === 'loot');
        const piled = Object.fromEntries(piles.flatMap((t) => (t.actor?.items ?? []).filter((i) => i.type === 'weapon').map(entry)));
        const flag = g.game.combat?.combatants.find((c) => c.actorId === id)?.getFlag('wh40k-rpg', 'actionsSpentThisTurn');
        return { weapons, piled, pileTokens: piles.length, spent: { free: flag?.free ?? 0, half: flag?.half ?? 0 } };
    }, actorId);
}

/** The world actors behind the viewed scene's loot tokens. */
async function pileActorIds(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
        const g = globalThis as unknown as { canvas: { scene: { tokens: Array<{ actorId: string | null; actor: { type: string } | null }> } | null } };
        // scene.tokens is a Foundry Collection (a Map), which has no flatMap.
        return Array.from(g.canvas.scene?.tokens ?? []).flatMap((t) => (t.actor?.type === 'loot' && t.actorId !== null ? [t.actorId] : []));
    });
}

/** The Combat tab's arsenal: the weapons panel with the draw/stow buttons. */
function arsenalOf(page: Page, sheetId: string): Locator {
    return page.locator(`#${sheetId} .wh40k-panel[data-accepts="weapon"]`, { has: page.locator('[data-action="toggleEquip"]') }).first();
}

/**
 * Draw or stow a weapon from its arsenal row. A held weapon also shows an Unequip button in the
 * Combat tab's equipped list (the same action), so the click is scoped to the arsenal.
 */
async function toggleInArsenal(page: Page, sheetId: string, itemId: string): Promise<void> {
    await arsenalOf(page, sheetId).locator(`[data-action="toggleEquip"][data-item-id="${itemId}"]`).click();
}

/** Capture the Combat tab's arsenal (the weapons panel), scrolled into view: it sits below the fold. */
async function snapArsenal(page: Page, label: string, sheetId: string): Promise<string | null> {
    const arsenal = arsenalOf(page, sheetId);
    await arsenal.scrollIntoViewIfNeeded();
    const box = await arsenal.boundingBox();
    if (box === null) return null;
    return snap(page, label, { clip: { x: box.x - 8, y: box.y - 8, width: box.width + 16, height: box.height + 16 } });
}

/** The id of the actor's weapon named `name` as it stands now. */
async function weaponId(page: Page, actorId: string, name: string): Promise<string> {
    return page.evaluate(
        ({ id, weapon }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { actors: { get: (i: string) => { items: Array<{ id: string; name: string }> } | undefined } } };
            const found = Array.from(g.game.actors.get(id)?.items ?? []).find((item) => item.name === weapon);
            if (found === undefined) throw new Error(`no ${weapon} on the actor`);
            return found.id;
        },
        { id: actorId, weapon: name },
    );
}

/** The names of the open item sheets for these item ids. */
async function openItemSheets(page: Page, itemIds: string[]): Promise<string[]> {
    return page.evaluate((ids) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `foundry.applications.instances` has no browser-side types
        const apps = (globalThis as unknown as { foundry: { applications: { instances: Map<string, { document?: { id: string; name: string } }> } } }).foundry
            .applications.instances;
        return Array.from(apps.values()).flatMap((app) => (app.document !== undefined && ids.includes(app.document.id) ? [app.document.name] : []));
    }, itemIds);
}

/** Click a control on the open sheet. */
async function clickOnSheet(page: Page, sheetId: string, selector: string): Promise<void> {
    await page.locator(`#${sheetId} ${selector}`).click();
}

/** Open the HUD on the actor's token; returns whether "Drop held" is on it. */
async function openHud(page: Page, actorId: string): Promise<boolean> {
    return page.evaluate(async (id) => {
        interface TokenLike {
            document: { actorId: string };
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
        const g = globalThis as unknown as {
            canvas: {
                tokens: { placeables: TokenLike[] };
                hud: { render: (force: boolean) => Promise<object>; token: { bind: (t: TokenLike) => Promise<void> } };
            };
        };
        const token = g.canvas.tokens.placeables.find((t) => t.document.actorId === id);
        if (token === undefined) throw new Error('no token for the gunner');
        // The token HUD renders into the #hud container, which Foundry renders when it draws the canvas; the headless Tier B
        // page can be without it, so render it through Foundry's own call first.
        if (document.getElementById('hud') === null) await g.canvas.hud.render(true);
        await g.canvas.hud.token.bind(token);
        await globalThis.wh40kE2E.waitFor(() => document.querySelector('#token-hud') !== null, 'the token HUD');
        return document.querySelector('#token-hud [data-action="dropHeld"]') !== null;
    }, actorId);
}

/** Crop to the token HUD. */
async function hudClip(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
    return page.evaluate(() => {
        const rects = Array.from(document.querySelectorAll<HTMLElement>('#token-hud, #token-hud *'))
            .map((el) => el.getBoundingClientRect())
            .filter((r) => r.width > 0 && r.height > 0);
        if (rects.length === 0) throw new Error('the token HUD has no visible box to capture');
        const left = Math.max(0, Math.min(...rects.map((r) => r.left)) - 12);
        const top = Math.max(0, Math.min(...rects.map((r) => r.top)) - 12);
        const right = Math.min(window.innerWidth, Math.max(...rects.map((r) => r.right)) + 12);
        const bottom = Math.min(window.innerHeight, Math.max(...rects.map((r) => r.bottom)) + 12);
        return { x: left, y: top, width: right - left, height: bottom - top };
    });
}

test.describe.serial('Drop held and Ready (Tier B, DH2)', () => {
    test('drop held → undo → stow and draw for a Half Action → drop from the HUD (#778)', async ({ page }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const gunner = await createActor(page, {
            data: { name: 'Sergeant Hale', type: 'dh2-character', img: 'icons/svg/mystery-man.svg', system: { gameSystem: 'dh2' } },
            compendiumItems: [{ uuid: AUTOGUN_UUID, equip: true, system: { clip: { value: 30 } } }],
            items: [LASPISTOL],
        });
        const foe = await createActor(page, {
            data: { name: 'Ork Boy', type: 'dh2-character', img: 'icons/svg/mystery-man.svg', system: { gameSystem: 'dh2' } },
        });
        const stage = await stageScene(page, 'Drop range', [
            { actorId: gunner.id, x: 400, y: 300 },
            { actorId: foe.id, x: 700, y: 300 },
        ]);
        const combatId = await startCombat(page, stage.sceneId, [
            { actorId: gunner.id, initiative: 20 },
            { actorId: foe.id, initiative: 10 },
        ]);
        try {
            /* ---- 1. The Combat tab's drop controls ---- */
            const sheetId = await openActorSheet(page, gunner.id, 'combat');
            const header = page.locator(`#${sheetId} [data-action="dropHeld"]:not([data-item-id])`);
            await expect(header).toBeVisible();
            await expect(page.locator(`#${sheetId} [data-action="dropHeld"][data-item-id="${gunner.items['Autogun'] ?? ''}"]`)).toBeVisible();
            await expect(
                page.locator(`#${sheetId} [data-action="dropHeld"][data-item-id="${gunner.items['Laspistol'] ?? ''}"]`),
                'a holstered weapon has no drop',
            ).toHaveCount(0);
            expect(await snapArsenal(page, 'held-drop-sheet-controls', sheetId)).not.toBeNull();
            recordCoverage('held-drop.flow', 'sheet-controls');

            /* ---- 2. Drop held ---- */
            const beforeDrop = await messageIds(page);
            await clickOnSheet(page, sheetId, '[data-action="dropHeld"]:not([data-item-id])');
            const card = await awaitCard(page, beforeDrop, 'data-held-drop-undo');
            expect(card.html).toContain('Sergeant Hale drops Autogun.');
            await expect.poll(async () => (await heldState(page, gunner.id)).piled['Autogun'], { message: 'the autogun lies in a pile' }).toEqual([false, 30]);
            const dropped = await heldState(page, gunner.id);
            expect(dropped.weapons['Autogun'], 'the autogun has left the hand').toBeUndefined();
            expect(dropped.spent, 'dropping is a Free Action').toEqual({ free: 1, half: 0 });
            expect(await snapCard(page, 'held-drop-card', card.id)).not.toBeNull();
            recordCoverage('held-drop.flow', 'drop');

            /* ---- 3. Undo ---- */
            await clickInCard(page, card.id, '[data-held-drop-undo]');
            await expect.poll(async () => cardHtml(page, card.id), { message: 'the card says the drop is undone' }).toContain('the drop is undone');
            await expect
                .poll(async () => (await heldState(page, gunner.id)).weapons['Autogun'], { message: 'the autogun is back in hand, loaded' })
                .toEqual([true, 30]);
            const undone = await heldState(page, gunner.id);
            expect(undone.piled['Autogun'], 'no pile holds the autogun').toBeUndefined();
            expect(undone.pileTokens, 'the emptied pile is cleared away').toBe(0);
            expect(undone.spent, 'the Free Action is refunded').toEqual({ free: 0, half: 0 });
            // An exact attribute match: the undone marker, data-held-drop-undone, starts with the same text.
            expect(await cardHtml(page, card.id), 'Undo is gone').not.toMatch(/data-held-drop-undo[\s>=]/);
            expect(await snapCard(page, 'held-drop-card-undone', card.id)).not.toBeNull();
            recordCoverage('held-drop.flow', 'undo');

            /* ---- 4. Stow the autogun, draw the laspistol: a Half Action each ---- */
            await openActorSheet(page, gunner.id, 'combat');
            // The undo brings the autogun back under the id it had before the drop (keepId), so macros and effect origins still find it.
            const autogunId = await weaponId(page, gunner.id, 'Autogun');
            expect(autogunId, 'the undone autogun keeps its id').toBe(gunner.items['Autogun']);
            await toggleInArsenal(page, sheetId, autogunId);
            await expect.poll(async () => (await heldState(page, gunner.id)).spent.half, { message: 'stowing spends a Half Action' }).toBe(1);
            await toggleInArsenal(page, sheetId, gunner.items['Laspistol'] ?? '');
            await expect.poll(async () => (await heldState(page, gunner.id)).spent.half, { message: 'drawing spends a Half Action' }).toBe(2);
            const ready = await heldState(page, gunner.id);
            expect(ready.weapons['Autogun'], 'the autogun is stowed, still loaded').toEqual([false, 30]);
            expect(ready.weapons['Laspistol'], 'the laspistol is drawn').toEqual([true, expect.any(Number)]);
            // The draw/stow buttons sit inside the row that opens the item: a click on one must not open the weapon too.
            expect(await openItemSheets(page, [autogunId, gunner.items['Laspistol'] ?? '']), 'no weapon sheet opened').toEqual([]);
            expect(await snapArsenal(page, 'held-drop-sheet-drawn', sheetId)).not.toBeNull();
            recordCoverage('held-drop.flow', 'ready-half');
            await closeWindow(page, sheetId);

            /* ---- 5. Drop from the token HUD ---- */
            expect(await openHud(page, gunner.id), 'the HUD carries Drop held').toBe(true);
            expect(await snap(page, 'held-drop-token-hud', { clip: await hudClip(page) })).not.toBeNull();
            const beforeHud = await messageIds(page);
            await page.locator('#token-hud [data-action="dropHeld"]').click();
            const hudCard = await awaitCard(page, beforeHud, 'data-held-drop-undo');
            expect(hudCard.html).toContain('Sergeant Hale drops Laspistol.');
            await expect
                .poll(async () => (await heldState(page, gunner.id)).piled['Laspistol'], { message: 'the laspistol lies in a pile' })
                .toEqual([false, expect.any(Number)]);
            recordCoverage('held-drop.flow', 'token-hud');
            expect(HELD_DROP_FLOWS).toHaveLength(5);
        } finally {
            // The piles the drops made are world loot actors: they go with the scene.
            const piles = await pileActorIds(page);
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { combats: [combatId], scenes: [stage.sceneId], actors: [gunner.id, foe.id, ...piles] });
        }
    });
});
