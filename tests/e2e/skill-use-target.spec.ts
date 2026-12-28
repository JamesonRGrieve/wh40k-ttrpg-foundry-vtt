import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { fixD100 } from './lib/dice';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * A skill use that needs a target, rolled with nobody chosen (Tier B).
 *
 * Stealth's Move Unseen used to roll the dice anyway and then ask for a target twice,
 * once per resolution step. It now asks once, before the dice, and the dialog stays
 * open so the player can pick someone and roll.
 */

const TOKENS = [
    { key: 'sneak', name: 'e2e-unseen Sneak', type: 'dh2-character', x: 150, y: 300, system: { characteristics: { agility: { base: 40 } } } },
    { key: 'sentry', name: 'e2e-unseen Sentry', type: 'dh2-npc', x: 500, y: 300, system: { characteristics: { perception: { base: 30 } } } },
];

const DIALOG = '.unified-roll-dialog';
const ASK = 'Choose a target for Move Unseen before rolling.';

async function messageIds(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { messages: { contents: Array<{ id: string }> } } };
        return g.game.messages.contents.map((m) => m.id);
    });
}

/** Record every notification raised from now on, by text. */
async function recordNotices(page: Page): Promise<void> {
    await page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            ui: { notifications: { notify: (message: string, ...rest: object[]) => object } };
            wh40kNotices: string[];
        };
        g.wh40kNotices = [];
        const notify = g.ui.notifications.notify.bind(g.ui.notifications);
        g.ui.notifications.notify = (message: string, ...rest: object[]): object => {
            g.wh40kNotices.push(message);
            return notify(message, ...rest);
        };
    });
}

async function noticesAsking(page: Page): Promise<number> {
    return page.evaluate((ask) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: the recorder above installed this global in the page
        const g = globalThis as unknown as { wh40kNotices: string[] };
        return g.wh40kNotices.filter((text) => text === ask).length;
    }, ASK);
}

test.describe.serial('skill use without a target (Tier B)', () => {
    test.setTimeout(scaledMs(180_000));

    test('Move Unseen asks once and rolls nothing; with a target it rolls', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 900, height: 700, tokens }), TOKENS);
            await recordNotices(page);
            await page.evaluate(async (actorId) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as { game: { actors: { get: (i: string) => { rollSkill: (k: string) => Promise<void> } | undefined } } };
                await g.game.actors.get(actorId)?.rollSkill('stealth');
            }, scene.actors['sneak'] ?? '');

            const dialog = page.locator(DIALOG);
            await dialog.locator('[data-action="selectSkillUse"][data-use-id="detect"]').click();
            await expect(dialog.locator('[data-wh40k-hook="target-selection"]')).toContainText('No target');

            const before = await messageIds(page);
            await dialog.locator('[data-action="systemRoll"]').click();
            await expect.poll(async () => noticesAsking(page)).toBe(1);
            await expect(page.locator('#notifications')).toContainText(ASK);
            await snap(page, 'move-unseen-no-target');
            await expect(dialog).toBeVisible();
            expect(await messageIds(page)).toEqual(before);
            expect(await noticesAsking(page)).toBe(1);

            // Pick the sentry from the list and roll: the card posts and nothing asks again.
            await dialog.locator('select[name="targetCombatantId"]').selectOption({ label: 'e2e-unseen Sentry' });
            await expect(dialog.locator('[data-wh40k-hook="target-selection"]')).toContainText('e2e-unseen Sentry');
            await fixD100(page, [5, 95]);
            await dialog.locator('[data-action="systemRoll"]').click();
            await expect(dialog).toHaveCount(0);
            await expect.poll(async () => (await messageIds(page)).length, { timeout: scaledMs(15_000) }).toBeGreaterThan(before.length);
            const posted = (await messageIds(page)).filter((id) => !before.includes(id));
            const card = await popOutChatMessage(page, posted.at(-1) ?? '');
            await expect(page.locator(card)).toContainText('Move Unseen');
            await expect(page.locator(card)).not.toContainText(ASK);
            await snap(page, 'move-unseen-with-target-card', { selector: card });
            expect(await noticesAsking(page)).toBe(1);
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }
    });
});
