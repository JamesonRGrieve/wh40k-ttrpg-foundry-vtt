import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B: item sheets lay out their detail sections (Effect, Description, Notes,
 * Source) as one shared titled panel, item-detail-section.hbs (#686).
 *
 * The gear sheet's Description tab used bare `<h3>`s that Foundry drew as large
 * plain headings, over a raw textarea; the armour sheet used titled panels. Each
 * case opens the sheet where its sections live, checks the panels and their
 * titles, and captures them.
 */

const PREFIX = 'e2e-686';
/** The least gap between a panel's left border and its body content (the body's `tw-p-3` is 12px). */
const MIN_BODY_INSET_PX = 8;

interface Case {
    type: string;
    /** The tab holding the sections; null for the weapon sheet's single scroll. */
    tab: string | null;
    /** The section title keys, in order. */
    sections: readonly string[];
}

/** `system.notes` carries one title on every item sheet. */
const NOTES_KEY = 'WH40K.ItemSheet.Common.GmNotes';

const CASES: readonly Case[] = [
    {
        type: 'gear',
        tab: 'description',
        sections: ['WH40K.ItemSheet.Gear.MechanicalEffect', 'WH40K.Tabs.Description', NOTES_KEY, 'WH40K.Common.Source'],
    },
    { type: 'armour', tab: 'description', sections: ['WH40K.Tabs.Effect', 'WH40K.Tabs.Description', NOTES_KEY, 'WH40K.Common.Source'] },
    // The weapon also carries the schema rows its template lacks (#732), every item's acquisition note (#734)
    // and the shared sections for the stored fields its template does not edit (f749baaa0).
    {
        type: 'weapon',
        tab: null,
        sections: [
            'WH40K.ItemFields.Weapon.Sections.attack',
            'WH40K.ItemFields.Weapon.Sections.mounting',
            'WH40K.ItemFields.Physical.Sections.availability',
            'WH40K.ItemFields.Item.Sections.acquired',
            'WH40K.ItemFields.Cost.Sections.cost',
            'WH40K.ItemFields.Subtlety.Sections.subtletyAdjuster',
            'WH40K.ItemFields.Common.Sections.details',
            'WH40K.ItemFields.Common.Sections.damage',
            'WH40K.ItemFields.Common.Sections.modes',
            'WH40K.ItemFields.Common.Sections.activation',
            'WH40K.ItemFields.Common.Sections.rider',
            'WH40K.ItemFields.Common.Sections.cue',
            'WH40K.Tabs.Description',
            NOTES_KEY,
        ],
    },
    // Their Source panels were hand-built inputs until they moved onto the shared control (#229).
    { type: 'condition', tab: 'description', sections: ['WH40K.Tabs.Description', 'WH40K.Common.Source'] },
    { type: 'cybernetic', tab: 'description', sections: ['WH40K.Tabs.Description', NOTES_KEY, 'WH40K.Common.Source'] },
];

/** The Source book the probe items carry, which the shared Source control shows. */
const SOURCE_BOOK = 'Ordo Clerk Ledger';

interface ProbeApp {
    id: string;
    render: (o: { force: boolean }) => Promise<void>;
    close: () => Promise<void>;
}
interface ProbeWindow {
    Item: { create: (data: object) => Promise<{ sheet: ProbeApp } | null> };
    game: { items: { filter: (fn: (i: { name: string }) => boolean) => Array<{ sheet: ProbeApp; delete: () => Promise<void> }> } };
}

async function openSheet(page: Page, type: string): Promise<string> {
    return page.evaluate(
        async ({ itemType, name, book }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as ProbeWindow;
            const item = await w.Item.create({
                name,
                type: itemType,
                system: {
                    description: { value: '<p>Issued to the Ordo cell.</p>' },
                    notes: 'Kept by the Ordo clerk.',
                    source: { book, page: '178' },
                },
            });
            if (item === null) throw new Error('Item.create returned null');
            await item.sheet.render({ force: true });
            return item.sheet.id;
        },
        { itemType: type, name: `${PREFIX} ${type}`, book: SOURCE_BOOK },
    );
}

test.describe.serial('item detail sections share one titled panel (Tier B, #686)', () => {
    test.afterEach(async ({ page }) => {
        await page.evaluate(async (prefix) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as ProbeWindow;
            for (const item of w.game.items.filter((i) => i.name.startsWith(prefix))) {
                await item.sheet.close();
                await item.delete();
            }
        }, PREFIX);
    });

    for (const c of CASES) {
        test(`${c.type}: the detail sections are titled panels`, async ({ page }) => {
            await joinOrSkip(page);
            const appId = await openSheet(page, c.type);
            const sheet = page.locator(`#${appId}`);
            await expect(sheet).toBeVisible();
            await clearScreenOverlays(page, appId);
            // The weapon sheet keeps its sections in a body that opens collapsed.
            if (c.tab === null) await sheet.locator('[data-action="toggleBody"]').first().click();
            else await sheet.locator(`nav [data-tab="${c.tab}"]`).first().click();
            const scope = c.tab === null ? sheet : sheet.locator(`.tab[data-tab="${c.tab}"]`);
            const panels = scope.locator('[data-item-section]');
            await expect(panels.first()).toBeVisible();
            expect(await panels.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset['itemSection'] ?? ''))).toEqual([...c.sections]);
            const titles = await panels.locator('header h3').allTextContents();
            expect(titles.every((title) => title.trim() !== '' && !title.includes('WH40K.'))).toBe(true);
            // Every body's content sits inset from its panel's left border, on every sheet
            // alike (the weapon's Description body once sat flush against it).
            const insets = await panels.evaluateAll((els) =>
                els.map((el) => {
                    const content = el.querySelector('[data-item-section-body] > *');
                    return content === null ? -1 : Math.round(content.getBoundingClientRect().left - el.getBoundingClientRect().left);
                }),
            );
            expect(
                insets.every((inset) => inset >= MIN_BODY_INSET_PX),
                `body insets ${insets.join(', ')}`,
            ).toBe(true);
            // A Source panel holds the shared control: book and page, read from system.source.
            if (c.sections.includes('WH40K.Common.Source')) {
                const sourcePanel = scope.locator('[data-item-section="WH40K.Common.Source"]');
                await expect(sourcePanel.locator('input[name="system.source.book"]')).toHaveValue(SOURCE_BOOK);
                await expect(sourcePanel.locator('input[name="system.source.page"]')).toHaveValue('178');
                await expect(sourcePanel.locator('input[name="system.source.url"]')).toHaveCount(0);
            }
            await panels.first().scrollIntoViewIfNeeded();
            await snap(page, `item-detail-sections-${c.type}`, { selector: `#${appId}` });
            recordCoverage('sheet.section', `${c.type}.detail-sections`);
        });
    }
});
