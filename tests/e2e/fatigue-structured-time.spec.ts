import type { Page } from '@playwright/test';
import {
    awaitCard,
    awaitRollDialog,
    createActor,
    deleteDocuments,
    enterRoll,
    messageIds,
    prepareStage,
    restoreSettings,
    setWorldSettings,
    snapCard,
    stageScene,
    startCombat,
    submitRoll,
    viewScene,
} from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B — DH2 fatigue halves a characteristic only in structured time (#772).
 *
 * A DH2 acolyte with Agility 30 (bonus 3) carries 4 levels of Fatigue, so Agility
 * is fatigued. Outside combat (narrative time) Agility keeps its value and the
 * Agility test's card notes that the task takes twice as long. Once a combat
 * starts (structured time) Agility counts as half its value, 15: the test is rolled
 * against 15, the card lists what fatigue took off, and it carries no note. A DH2
 * NPC with the same Agility and Fatigue is halved too. Ending the combat restores the full value.
 */

const AGILITY = 30;

/** The acolyte's effective Agility as the sheet and rolls read it. */
async function effectiveAgility(page: Page, actorId: string): Promise<number> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as {
            game: { actors: { get: (i: string) => { system: { characteristics: { agility: { effectiveValue: number } } } } | undefined } };
        };
        return g.game.actors.get(id)?.system.characteristics.agility.effectiveValue ?? -1;
    }, actorId);
}

/** Roll the acolyte's Agility test with a 50 and return the posted card. */
async function rollAgility(page: Page, actorId: string): Promise<{ id: string; html: string }> {
    const before = await messageIds(page);
    await page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { actors: { get: (i: string) => { rollCharacteristic: (key: string) => Promise<unknown> } | undefined } } };
        await g.game.actors.get(id)?.rollCharacteristic('agility');
    }, actorId);
    const dialogId = await awaitRollDialog(page);
    await enterRoll(page, dialogId, 50);
    await submitRoll(page, dialogId);
    return awaitCard(page, before, 'data-wh40k-hook="degrees-count"');
}

/** The card's target and its rows, each a label and its value. */
async function readBreakdown(page: Page, html: string): Promise<{ target: string; rows: string[][] }> {
    return page.evaluate((content) => {
        const card = new DOMParser().parseFromString(content, 'text/html');
        const rows = Array.from(card.querySelectorAll('[data-breakdown-label]'), (label) => [
            label.textContent.trim(),
            (label.nextElementSibling?.textContent ?? '').trim(),
        ]);
        return { target: rows.at(-1)?.[1] ?? '', rows };
    }, html);
}

test.describe.serial('DH2 fatigue and structured time (#772)', () => {
    test('a fatigued characteristic keeps its value in narrative time and is halved in combat', async ({ page }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': true });
        const acolyte = await createActor(page, {
            data: {
                name: 'Tired Acolyte',
                type: 'dh2-character',
                img: 'icons/svg/mystery-man.svg',
                system: { gameSystem: 'dh2', characteristics: { agility: { base: AGILITY, advance: 0, modifier: 0 } }, fatigue: { value: 4 } },
            },
        });
        const cultist = await createActor(page, {
            data: {
                name: 'Tired Cultist',
                type: 'dh2-npc',
                img: 'icons/svg/mystery-man.svg',
                system: { characteristics: { agility: { base: AGILITY, advance: 0, modifier: 0 } }, fatigue: { value: 4 } },
            },
        });
        const scene = await stageScene(page, 'Fatigue Time', [{ actorId: acolyte.id, x: 300, y: 300 }]);
        let combatId: string | null = null;
        try {
            // Narrative time: full Agility, and the card says the task is slowed.
            expect(await effectiveAgility(page, acolyte.id)).toBe(AGILITY);
            const narrative = await rollAgility(page, acolyte.id);
            expect(narrative.html, 'the narrative-time card notes the doubled time').toContain('data-fatigue-slowed');
            expect(narrative.html).toContain('Fatigued: this task takes twice as long.');
            expect(await snapCard(page, 'fatigue-narrative-time-slowed-card', narrative.id)).not.toBeNull();

            // Structured time: Agility counts as half, and the note is gone.
            combatId = await startCombat(page, scene.sceneId, [{ actorId: acolyte.id, initiative: 10 }]);
            await expect.poll(async () => effectiveAgility(page, acolyte.id), { message: 'Agility halves once the combat starts' }).toBe(AGILITY / 2);
            const structured = await rollAgility(page, acolyte.id);
            expect(structured.html, 'no slowed note while the characteristic is halved').not.toContain('data-fatigue-slowed');
            // The test itself uses the half, and the card says where the rest went.
            const card = await readBreakdown(page, structured.html);
            expect(card.target, 'the test is rolled against half the Agility').toBe(String(AGILITY / 2));
            expect(card.rows).toContainEqual(['Fatigued (counts as half)', String(AGILITY / 2 - AGILITY)]);
            expect(await snapCard(page, 'fatigue-structured-time-halved-card', structured.id)).not.toBeNull();

            expect(await effectiveAgility(page, cultist.id), 'an NPC is halved as a character is').toBe(AGILITY / 2);
            const npcCard = await rollAgility(page, cultist.id);
            expect((await readBreakdown(page, npcCard.html)).target).toBe(String(AGILITY / 2));
            expect(await snapCard(page, 'fatigue-structured-time-halved-npc-card', npcCard.id)).not.toBeNull();

            // Ending the combat returns to narrative time and the full value.
            await deleteDocuments(page, { combats: [combatId] });
            combatId = null;
            await expect.poll(async () => effectiveAgility(page, acolyte.id), { message: 'Agility recovers when the combat ends' }).toBe(AGILITY);
            const recovered = await rollAgility(page, acolyte.id);
            expect((await readBreakdown(page, recovered.html)).target).toBe(String(AGILITY));
            recordCoverage('fatigue.flow', 'structured-time-halving');
        } finally {
            if (combatId !== null) await deleteDocuments(page, { combats: [combatId] });
            await restoreSettings(page, settings);
            await viewScene(page, scene.previousSceneId);
            await deleteDocuments(page, { actors: [acolyte.id, cultist.id], scenes: [scene.sceneId] });
        }
    });
});
