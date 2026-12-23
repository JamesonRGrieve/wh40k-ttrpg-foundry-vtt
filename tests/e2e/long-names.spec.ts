import type { Locator } from '@playwright/test';
import { awaitRollDialog, closeWindow, createActor, deleteDocuments, openActorSheet, snapWindow } from './combat-resolution-flow';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B: long names are shown whole. The inventory cut an item's name at 120px in a
 * column with room to spare, and the roll dialog cut the source of a modifier the same
 * way, so two items sharing a first word could not be told apart.
 */

const LONG_GEAR = 'Combined Glow-globe and Stablight, Pattern Secundus';
const LONG_TRAIT = 'Student of the Forbidden Anatomies of the Hereteks';

/** The element holds all of its text: nothing is cut off sideways or below. */
async function expectWhole(name: Locator, text: string): Promise<void> {
    await expect(name).toBeVisible();
    await expect(name).toHaveText(text);
    const spill = await name.evaluate((el) => ({ x: el.scrollWidth - el.clientWidth, y: el.scrollHeight - el.clientHeight }));
    expect(spill.x, `${text} is cut off`).toBeLessThanOrEqual(0);
    expect(spill.y, `${text} spills out`).toBeLessThanOrEqual(1);
}

test.describe.serial('Long names (Tier B)', () => {
    test('are shown whole in the inventory and on the roll dialog', async ({ page }) => {
        await joinOrSkip(page);
        const actor = await createActor(page, {
            data: { name: 'e2e Long Names', type: 'dh2-character', system: { gameSystem: 'dh2' } },
            items: [
                {
                    name: LONG_GEAR,
                    type: 'gear',
                    system: { state: { equipped: true }, modifiers: { situational: { skills: [{ key: 'medicae', value: 10, condition: 'In poor light' }] } } },
                },
                {
                    name: LONG_TRAIT,
                    type: 'trait',
                    system: { modifiers: { situational: { skills: [{ key: 'medicae', value: 5, condition: 'On a cadaver' }] } } },
                },
            ],
        });
        try {
            const inventory = await openActorSheet(page, actor.id, 'equipment');
            await expectWhole(page.locator(`#${inventory} button[data-action="itemEdit"]`, { hasText: LONG_GEAR }).first(), LONG_GEAR);
            expect(await snapWindow(page, 'inventory-long-item-name', inventory)).not.toBeNull();
            await closeWindow(page, inventory);

            const skills = await openActorSheet(page, actor.id, 'skills');
            await page.locator(`#${skills} [data-action="roll"][data-roll-type="skill"][data-roll-target="medicae"]`).first().click();
            const dialog = await awaitRollDialog(page);
            for (const name of [LONG_GEAR, LONG_TRAIT]) {
                const chip = page.locator(`#${dialog} [data-action="toggleSituational"]`, { hasText: name });
                // eslint-disable-next-line no-await-in-loop -- one readable failure per chip
                await expectWhole(chip.locator('span').first(), name);
            }
            expect(await snapWindow(page, 'roll-dialog-long-modifier-names', dialog)).not.toBeNull();
            await closeWindow(page, dialog);
        } finally {
            await deleteDocuments(page, { actors: [actor.id] });
        }
    });
});
