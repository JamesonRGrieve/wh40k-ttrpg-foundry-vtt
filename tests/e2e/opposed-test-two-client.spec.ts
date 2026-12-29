import type { Page } from '@playwright/test';
import {
    awaitCard,
    awaitRollDialog,
    cardControl,
    cardHtml,
    clickInCard,
    closeWindow,
    createActor,
    createPlayer,
    deleteDocuments,
    enterRoll,
    messageIds,
    prepareStage,
    restoreSettings,
    setWorldSettings,
    snapCard,
    snapWindow,
    stageScene,
    startCombat,
    submitRoll,
    targetActor,
    viewScene,
} from './combat-resolution-flow';
import { showChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinAsUser, joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B — an opposed test against a chosen opponent, across clients (#787).
 *
 * Two Foundry sessions on one world: the GM and a player. The player owns Vex Arlo;
 * the GM owns the Hab Sentry. Every d100 is entered by hand, so each outcome is fixed.
 *
 *   1. The player rolls Stealth, turns on "Opposed test" in the roll dialog, takes the
 *      Sentry (targeted on the canvas) as the opponent, and sees Awareness preset as
 *      the opposing test. The card waits on the Sentry's roll.
 *   2. The GM is prompted on their own client to roll Awareness for the Sentry.
 *   3. The GM changes the opposing test to Perception on the prompt and rolls it, and
 *      fails.
 *   4. The player's card re-renders with the verdict: Vex beats the Sentry.
 *   5. The GM rolls Deceive for the Sentry against Vex; Scrutiny is preset.
 *   6. The player is prompted (without the GM's picker), rolls Scrutiny and passes:
 *      the GM's card names Vex the winner.
 *   7. With an encounter running that only Vex is in, the dialog's Target list still
 *      offers the Sentry, and picking it there makes it the opponent.
 *
 * Each step records an `opposed-test.flow` coverage key; keep OPPOSED_FLOWS in sync
 * with the denominator in scripts/e2e-coverage.mjs.
 */

const OPPOSED_FLOWS = [
    'player-initiates',
    'gm-prompted',
    'gm-changes-test',
    'player-card-resolved',
    'gm-initiates',
    'player-answers',
    'opponent-outside-encounter',
] as const;

const PLAYER = 'E2E Opposed Player';

/** Open an actor's skill test through the real document API, on one client; returns the dialog's id. */
async function openSkill(client: Page, actorId: string, skill: string): Promise<string> {
    await client.evaluate(
        async ({ id, key }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { actors: { get: (i: string) => { rollSkill: (k: string) => Promise<void> } | undefined } } };
            await g.game.actors.get(id)?.rollSkill(key);
        },
        { id: actorId, key: skill },
    );
    return awaitRollDialog(client);
}

/** Turn on "Opposed test" in an open roll dialog; resolves once the "Opposed by" select shows. */
async function makeOpposed(client: Page, dialogId: string): Promise<string> {
    await client.locator(`#${dialogId} input[name="opposedTestEnabled"]`).check();
    const opposedBy = client.locator(`#${dialogId} select[name="opposingTest"]`);
    await opposedBy.waitFor({ state: 'visible' });
    return opposedBy.inputValue();
}

/** Roll a test from an open dialog with a fixed d100; returns the card it posts. */
async function rollFixed(client: Page, dialogId: string, roll: number, marker: string): Promise<{ id: string; html: string }> {
    const before = await messageIds(client);
    await enterRoll(client, dialogId, roll);
    await submitRoll(client, dialogId);
    return awaitCard(client, before, marker);
}

/** Make a scene the active one, so a player's client loads it and its tokens. */
async function activateScene(gm: Page, sceneId: string): Promise<void> {
    await gm.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { scenes: { get: (i: string) => { activate: () => Promise<object> } | undefined } } };
        await g.game.scenes.get(id)?.activate();
    }, sceneId);
}

/** Wait for a client's canvas to draw the scene's tokens. */
async function awaitTokens(client: Page, count: number): Promise<void> {
    await client.evaluate(async (n) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
        const g = globalThis as unknown as { canvas: { tokens?: { placeables: object[] } } };
        await globalThis.wh40kE2E.waitFor(() => (g.canvas.tokens?.placeables.length ?? 0) >= n, 'the tokens to draw', globalThis.wh40kE2E.scaledMs(20_000));
    }, count);
}

test.describe.serial('Opposed tests across clients (Tier B, DH2)', () => {
    test('a player and the GM each make an opposed test the other answers on the same card (#787)', async ({ page, openClient }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': true });
        const playerId = await createPlayer(page, PLAYER);
        const vex = await createActor(page, {
            data: {
                name: 'Vex Arlo',
                type: 'dh2-character',
                img: 'icons/svg/mystery-man.svg',
                ownership: { default: 0, [playerId]: 3 },
                system: {
                    gameSystem: 'dh2',
                    characteristics: { agility: { base: 50, advance: 0, modifier: 0 }, perception: { base: 45, advance: 0, modifier: 0 } },
                },
            },
        });
        const sentry = await createActor(page, {
            data: {
                name: 'Hab Sentry',
                type: 'dh2-character',
                img: 'icons/svg/mystery-man.svg',
                system: {
                    gameSystem: 'dh2',
                    characteristics: { perception: { base: 40, advance: 0, modifier: 0 }, fellowship: { base: 35, advance: 0, modifier: 0 } },
                },
            },
        });
        const stage = await stageScene(page, 'Opposed tests across clients', [
            { actorId: vex.id, x: 400, y: 300 },
            { actorId: sentry.id, x: 700, y: 300 },
        ]);
        let combatId: string | null = null;
        try {
            await activateScene(page, stage.sceneId);
            const player = await openClient();
            expect(await joinAsUser(player, PLAYER), 'the player joins on their own client').toBe(true);
            await prepareStage(player);
            await awaitTokens(player, 2);

            /* ---- 1. The player rolls Stealth opposed against the Sentry ---- */
            await targetActor(player, sentry.id);
            const stealthDialog = await openSkill(player, vex.id, 'stealth');
            expect(await makeOpposed(player, stealthDialog), 'Stealth is opposed by Awareness by default').toBe('skill:awareness');
            // The canvas target is taken as the opponent, as an attack takes it.
            await expect(player.locator(`#${stealthDialog} [data-wh40k-hook="target-selection"]`)).toContainText('Hab Sentry');
            expect(await snapWindow(player, 'opposed-test-player-dialog', stealthDialog)).not.toBeNull();
            const gmBefore = await messageIds(page);
            const stealthCard = await rollFixed(player, stealthDialog, 5, 'data-opposed-result="pending"');
            expect(stealthCard.html).toContain("Waiting for Hab Sentry's Awareness test.");
            expect(await snapCard(player, 'opposed-test-player-pending', stealthCard.id)).not.toBeNull();
            recordCoverage('opposed-test.flow', 'player-initiates');

            /* ---- 2. The GM is prompted to roll Awareness for the Sentry ---- */
            const gmPrompt = await awaitCard(page, gmBefore, 'data-opposed-prompt');
            expect(gmPrompt.html).toContain('Vex Arlo makes an opposed Stealth');
            expect(gmPrompt.html).toContain('Roll Awareness');
            expect(await snapCard(page, 'opposed-test-gm-prompt', gmPrompt.id)).not.toBeNull();
            recordCoverage('opposed-test.flow', 'gm-prompted');

            /* ---- 3. The GM changes the test to Perception and fails it ---- */
            await showChatMessage(page, gmPrompt.id);
            await page.locator(cardControl(gmPrompt.id, 'select[data-opposed-test-select]')).selectOption('characteristic:perception');
            await clickInCard(page, gmPrompt.id, '.roll-control__opposed-respond');
            const perceptionDialog = await awaitRollDialog(page);
            await rollFixed(page, perceptionDialog, 95, 'data-roll-effect');
            recordCoverage('opposed-test.flow', 'gm-changes-test');

            /* ---- 4. The player's card names the winner ---- */
            await expect
                .poll(async () => cardHtml(player, stealthCard.id), { message: "the player's card re-renders with the verdict" })
                .toContain('data-opposed-result="resolved"');
            expect(await cardHtml(player, stealthCard.id)).toMatch(/Vex Arlo beats Hab Sentry by \d+ degrees?\./u);
            expect(await snapCard(player, 'opposed-test-player-resolved', stealthCard.id)).not.toBeNull();
            recordCoverage('opposed-test.flow', 'player-card-resolved');

            /* ---- 5. The GM rolls Deceive for the Sentry against Vex ---- */
            await targetActor(page, vex.id);
            const deceiveDialog = await openSkill(page, sentry.id, 'deceive');
            expect(await makeOpposed(page, deceiveDialog), 'Deceive is opposed by Scrutiny by default').toBe('skill:scrutiny');
            const playerBefore = await messageIds(player);
            const notice = player.locator('#notifications .notification', { hasText: 'makes an opposed test against Vex Arlo' });
            const noticeShown = notice.waitFor({ state: 'visible' }).then(
                () => true,
                () => false,
            );
            const deceiveCard = await rollFixed(page, deceiveDialog, 90, 'data-opposed-result="pending"');
            recordCoverage('opposed-test.flow', 'gm-initiates');

            /* ---- 6. The player answers with Scrutiny and wins ---- */
            const playerPrompt = await awaitCard(player, playerBefore, 'data-opposed-prompt');
            expect(await noticeShown, "the player's client raises a notification for the prompt").toBe(true);
            await showChatMessage(player, playerPrompt.id);
            await expect(player.locator(cardControl(playerPrompt.id, 'select[data-opposed-test-select]')), 'only the GM may change the test').toHaveCount(0);
            expect(await snapCard(player, 'opposed-test-player-prompt', playerPrompt.id)).not.toBeNull();
            await clickInCard(player, playerPrompt.id, '.roll-control__opposed-respond');
            const scrutinyDialog = await awaitRollDialog(player);
            await rollFixed(player, scrutinyDialog, 10, 'data-roll-effect');
            await expect
                .poll(async () => cardHtml(page, deceiveCard.id), { message: "the GM's card re-renders with the verdict" })
                .toContain('data-opposed-result="resolved"');
            expect(await cardHtml(page, deceiveCard.id)).toMatch(/Vex Arlo beats Hab Sentry by \d+ degrees?\./u);
            expect(await snapCard(page, 'opposed-test-gm-resolved', deceiveCard.id)).not.toBeNull();
            recordCoverage('opposed-test.flow', 'player-answers');

            /* ---- 7. The opponent stands outside the encounter ---- */
            await page.evaluate(() => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
                const g = globalThis as unknown as { canvas: { tokens: { setTargets: (ids: string[]) => void } } };
                g.canvas.tokens.setTargets([]);
            });
            combatId = await startCombat(page, stage.sceneId, [{ actorId: vex.id, initiative: 10 }]);
            const outsideDialog = await openSkill(page, vex.id, 'stealth');
            await makeOpposed(page, outsideDialog);
            const targets = page.locator(`#${outsideDialog} select[name="targetCombatantId"]`);
            await targets.selectOption({ label: 'Hab Sentry' });
            await expect(page.locator(`#${outsideDialog} [data-wh40k-hook="target-selection"]`)).toContainText('Hab Sentry');
            await expect(targets.locator('option', { hasText: 'Vex Arlo' }), 'the combatant is listed once').toHaveCount(1);
            expect(await snapWindow(page, 'opposed-test-outside-encounter', outsideDialog)).not.toBeNull();
            await closeWindow(page, outsideDialog);
            recordCoverage('opposed-test.flow', 'opponent-outside-encounter');
            expect(OPPOSED_FLOWS).toHaveLength(7);
        } finally {
            await restoreSettings(page, settings);
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, {
                combats: combatId === null ? [] : [combatId],
                scenes: [stage.sceneId],
                actors: [vex.id, sentry.id],
                users: [playerId],
            });
        }
    });
});
