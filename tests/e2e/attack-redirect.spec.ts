import type { Page } from '@playwright/test';
import {
    attackWith,
    awaitCard,
    type ChatCard,
    cardHtml,
    clickInCard,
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
    targetActor,
    viewScene,
} from './combat-resolution-flow';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B — the GM redirects a rolled attack (#783).
 *
 * A DH2 gunner, its target and a bystander stand on a scene. The GM attacks with a
 * manual d100 and works the card's GM-only controls:
 *
 *   1. A hit carries Retarget and Hit self, and no Undo yet.
 *   2. Retarget: the dialog offers the scene's tokens; the attack goes to the
 *      bystander, the card logs it, and the bystander is prompted to evade.
 *   3. Hit self: the attack turns on the gunner, logged, and the gunner is prompted.
 *   4. Undo: the last redirect is taken back; the log shows only the retarget.
 *   5. A jam shows the controls prominently.
 *
 * Each flow records an `redirect.flow` coverage key.
 */

const REDIRECT_FLOWS = ['controls', 'retarget', 'hit-self', 'undo', 'fumble-prominent'] as const;

const AUTOGUN_UUID = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'r5S6t7U8v9W0x1Y2');

function dh2Character(name: string): object {
    return {
        name,
        type: 'dh2-character',
        img: 'icons/svg/mystery-man.svg',
        system: {
            gameSystem: 'dh2',
            characteristics: { ballisticSkill: { base: 50, advance: 0, modifier: 0 }, agility: { base: 40, advance: 0, modifier: 0 } },
        },
    };
}

/** Attack the target with the autogun on a fixed d100; returns the attack card. */
async function shoot(page: Page, gunnerId: string, weaponId: string, targetId: string, roll: number): Promise<ChatCard> {
    await targetActor(page, targetId);
    const before = await messageIds(page);
    const dialogId = await attackWith(page, gunnerId, weaponId);
    await enterRoll(page, dialogId, roll);
    await submitRoll(page, dialogId);
    return awaitCard(page, before, 'data-redirect-controls');
}

/** Click a redirect control and wait for the card to log `logged`. */
async function redirect(page: Page, card: ChatCard, kind: 'self' | 'undo', logged: string): Promise<void> {
    await clickInCard(page, card.id, `.roll-control__redirect[data-redirect="${kind}"]`);
    await expect.poll(async () => cardHtml(page, card.id), { message: `the card re-renders after ${kind}` }).toContain(logged);
}

test.describe.serial('GM attack redirect (Tier B, DH2)', () => {
    test('Retarget → Hit self → Undo, and prominent on a jam (#783)', async ({ page }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': true, 'auto-roll-damage': false });
        const gunner = await createActor(page, {
            data: dh2Character('Sergeant Hale'),
            compendiumItems: [{ uuid: AUTOGUN_UUID, equip: true, system: { clip: { value: 30 } } }],
        });
        const target = await createActor(page, { data: dh2Character('Ork Boy') });
        const bystander = await createActor(page, { data: dh2Character('Hapless Scribe') });
        const stage = await stageScene(page, 'Redirect range', [
            { actorId: gunner.id, x: 400, y: 300 },
            { actorId: target.id, x: 600, y: 300 },
            { actorId: bystander.id, x: 600, y: 400 },
        ]);
        // Attacks need an active encounter the attacker is in (#251); the gunner acts first.
        const combatId = await startCombat(page, stage.sceneId, [
            { actorId: gunner.id, initiative: 20 },
            { actorId: target.id, initiative: 10 },
            { actorId: bystander.id, initiative: 5 },
        ]);
        try {
            const weaponId = gunner.items['Autogun'] ?? '';
            expect(weaponId, 'the gunner holds the autogun').not.toBe('');

            /* ---- 1. A hit carries the GM's controls ---- */
            const beforeHit = await messageIds(page);
            const hit = await shoot(page, gunner.id, weaponId, target.id, 12);
            const orkPrompt = await awaitCard(page, beforeHit, 'data-evasion-prompt');
            expect(hit.html).toContain('data-redirect="retarget"');
            expect(hit.html).toContain('data-redirect="self"');
            expect(hit.html, 'nothing to undo yet').not.toContain('data-redirect="undo"');
            expect(hit.html, 'a hit is not a fumble').not.toContain('data-redirect-prominent');
            expect(await snapCard(page, 'attack-redirect-card-controls', hit.id)).not.toBeNull();
            recordCoverage('redirect.flow', 'controls');

            /* ---- 2. Retarget to the bystander ---- */
            const beforeRetarget = await messageIds(page);
            await clickInCard(page, hit.id, '.roll-control__redirect[data-redirect="retarget"]');
            const dialog = page.locator('dialog.application[open]', { has: page.locator('[data-wh40k-hook="attack-redirect-dialog"]') });
            await expect(dialog).toBeVisible();
            const offered = await dialog.locator('select[name="target"] option').allTextContents();
            expect(offered, 'every token on the scene is offered').toEqual(expect.arrayContaining(['Sergeant Hale', 'Ork Boy', 'Hapless Scribe']));
            await dialog.locator('select[name="target"]').selectOption({ label: 'Hapless Scribe' });
            const dialogId = (await dialog.getAttribute('id')) ?? '';
            expect(await snap(page, 'attack-redirect-dialog', { selector: `#${dialogId}` })).not.toBeNull();
            await dialog.locator('button[data-action="ok"]').click();
            await expect.poll(async () => cardHtml(page, hit.id), { message: 'the card logs the retarget' }).toContain('GM redirected to Hapless Scribe');
            const scribePrompt = await awaitCard(page, beforeRetarget, 'data-evasion-prompt');
            expect(scribePrompt.html, 'the new target is prompted to evade').toContain('Hapless Scribe');
            expect(await cardHtml(page, hit.id), 'Undo is offered').toContain('data-redirect="undo"');
            expect(await snapCard(page, 'attack-redirect-card-retargeted', hit.id)).not.toBeNull();
            // The Ork's prompt names the attack's old id: taking the hit there posts nothing and
            // leaves the scribe's window open.
            const beforeStale = await messageIds(page);
            await clickInCard(page, orkPrompt.id, '.roll-control__take-hit');
            await expect.poll(async () => (await messageIds(page)).length, { message: 'the stale prompt posts no card' }).toBe(beforeStale.length);
            expect(await cardHtml(page, hit.id), "the scribe's window is still open").toContain('data-evasion-status="pending"');
            recordCoverage('redirect.flow', 'retarget');

            /* ---- 3. Hit self ---- */
            const beforeSelf = await messageIds(page);
            await redirect(page, hit, 'self', 'GM redirected to Sergeant Hale (hit self)');
            const selfPrompt = await awaitCard(page, beforeSelf, 'data-evasion-prompt');
            expect(selfPrompt.html, 'the attacker is prompted to evade its own shot').toContain('Sergeant Hale');
            expect(await snapCard(page, 'attack-redirect-card-hit-self', hit.id)).not.toBeNull();
            recordCoverage('redirect.flow', 'hit-self');

            /* ---- 4. Undo the hit self ---- */
            await clickInCard(page, hit.id, '.roll-control__redirect[data-redirect="undo"]');
            await expect.poll(async () => cardHtml(page, hit.id), { message: 'the hit self is taken back' }).not.toContain('(hit self)');
            expect(await cardHtml(page, hit.id), 'the retarget stays logged').toContain('GM redirected to Hapless Scribe');
            expect(await snapCard(page, 'attack-redirect-card-undone', hit.id)).not.toBeNull();
            recordCoverage('redirect.flow', 'undo');

            /* ---- 5. A jam: the controls are prominent ---- */
            const jam = await shoot(page, gunner.id, weaponId, target.id, 97);
            expect(jam.html, 'a jam is a fumble').toContain('data-redirect-prominent');
            expect(jam.html).toContain('Fumble: the GM may redirect this attack');
            expect(await snapCard(page, 'attack-redirect-card-jam', jam.id)).not.toBeNull();
            recordCoverage('redirect.flow', 'fumble-prominent');
            expect(REDIRECT_FLOWS).toHaveLength(5);
        } finally {
            await restoreSettings(page, settings);
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { combats: [combatId], scenes: [stage.sceneId], actors: [gunner.id, target.id, bystander.id] });
        }
    });
});
