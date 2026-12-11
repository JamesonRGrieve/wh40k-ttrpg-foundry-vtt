/**
 * The Assign Damage dialog preselects the hit's own damage type (Tier B, #810), and a
 * card's hit is applied once (#789).
 *
 * A hit records its damage type lower-case ('impact') while the dialog's Damage Type
 * select is keyed by the canonical names ('Impact'), so the select matched nothing and
 * showed its first option, Energy, for every hit. This posts a damage card's Assign
 * Damage control for an Impact hit and a Rending hit, clicks it as the GM does, and
 * asserts the dialog opens with that type selected.
 */
import type { Page } from '@playwright/test';
import { cardControl, clickInCard, closeWindow, createActor, deleteDocuments, snapCard, snapWindow } from './combat-resolution-flow';
import { showChatMessage } from './lib/chat-capture';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/** Post a card carrying only the damage card's Assign Damage control for one hit on `actorId`; returns the message id. */
async function postAssignControl(page: Page, actorId: string, damageType: string): Promise<string> {
    return page.evaluate(
        async (args: { actorId: string; damageType: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime ChatMessage global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { ChatMessage: { create: (d: object) => Promise<{ id: string }> } };
            const content =
                `<div class="wh40k-rpg"><button type="button" class="roll-control__assign-damage" data-hit-index="0" data-location="Body" ` +
                `data-total-damage="7" data-total-penetration="0" data-total-fatigue="0" data-damage-type="${args.damageType}" ` +
                `data-target-uuid="Actor.${args.actorId}"><span class="material-icons">api</span><span>Assign Damage</span></button></div>`;
            const message = await g.ChatMessage.create({ content });
            return message.id;
        },
        { actorId, damageType },
    );
}

/** The open Assign Damage dialog's id and its selected damage type, once it opens. */
async function openedDialog(page: Page): Promise<{ id: string; selected: string }> {
    const select = page.locator('select[name="hit.damageType"]').first();
    await select.waitFor({ timeout: scaledMs(15_000) });
    return select.evaluate((el: HTMLSelectElement) => ({ id: el.closest('.application')?.id ?? '', selected: el.value }));
}

test.describe.serial('Assign Damage preselects the hit damage type (Tier B, #810)', () => {
    for (const [hitType, expected] of [
        ['impact', 'Impact'],
        ['rending', 'Rending'],
    ] as const) {
        test(`a ${hitType} hit opens with ${expected} selected`, async ({ page }) => {
            await joinOrSkip(page);
            const actor = await createActor(page, { data: { name: `e2e-810 ${expected} Target`, type: 'dh2-npc', system: { gameSystem: 'dh2' } } });
            const messageId = await postAssignControl(page, actor.id, hitType);
            try {
                await clickInCard(page, messageId, '.roll-control__assign-damage');
                const dialog = await openedDialog(page);
                expect(dialog.selected, 'the Damage Type select shows the hit type').toBe(expected);
                expect(await snapWindow(page, `assign-damage-type-${hitType}`, dialog.id)).not.toBeNull();
                await closeWindow(page, dialog.id);
            } finally {
                await page.evaluate(async (id: string) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
                    const g = globalThis as unknown as { game: { messages: { get: (i: string) => { delete: () => Promise<object> } | undefined } } };
                    await g.game.messages.get(id)?.delete();
                }, messageId);
                await deleteDocuments(page, { actors: [actor.id] });
            }
        });
    }
});

/** Apply the open Assign Damage dialog through its footer's Apply button (the shared footer's `roll` action); resolves once it closes. */
async function applyAssignDamage(page: Page, dialogId: string): Promise<void> {
    await page.locator(`#${dialogId} [data-roll-dialog-footer] [data-action="roll"]`).click();
    await page.waitForSelector(`#${dialogId}`, { state: 'detached' });
}

/** The actor's current wounds. */
async function woundsOf(page: Page, actorId: string): Promise<number> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { actors: { get: (i: string) => { system: { wounds: { value: number } } } | undefined } } };
        return g.game.actors.get(id)?.system.wounds.value ?? Number.NaN;
    }, actorId);
}

test.describe.serial('Assign Damage applies a hit once (Tier B, #789)', () => {
    test('a double click opens one dialog, the hit applies once, and the card marks it applied', async ({ page }) => {
        await joinOrSkip(page);
        const actor = await createActor(page, {
            data: { name: 'e2e-789 Target', type: 'dh2-npc', system: { gameSystem: 'dh2', wounds: { max: 30, value: 30, critical: 0 } } },
        });
        const messageId = await postAssignControl(page, actor.id, 'impact');
        try {
            const before = await woundsOf(page, actor.id);
            // A double click: both clicks land on the card before the first one's dialog renders
            // (a second Playwright click would wait behind the dialog that now covers the button).
            await showChatMessage(page, messageId);
            await page.locator(cardControl(messageId, '.roll-control__assign-damage')).evaluate((button: HTMLElement) => {
                button.click();
                button.click();
            });
            const dialog = await openedDialog(page);
            await page.waitForTimeout(scaledMs(500));
            expect(await page.locator('select[name="hit.damageType"]').count(), 'one dialog for the hit, not two').toBe(1);
            await applyAssignDamage(page, dialog.id);

            const control = page.locator(cardControl(messageId, '.roll-control__assign-damage'));
            await expect(control).toHaveAttribute('data-applied', '');
            const after = await woundsOf(page, actor.id);
            expect(after, 'the hit dealt damage').not.toBe(before);
            expect(await snapCard(page, 'assign-damage-applied-once', messageId)).not.toBeNull();

            // The GM may apply it again only through a confirmation; declining applies nothing.
            await control.click();
            const confirm = page.locator('.application.dialog button[data-action="no"]').first();
            await confirm.waitFor({ timeout: scaledMs(10_000) });
            await confirm.click();
            await page.waitForTimeout(scaledMs(500));
            expect(await page.locator('select[name="hit.damageType"]').count(), 'declining opens no dialog').toBe(0);
            expect(await woundsOf(page, actor.id), 'declining applies nothing').toBe(after);
        } finally {
            await page.evaluate(async (id: string) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
                const g = globalThis as unknown as { game: { messages: { get: (i: string) => { delete: () => Promise<object> } | undefined } } };
                await g.game.messages.get(id)?.delete();
            }, messageId);
            await deleteDocuments(page, { actors: [actor.id] });
        }
    });
});
