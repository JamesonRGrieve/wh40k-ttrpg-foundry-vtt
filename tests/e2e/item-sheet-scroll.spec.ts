/**
 * Every item sheet reaches its last field when its window is shorter than its content (Tier B, #814).
 *
 * A sheet whose body cannot scroll cuts its lower sections off: a Skill sheet's roll
 * configuration and source were out of reach unless the window was stretched taller
 * than the screen. This opens each item type's sheet, shrinks the window, scrolls the
 * last rendered form control into view and asserts it then lies inside the window.
 */
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/** A window this short leaves every item sheet's content taller than its body. */
const SHORT_HEIGHT = 360;

interface ScrollReport {
    readonly type: string;
    /** Why the last field could not be reached, or null when it could. */
    readonly fault: string | null;
}

test.describe.serial('item sheets scroll to their last field (Tier B, #814)', () => {
    test('every item type: in a short window, the last field scrolls into view', async ({ page }) => {
        await joinOrSkip(page);
        const reports = await page.evaluate(
            async (args: { height: number; wait: number }) => {
                interface SheetLike {
                    element: HTMLElement | null;
                    render: (o: object) => Promise<object>;
                    setPosition: (p: { height: number }) => object;
                    close: () => Promise<object>;
                }
                interface DocLike {
                    sheet: SheetLike | null;
                    delete: () => Promise<object | undefined>;
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (CONFIG, Item) are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    CONFIG: { Item: { dataModels: Record<string, object> } };
                    Item: { create: (d: object) => Promise<DocLike | null> };
                    wh40kE2E: { pollUntil: (fn: () => boolean, ms?: number) => Promise<boolean>; settle: (ms: number) => Promise<void> };
                };
                const shown = (el: Element): boolean => {
                    const box = el.getBoundingClientRect();
                    return box.width > 0 && box.height > 0;
                };
                const out: ScrollReport[] = [];
                for (const type of Object.keys(g.CONFIG.Item.dataModels)) {
                    const doc = await g.Item.create({ name: `item-scroll ${type}`, type }).catch(() => null);
                    const sheet = doc?.sheet ?? null;
                    if (doc === null || sheet === null) {
                        out.push({ type, fault: 'could not create or open' });
                        continue;
                    }
                    try {
                        await sheet.render({ force: true });
                        await g.wh40kE2E.pollUntil(() => sheet.element !== null, args.wait);
                        sheet.setPosition({ height: args.height });
                        await g.wh40kE2E.settle(300);
                        const root = sheet.element;
                        const body = root?.querySelector<HTMLElement>('.window-content') ?? null;
                        if (root === null || body === null) {
                            out.push({ type, fault: 'no window content' });
                            continue;
                        }
                        const controls = Array.from(body.querySelectorAll('input:not([type="hidden"]), select, textarea, button')).filter(shown);
                        const last = controls.at(-1);
                        if (last === undefined) {
                            out.push({ type, fault: null });
                            continue;
                        }
                        last.scrollIntoView({ block: 'end' });
                        await g.wh40kE2E.settle(150);
                        const view = body.getBoundingClientRect();
                        const box = last.getBoundingClientRect();
                        const inside = box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
                        out.push({
                            type,
                            fault: inside ? null : `last field ends at ${Math.round(box.bottom)}px, window body ends at ${Math.round(view.bottom)}px`,
                        });
                    } finally {
                        await sheet.close().catch(() => undefined);
                        await doc.delete().catch(() => undefined);
                    }
                }
                return out;
            },
            { height: SHORT_HEIGHT, wait: scaledMs(10_000) },
        );
        for (const r of reports) if (r.fault === null) recordCoverage('item-sheet-scroll', `Item:${r.type}`);
        const faults = reports.filter((r) => r.fault !== null).map((r) => `${r.type}: ${r.fault ?? ''}`);
        expect(reports.length, 'item types checked').toBeGreaterThan(0);
        expect(faults, 'item sheets whose last field cannot be scrolled into view').toEqual([]);
    });

    test('a Skill sheet in a short window, scrolled to its end', async ({ page }) => {
        await joinOrSkip(page);
        const ids = await page.evaluate(
            async (args: { height: number; wait: number }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (Item) are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    Item: {
                        create: (d: object) => Promise<{
                            id: string;
                            sheet: {
                                id: string;
                                element: HTMLElement | null;
                                render: (o: object) => Promise<object>;
                                setPosition: (p: { height: number }) => object;
                            };
                        } | null>;
                    };
                    wh40kE2E: { pollUntil: (fn: () => boolean, ms?: number) => Promise<boolean>; settle: (ms: number) => Promise<void> };
                };
                const item = await g.Item.create({ name: 'item-scroll skill capture', type: 'skill' });
                if (item === null) return null;
                await item.sheet.render({ force: true });
                await g.wh40kE2E.pollUntil(() => item.sheet.element !== null, args.wait);
                item.sheet.setPosition({ height: args.height });
                await g.wh40kE2E.settle(300);
                const controls = Array.from(
                    item.sheet.element?.querySelectorAll('.window-content input:not([type="hidden"]), .window-content select, .window-content textarea') ?? [],
                );
                controls.at(-1)?.scrollIntoView({ block: 'end' });
                await g.wh40kE2E.settle(150);
                return { itemId: item.id, sheetId: item.sheet.id };
            },
            { height: SHORT_HEIGHT, wait: scaledMs(10_000) },
        );
        expect(ids, 'skill sheet opened').not.toBeNull();
        try {
            await snap(page, 'item-sheet-scroll-skill-end', { selector: `#${ids?.sheetId ?? ''}` });
        } finally {
            await page.evaluate(async (itemId: string) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals (game) are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { items: { get: (id: string) => { sheet: { close: () => Promise<object> }; delete: () => Promise<object> } | undefined } };
                };
                const item = g.game.items.get(itemId);
                await item?.sheet.close();
                await item?.delete();
            }, ids?.itemId ?? '');
        }
    });
});
