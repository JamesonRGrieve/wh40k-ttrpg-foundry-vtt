/**
 * Creature body plans (Tier B, #791). No line prints hit-location tables for
 * creatures without a human shape: the rules keep the six locations and have the GM
 * raise a Critical Effect's severity until it suits the location struck, or
 * describe it. A body plan is the optional homebrew layer over that.
 *
 * A serpent NPC lacks its arms and right leg and calls its left leg its Tail:
 *   - its Combat tab names the Tail and marks the missing limbs, and edit mode
 *     shows the plan's editor;
 *   - a hit on the right leg lands on the Body, against the Body's armour, and the
 *     card says so;
 *   - a Critical hit on the Tail is read on the Leg table, and the card offers the
 *     GM the next severity, which whispers the next row (or says the table has none,
 *     when the world carries no Critical Effects content).
 */
import type { Page } from '@playwright/test';
import { awaitCard, clickInCard, closeWindow, createActor, deleteDocuments, messageIds, openActorSheet, snapCard } from './combat-resolution-flow';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/** The serpent's plan: no arms or right leg, its left leg a Tail. */
const SERPENT_PLAN = {
    enabled: true,
    locations: {
        head: { label: '', absent: false },
        body: { label: '', absent: false },
        leftArm: { label: '', absent: true },
        rightArm: { label: '', absent: true },
        leftLeg: { label: 'Tail', absent: false },
        rightLeg: { label: '', absent: true },
    },
};

/** Body AP 4, every limb AP 1; Toughness 30 (TB 3). */
const ARMOUR = { mode: 'locations', total: 0, authored: true, locations: { head: 1, body: 4, leftArm: 1, rightArm: 1, leftLeg: 1, rightLeg: 1 } };

/** Create the serpent with `wounds` left of 14. */
async function createSerpent(page: Page, name: string, wounds: number): Promise<string> {
    const actor = await createActor(page, {
        data: {
            name,
            type: 'dh2-npc',
            system: {
                gameSystem: 'dh2',
                characteristics: { toughness: { base: 30 } },
                wounds: { max: 14, value: wounds, critical: 0 },
                armour: ARMOUR,
                bodyPlan: SERPENT_PLAN,
            },
        },
    });
    return actor.id;
}

/** Post a card carrying only a damage card's Assign Damage control for one Rending hit; returns the message id. */
async function postAssignControl(page: Page, actorId: string, location: string, damage: number): Promise<string> {
    return page.evaluate(
        async (args: { actorId: string; location: string; damage: number }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime ChatMessage global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { ChatMessage: { create: (d: object) => Promise<{ id: string }> } };
            const content =
                `<div class="wh40k-rpg"><button type="button" class="roll-control__assign-damage" data-hit-index="0" data-location="${args.location}" ` +
                `data-total-damage="${args.damage}" data-total-penetration="0" data-total-fatigue="0" data-damage-type="rending" ` +
                `data-target-uuid="Actor.${args.actorId}"><span>Assign Damage</span></button></div>`;
            const message = await g.ChatMessage.create({ content });
            return message.id;
        },
        { actorId, location, damage },
    );
}

/** Open the control's Assign Damage dialog and apply it through its footer's Apply button. */
async function applyHit(page: Page, messageId: string): Promise<void> {
    await clickInCard(page, messageId, '.roll-control__assign-damage');
    const select = page.locator('select[name="hit.damageType"]').first();
    await select.waitFor({ timeout: scaledMs(15_000) });
    const dialogId = await select.evaluate((el: HTMLSelectElement) => el.closest('.application')?.id ?? '');
    await page.locator(`#${dialogId} [data-roll-dialog-footer] [data-action="roll"]`).click();
    await page.waitForSelector(`#${dialogId}`, { state: 'detached' });
}

/** The actor's wounds and Critical damage. */
async function woundsOf(page: Page, actorId: string): Promise<{ value: number; critical: number }> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            game: { actors: { get: (i: string) => { system: { wounds: { value: number; critical: number } } } | undefined } };
        };
        const wounds = g.game.actors.get(id)?.system.wounds;
        return { value: wounds?.value ?? Number.NaN, critical: wounds?.critical ?? Number.NaN };
    }, actorId);
}

/** Delete the given chat messages. */
async function deleteMessages(page: Page, ids: readonly string[]): Promise<void> {
    await page.evaluate(
        async (list: string[]) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game: { messages: { get: (i: string) => { delete: () => Promise<object> } | undefined } } };
            for (const id of list) await g.game.messages.get(id)?.delete();
        },
        [...ids],
    );
}

test.describe.serial('Creature body plans (Tier B, #791)', () => {
    test('the Combat tab names the Tail, marks the missing limbs, and edit mode shows the plan', async ({ page }) => {
        await joinOrSkip(page);
        const actorId = await createSerpent(page, 'e2e-791 Serpent Sheet', 14);
        try {
            const sheetId = await openActorSheet(page, actorId, 'combat');
            const silhouette = page.locator(`#${sheetId} [data-location="leftLeg"]`).first();
            await expect(silhouette).toContainText('Tail');
            const absent = await page
                .locator(`#${sheetId} [data-location][data-absent]`)
                .evaluateAll((els) => els.map((el) => el.getAttribute('data-location')));
            expect(absent, 'the missing limbs are marked').toEqual(['rightArm', 'leftArm', 'rightLeg']);
            expect(await snap(page, 'body-plan-silhouette', { selector: `#${sheetId} [data-combat-armour-movement]` })).not.toBeNull();

            await page.locator(`#${sheetId} .window-header .mode-slider`).first().click();
            const editor = page.locator(`#${sheetId} [data-body-plan-editor]`);
            await editor.waitFor({ timeout: scaledMs(10_000) });
            await expect(editor.locator('input[name="system.bodyPlan.locations.leftLeg.label"]')).toHaveValue('Tail');
            await expect(editor.locator('input[name="system.bodyPlan.locations.rightArm.absent"]')).toBeChecked();
            await editor.scrollIntoViewIfNeeded();
            expect(await snap(page, 'body-plan-editor', { selector: `#${sheetId} [data-body-plan-editor]` })).not.toBeNull();
            await closeWindow(page, sheetId);
        } finally {
            await deleteDocuments(page, { actors: [actorId] });
        }
    });

    test('a hit on a missing right leg lands on the Body, against the Body armour', async ({ page }) => {
        await joinOrSkip(page);
        const actorId = await createSerpent(page, 'e2e-791 Serpent Body', 14);
        const before = await messageIds(page);
        const controlId = await postAssignControl(page, actorId, 'rightLeg', 10);
        const posted: string[] = [controlId];
        try {
            await applyHit(page, controlId);
            const card = await awaitCard(page, before, 'data-body-plan-folded');
            posted.push(card.id);
            expect(card.html).toContain('data-body-plan-folded="rightLeg"');
            // 10 damage less Body AP 4 and TB 3, where the leg's AP 1 would have let 6 through.
            expect((await woundsOf(page, actorId)).value).toBe(11);
            expect(await snapCard(page, 'body-plan-hit-moved-card', card.id)).not.toBeNull();
        } finally {
            await deleteMessages(page, posted);
            await deleteDocuments(page, { actors: [actorId] });
        }
    });

    test('a Critical hit on the Tail asks the GM to rule, and offers the next severity', async ({ page }) => {
        await joinOrSkip(page);
        const actorId = await createSerpent(page, 'e2e-791 Serpent Tail', 0);
        const before = await messageIds(page);
        const controlId = await postAssignControl(page, actorId, 'leftLeg', 6);
        const posted: string[] = [controlId];
        try {
            await applyHit(page, controlId);
            const card = await awaitCard(page, before, 'data-body-plan-crit-ruling');
            posted.push(card.id);
            // 6 damage less the Tail's AP 1 and TB 3: 2 Critical damage, read on the Leg table.
            expect((await woundsOf(page, actorId)).critical).toBe(2);
            expect(card.html).toContain('data-location="leftLeg"');
            expect(card.html).toContain('data-severity="2"');
            expect(await snapCard(page, 'body-plan-crit-ruling-card', card.id)).not.toBeNull();

            const afterCard = await messageIds(page);
            await clickInCard(page, card.id, '.roll-control__escalate-critical');
            // The next row is whispered to the GM; a world without Critical Effects content has none to read.
            const outcome = await page.evaluate(
                async (seen: string[]) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
                    const g = globalThis as unknown as { game: { messages: { contents: Array<{ id: string; content: string }> } } };
                    const known = new Set(seen);
                    const whisper = (): { id: string; content: string } | undefined =>
                        g.game.messages.contents.find((m) => !known.has(m.id) && m.content.includes('data-critical-escalation'));
                    const warned = (): boolean =>
                        [...document.querySelectorAll('#notifications .notification')].some((n) => n.textContent.includes('no row at the next severity'));
                    await globalThis.wh40kE2E.waitFor(() => whisper() !== undefined || warned(), 'the next severity or the no-row notice');
                    return { id: whisper()?.id ?? null, html: whisper()?.content ?? '' };
                },
                [...afterCard],
            );
            if (outcome.id !== null) {
                posted.push(outcome.id);
                expect(outcome.html).toContain('data-critical-escalation="3"');
                expect(await snapCard(page, 'body-plan-escalation-card', outcome.id)).not.toBeNull();
            } else {
                expect(await snap(page, 'body-plan-escalation-no-row', { selector: '#notifications' })).not.toBeNull();
            }
        } finally {
            await deleteMessages(page, posted);
            await deleteDocuments(page, { actors: [actorId] });
        }
    });
});
