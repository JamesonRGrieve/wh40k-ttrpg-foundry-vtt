import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { createProbeActor, deleteProbeActors, openProbeSheet } from './lib/sheet-probe';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: In-Game Record Creation and Freeform Item Editing (operator, 2026-11-28).
 *
 * - With In-Game Record Creation on, a "+" beside a record list's heading creates a blank
 *   record of that type on the character and opens it; the equipment list's "+" asks
 *   which kind of item; the origin path builder's step heading makes a custom origin for
 *   that step. Off (the default), no "+" shows.
 * - Freeform Item Editing gates editing a character's own equipment (ammunition here):
 *   off, its sheet stays read-only; on, it enters edit mode.
 *
 * Each flow records under `record-creation.flow`. Keys MUST match
 * RECORD_CREATION_FLOWS in scripts/e2e-coverage.mjs.
 */

const RECORD_CREATION_FLOWS = ['plus-hidden-when-off', 'talent-created', 'equipment-asks-type', 'builder-custom-origin', 'owned-equipment-gated'] as const;
type FlowName = (typeof RECORD_CREATION_FLOWS)[number];

const STEP = { timeout: scaledMs(30_000) };

interface SettingsWindow {
    game: { settings: { get: (scope: string, key: string) => boolean; set: (scope: string, key: string, value: boolean) => Promise<boolean> } };
}

async function setSetting(page: import('@playwright/test').Page, key: string, value: boolean): Promise<void> {
    await page.evaluate(
        async ({ k, v }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as SettingsWindow;
            await g.game.settings.set('wh40k-rpg', k, v);
        },
        { k: key, v: value },
    );
}

/** The actor's item names of `type`. */
async function itemsOfType(page: import('@playwright/test').Page, actorId: string, type: string): Promise<string[]> {
    return page.evaluate(
        ({ id, t }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { actors: { get: (i: string) => { items: { contents: Array<{ type: string; name: string }> } } | undefined } };
            };
            return (g.game.actors.get(id)?.items.contents ?? []).filter((item) => item.type === t).map((item) => item.name);
        },
        { id: actorId, t: type },
    );
}

test.describe.serial('In-Game Record Creation and Freeform Item Editing (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test('the "+" creates records on the sheet and in the builder, and owned equipment is gated', async ({ page }) => {
        await joinOrSkip(page);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        const actorId = await createProbeActor(page, { name: 'e2e record creation', type: 'dh2-character', system: { gameSystem: 'dh2' } });
        if (actorId === null) throw new Error('the character was not created');
        try {
            // --- Off (the default): no "+" anywhere on the sheet -----------------------------
            await setSetting(page, 'in-game-record-creation', false);
            const offSheet = await openProbeSheet(page, actorId, { tab: 'talents' });
            if (offSheet === null) throw new Error('the character sheet did not open');
            const offCount = await page.locator(`#${offSheet.appId} [data-create-custom]`).count();
            results.push({ name: 'plus-hidden-when-off', ok: offCount === 0, detail: `${offCount} "+" buttons with the setting off` });

            // --- On: the Talents "+" creates a talent and opens it ----------------------------
            await setSetting(page, 'in-game-record-creation', true);
            const sheet = await openProbeSheet(page, actorId, { tab: 'talents' });
            if (sheet === null) throw new Error('the character sheet did not reopen');
            const talentPlus = page.locator(`#${sheet.appId} [data-create-custom="talent"]`).first();
            await talentPlus.scrollIntoViewIfNeeded();
            await snap(page, 'record-creation-talents-plus', { selector: `#${sheet.appId}`, keepWindow: sheet.appId });
            await talentPlus.click(STEP);
            await expect.poll(async () => (await itemsOfType(page, actorId, 'talent')).length, STEP).toBe(1);
            const talentSheetOpen = await page.locator('.application.sheet.item').count();
            results.push({
                name: 'talent-created',
                ok: talentSheetOpen > 0,
                detail: `talents ${JSON.stringify(await itemsOfType(page, actorId, 'talent'))}; item sheets open ${talentSheetOpen}`,
            });

            // --- The equipment "+" asks which kind, and makes that kind -----------------------
            const equip = await openProbeSheet(page, actorId, { tab: 'equipment' });
            if (equip === null) throw new Error('the equipment tab did not open');
            await page.locator(`#${equip.appId} [data-create-custom^="weapon,"]`).first().click(STEP);
            const select = page.locator('dialog select[name="itemType"], .application.dialog select[name="itemType"]').first();
            await select.waitFor({ state: 'visible', ...STEP });
            await snap(page, 'record-creation-equipment-type-prompt', { selector: '.application.dialog', keepWindow: 'dialog' });
            await select.selectOption('ammunition');
            await page.locator('.application.dialog button[data-action="ok"]').first().click(STEP);
            await expect.poll(async () => (await itemsOfType(page, actorId, 'ammunition')).length, STEP).toBe(1);
            results.push({ name: 'equipment-asks-type', ok: true, detail: `ammunition ${JSON.stringify(await itemsOfType(page, actorId, 'ammunition'))}` });

            // --- Freeform Item Editing gates the character's own ammunition --------------------
            const gate = await page.evaluate(async (id) => {
                interface SheetLike {
                    canEdit: boolean;
                    render: (o: { force: boolean }) => Promise<void>;
                    close: () => Promise<void>;
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as SettingsWindow & {
                    game: { actors: { get: (i: string) => { items: { contents: Array<{ type: string; sheet: SheetLike }> } } | undefined } };
                };
                const ammo = g.game.actors.get(id)?.items.contents.find((item) => item.type === 'ammunition');
                if (ammo === undefined) return null;
                await g.game.settings.set('wh40k-rpg', 'freeform-items', false);
                const locked = ammo.sheet.canEdit;
                await g.game.settings.set('wh40k-rpg', 'freeform-items', true);
                const open = ammo.sheet.canEdit;
                await g.game.settings.set('wh40k-rpg', 'freeform-items', false);
                return { locked, open };
            }, actorId);
            results.push({ name: 'owned-equipment-gated', ok: gate?.locked === false && gate.open, detail: JSON.stringify(gate) });

            // --- The builder's step heading makes a custom origin for that step ----------------
            const origin = await page.evaluate(async (id) => {
                interface BuilderLike {
                    id: string;
                    rendered: boolean;
                    render: (o: { force: boolean }) => Promise<void>;
                    close: () => Promise<void>;
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: {
                        actors: { get: (i: string) => object | undefined };
                        items: {
                            filter: (
                                fn: (i: { type: string; name: string; system: { step?: string } }) => boolean,
                            ) => Array<{ id: string; name: string; system: { step?: string } }>;
                        };
                        wh40k: { OriginPathBuilder: new (actor: object) => BuilderLike };
                    };
                };
                const actor = g.game.actors.get(id);
                if (actor === undefined) return null;
                const before = g.game.items.filter((i) => i.type === 'originPath').length;
                const builder = new g.game.wh40k.OriginPathBuilder(actor);
                await builder.render({ force: true });
                await globalThis.wh40kE2E.waitFor(() => builder.rendered, 'builder render', 10_000);
                await globalThis.wh40kE2E.settle(600);
                return { appId: builder.id, before };
            }, actorId);
            if (origin === null) throw new Error('the builder did not open');
            const originPlus = page.locator(`#${origin.appId} [data-action="createCustomOrigin"]`).first();
            await originPlus.waitFor({ state: 'visible', ...STEP });
            await snap(page, 'record-creation-builder-plus', { selector: `#${origin.appId}`, keepWindow: origin.appId });
            await originPlus.click(STEP);
            const created = await page.evaluate(async (before) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: {
                        items: {
                            filter: (fn: (i: { type: string }) => boolean) => Array<{ id: string; system: { step?: string }; delete: () => Promise<object> }>;
                        };
                    };
                };
                await globalThis.wh40kE2E.waitFor(() => g.game.items.filter((i) => i.type === 'originPath').length > before, 'custom origin', 10_000);
                const origins = g.game.items.filter((i) => i.type === 'originPath');
                const made = origins.at(-1);
                const step = made?.system.step ?? '';
                await made?.delete();
                return { count: origins.length, step };
            }, origin.before);
            results.push({
                name: 'builder-custom-origin',
                ok: created.count === origin.before + 1 && created.step === 'homeWorld',
                detail: JSON.stringify(created),
            });
        } finally {
            await setSetting(page, 'in-game-record-creation', false);
            await deleteProbeActors(page, [actorId]);
        }

        const failures: string[] = [];
        for (const flow of RECORD_CREATION_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('record-creation.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
