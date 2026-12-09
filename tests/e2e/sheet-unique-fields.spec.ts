/**
 * Every item and actor sheet edits each stored field through ONE control (Tier B).
 *
 * The shared schema sections (f749baaa0, 5be190577) list stored fields a sheet's
 * template lacks. Where a type's own layout or template already edited one, the
 * field had two controls of one name: the form submitted an array ("action,action"),
 * validation rejected the update and the whole save was lost — a navigator power,
 * a ritual, every DH2 NPC (its personality skills) and an RT character (its rank
 * override). This opens every type's sheet in edit mode and asserts no `system.`
 * field is named twice, then saves each item sheet.
 */
import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

interface SheetReport {
    readonly type: string;
    /** Each `system.` name with more than one control. */
    readonly duplicates: string[];
    /** The save's error, or null when it saved (actors: always null, their fields save on change). */
    readonly saveError: string | null;
}

/** Open each type's sheet (edit mode where the sheet has one), list its repeated field names and save it. */
async function auditSheets(page: Page, documentName: 'Item' | 'Actor'): Promise<SheetReport[]> {
    return page.evaluate(
        async (args: { documentName: 'Item' | 'Actor'; wait: number }) => {
            interface SheetLike {
                element: HTMLElement | null;
                render: (o: object) => Promise<object>;
                close: () => Promise<object>;
                submit?: () => Promise<void>;
            }
            interface DocLike {
                sheet: SheetLike | null;
                delete: () => Promise<object | undefined>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (CONFIG, Item, Actor) are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                CONFIG: Record<'Item' | 'Actor', { dataModels: Record<string, object> }>;
                Item: { create: (d: object) => Promise<DocLike | null> };
                Actor: { create: (d: object) => Promise<DocLike | null> };
                wh40kE2E: { pollUntil: (fn: () => boolean, ms?: number) => Promise<boolean>; settle: (ms: number) => Promise<void> };
            };
            const cls = args.documentName === 'Item' ? g.Item : g.Actor;
            const repeated = (root: HTMLElement): string[] => {
                const counts = new Map<string, number>();
                for (const control of root.querySelectorAll<HTMLInputElement>('input[name^="system."], select[name^="system."], textarea[name^="system."]')) {
                    // A checkbox group and a radio set share one name by design.
                    if (control.type === 'checkbox' || control.type === 'radio') continue;
                    counts.set(control.name, (counts.get(control.name) ?? 0) + 1);
                }
                return [...counts].filter(([, n]) => n > 1).map(([name]) => name);
            };
            const reports: SheetReport[] = [];
            for (const type of Object.keys(g.CONFIG[args.documentName].dataModels)) {
                const doc = await cls.create({ name: `unique-fields ${type}`, type }).catch(() => null);
                const sheet = doc?.sheet ?? null;
                if (doc === null || sheet === null) {
                    reports.push({ type, duplicates: [], saveError: 'could not create or open' });
                    continue;
                }
                let saveError: string | null = null;
                try {
                    await sheet.render({ force: true });
                    await g.wh40kE2E.pollUntil(() => sheet.element !== null, args.wait);
                    const toggle = sheet.element?.querySelector<HTMLElement>('[data-action="toggleEditMode"]') ?? null;
                    if (args.documentName === 'Actor' && toggle !== null) {
                        toggle.click();
                        await g.wh40kE2E.settle(400);
                    }
                    const root = sheet.element;
                    const duplicates = root === null ? [] : repeated(root);
                    if (args.documentName === 'Item' && sheet.submit !== undefined) {
                        await sheet.submit().catch((err: Error) => {
                            saveError = err.message.slice(0, 300);
                        });
                    }
                    reports.push({ type, duplicates, saveError });
                } finally {
                    await sheet.close().catch(() => undefined);
                    await doc.delete().catch(() => undefined);
                }
            }
            return reports;
        },
        { documentName, wait: scaledMs(10_000) },
    );
}

/** Open one sheet of `type` in edit mode and capture it (the formerly broken sheets). */
async function captureSheet(page: Page, documentName: 'Item' | 'Actor', type: string, label: string): Promise<void> {
    const sheetId = await page.evaluate(
        async (args: { documentName: 'Item' | 'Actor'; type: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (Item, Actor) are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Record<
                'Item' | 'Actor',
                { create: (d: object) => Promise<{ sheet: { id: string; render: (o: object) => Promise<object> } } | null> }
            >;
            const doc = await g[args.documentName].create({ name: `unique-fields ${args.type}`, type: args.type });
            if (doc === null) return null;
            await doc.sheet.render({ force: true });
            return doc.sheet.id;
        },
        { documentName, type },
    );
    expect(sheetId, `${type} sheet opened`).not.toBeNull();
    const sheet = page.locator(`#${sheetId ?? ''}`);
    await sheet.waitFor({ timeout: scaledMs(15_000) });
    const toggle = sheet.locator('[data-action="toggleEditMode"]').first();
    if (documentName === 'Actor' && (await toggle.count()) > 0) await toggle.click();
    await snap(page, label, { selector: `#${sheetId ?? ''}` });
}

/**
 * Turn a nullable group's switch on in a new `type` item's sheet: the group is stored,
 * its fields render after the switch, one control each; then off again. The duplicate-row
 * pass once read the switch as a field and dropped every field of a group switched on.
 * Returns the faults found, empty when the switch works.
 */
async function exerciseSwitch(page: Page, type: string, path: string, label: string): Promise<string[]> {
    const ids = await page.evaluate(
        async (args: { type: string; wait: number }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (Item) are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                Item: {
                    create: (d: object) => Promise<{ id: string; sheet: { id: string; rendered: boolean; render: (o: object) => Promise<object> } } | null>;
                };
                wh40kE2E: { pollUntil: (fn: () => boolean, ms?: number) => Promise<boolean> };
            };
            const item = await g.Item.create({ name: `unique-fields switch ${args.type}`, type: args.type });
            if (item === null) return null;
            await item.sheet.render({ force: true });
            await g.wh40kE2E.pollUntil(() => item.sheet.rendered, args.wait);
            return { itemId: item.id, sheetId: item.sheet.id };
        },
        { type, wait: scaledMs(10_000) },
    );
    if (ids === null) return [`${type}: could not create the item`];
    const stored = async (): Promise<string> =>
        page.evaluate(
            (args: { itemId: string; path: string }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (game, foundry.utils) are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { items: { get: (id: string) => object | undefined } };
                    foundry: { utils: { getProperty: (o: object, p: string) => object | null | undefined } };
                };
                const item = g.game.items.get(args.itemId);
                return item === undefined ? 'missing' : JSON.stringify(g.foundry.utils.getProperty(item, args.path) ?? null);
            },
            { itemId: ids.itemId, path },
        );
    const sheet = page.locator(`#${ids.sheetId}`);
    const faults: string[] = [];
    // Every action is bounded, so a switch that cannot be reached fails this flow instead of the whole test's timeout.
    const act = { timeout: scaledMs(15_000) };
    try {
        await sheet.locator('.window-header .mode-slider, [data-action="toggleEditMode"]').first().click(act);
        const toggle = sheet.locator(`[data-action="toggleGroup"][data-path="${path}"]`);
        await expect(toggle).toHaveAttribute('aria-pressed', 'false', act);
        // The switch may be folded away (the weapon sheet opens with its details hidden behind
        // Show Details, and a re-render may fold them again), or sit on a tab that is not shown.
        // The tab first: Show Details is a toggle, so it is pressed only while the switch is still hidden.
        const reveal = async (): Promise<void> => {
            const tab = await toggle.evaluate((el) => el.closest<HTMLElement>('[data-tab]')?.dataset['tab'] ?? '', undefined, act);
            if (tab !== '' && !(await toggle.isVisible())) await sheet.locator(`nav [data-tab="${tab}"]`).first().click(act);
            const showBody = sheet.locator('[data-action="toggleBody"]');
            if (!(await toggle.isVisible()) && (await showBody.count()) > 0) await showBody.first().click(act);
        };
        await reveal();
        await toggle.click(act);
        await expect.poll(stored, { timeout: scaledMs(15_000) }).not.toBe('null');
        const fields = sheet.locator(`[name^="${path}."]`);
        await expect.poll(async () => fields.count(), { timeout: scaledMs(15_000) }).toBeGreaterThan(0);
        const names = await fields.evaluateAll((els) => els.map((el) => el.getAttribute('name') ?? ''));
        const repeated = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
        if (repeated.length > 0) faults.push(`${type}: ${repeated.join(', ')} has two controls with ${path} on`);
        await expect(toggle).toHaveAttribute('aria-pressed', 'true', act);
        await reveal();
        // The capture is of the switch and the fields it brings in: scroll the switch to the top of its pane, so they are in view below it.
        await toggle.evaluate((el) => el.scrollIntoView({ block: 'start' }), undefined, act);
        await snap(page, label, { selector: `#${ids.sheetId}` });
        await toggle.click(act);
        await expect.poll(stored, { timeout: scaledMs(15_000) }).toBe('null');
        await expect(fields).toHaveCount(0, { timeout: scaledMs(15_000) });
    } catch (err) {
        faults.push(`${type}: ${path} switch: ${(err as Error).message.split('\n')[0] ?? ''} (stored ${await stored()})`);
    } finally {
        await page.evaluate(async (itemId: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (game) are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { items: { get: (id: string) => { sheet: { close: () => Promise<object> }; delete: () => Promise<object> } | undefined } };
            };
            const item = g.game.items.get(itemId);
            await item?.sheet.close();
            await item?.delete();
        }, ids.itemId);
    }
    return faults;
}

test.describe('every sheet edits each stored field through one control (Tier B)', () => {
    for (const documentName of ['Item', 'Actor'] as const) {
        test(`${documentName} sheets: no field has two controls, and each item sheet saves`, async ({ page }) => {
            test.setTimeout(scaledMs(600_000));
            await joinOrSkip(page, 'no Gamemaster option appeared in the join select within 30s');
            const reports = await auditSheets(page, documentName);
            expect(reports.length, `${documentName} types audited`).toBeGreaterThan(10);
            const faults = reports.flatMap((r) => [
                ...r.duplicates.map((name) => `${r.type}: ${name} has two controls`),
                ...(r.saveError === null ? [] : [`${r.type}: save failed: ${r.saveError}`]),
            ]);
            for (const r of reports) if (r.duplicates.length === 0 && r.saveError === null) recordCoverage('sheet-unique-fields', `${documentName}:${r.type}`);
            expect(faults, faults.join('\n')).toEqual([]);
        });
    }

    test('the sheets that lost every save now render one control per field', async ({ page }) => {
        await joinOrSkip(page, 'no Gamemaster option appeared in the join select within 30s');
        await captureSheet(page, 'Item', 'navigatorPower', 'unique-fields-navigator-power');
        await captureSheet(page, 'Item', 'ritual', 'unique-fields-ritual');
        await captureSheet(page, 'Actor', 'dh2-npc', 'unique-fields-dh2-npc-edit');
        await captureSheet(page, 'Actor', 'rt-character', 'unique-fields-rt-character-edit');
        await captureSheet(page, 'Actor', 'rt-starship', 'unique-fields-rt-starship-edit');
    });

    test("a group's switch turned on shows the group's fields, one control each, and off removes them", async ({ page }) => {
        test.setTimeout(scaledMs(180_000));
        await joinOrSkip(page, 'no Gamemaster option appeared in the join select within 30s');
        const faults = [
            ...(await exerciseSwitch(page, 'weapon', 'system.rider', 'unique-fields-weapon-rider-on')),
            ...(await exerciseSwitch(page, 'condition', 'system.tick.test', 'unique-fields-condition-tick-test-on')),
        ];
        expect(faults, faults.join('\n')).toEqual([]);
    });
});
