import type { Page } from '@playwright/test';
import {
    awaitCard,
    awaitRollDialog,
    cardControl,
    clickInCard,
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
    submitRoll,
    viewScene,
} from './combat-resolution-flow';
import { showChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinAsUser, joinOrSkip } from './lib/join';
import { expect, test } from './lib/test';

/**
 * Tier B — a GM party roll, filled by two players and the GM (#785).
 *
 * Three Foundry sessions on one world: the GM and two players. Each player owns one
 * acolyte; the GM's Hab Sentry is an unlinked NPC token. Every d100 is entered by hand.
 *
 *   1. The GM selects the three tokens and opens Request Party Roll from the WH40K
 *      scene controls: the selected tokens are ticked. Posting puts one card in chat.
 *   2. Each player sees a Roll button on their own row only, rolls it through their
 *      own roll dialog, and the row fills in place on every client. No other card posts.
 *   3. The GM rolls the Sentry's row; the summary names the passes and the best result.
 *   4. A hidden roll at Hard: the roll dialog opens on Hard; the players' card shows that
 *      a row was rolled but no result, and the players never receive the GM's copy,
 *      which shows every result.
 *
 * Each step records a `party-roll.flow` coverage key; keep PARTY_ROLL_FLOWS in sync
 * with the denominator in scripts/e2e-coverage.mjs.
 */

const PARTY_ROLL_FLOWS = [
    'gm-requests',
    'player-rolls-own-row',
    'second-player-rolls',
    'gm-rolls-npc-row',
    'filled-in-place',
    'hidden-public-card',
    'hidden-gm-copy',
] as const;

const PLAYER_ONE = 'E2E Party Player One';
const PLAYER_TWO = 'E2E Party Player Two';
const DIALOG = 'form.party-roll-dialog';

/** Select the given actors' tokens on the GM's canvas, as a GM would before calling a roll. */
async function controlTokens(gm: Page, actorIds: readonly string[]): Promise<void> {
    await gm.evaluate((ids) => {
        interface Placeable {
            actor: { id: string } | null;
            control: (options: { releaseOthers: boolean }) => boolean;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global has no browser-side types
        const g = globalThis as unknown as { canvas: { tokens: { placeables: Placeable[]; releaseAll: () => void } } };
        g.canvas.tokens.releaseAll();
        for (const token of g.canvas.tokens.placeables) if (token.actor !== null && ids.includes(token.actor.id)) token.control({ releaseOthers: false });
    }, actorIds);
}

/** Each row's state on a card, by character name, as the client renders the message content. */
async function rowStates(client: Page, messageId: string): Promise<Record<string, string>> {
    return client.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { messages: { get: (i: string) => { content: string } | undefined } } };
        const doc = new DOMParser().parseFromString(g.game.messages.get(id)?.content ?? '', 'text/html');
        const states: Record<string, string> = {};
        for (const row of doc.querySelectorAll<HTMLElement>('[data-party-roll-row]')) {
            states[row.querySelector('.tw-font-bold')?.textContent.trim() ?? ''] = row.dataset['partyRollState'] ?? '';
        }
        return states;
    }, messageId);
}

/** The card's summary line as the client renders it. */
async function summaryLine(client: Page, messageId: string): Promise<string> {
    return client.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { messages: { get: (i: string) => { content: string } | undefined } } };
        const doc = new DOMParser().parseFromString(g.game.messages.get(id)?.content ?? '', 'text/html');
        return doc.querySelector('[data-party-roll-summary]')?.textContent.replace(/\s+/gu, ' ').trim() ?? '';
    }, messageId);
}

/** Roll a row from the card with a fixed d100, through the client's own roll dialog. */
async function rollRow(client: Page, messageId: string, actorId: string, roll: number): Promise<string> {
    await clickInCard(client, messageId, `.roll-control__party-roll[data-actor-uuid$="${actorId}"]`);
    const dialog = await awaitRollDialog(client);
    await enterRoll(client, dialog, roll);
    await submitRoll(client, dialog);
    return dialog;
}

/** Open Request Party Roll from the WH40K scene controls. */
async function openRequest(gm: Page): Promise<string> {
    await gm.locator('#scene-controls [data-control="wh40k"]').first().click();
    await gm.locator('#scene-controls [data-tool="partyRoll"]').first().click();
    await gm.waitForSelector(DIALOG);
    return gm.evaluate((selector) => document.querySelector(selector)?.id ?? '', DIALOG);
}

test.describe.serial('GM party roll across clients (Tier B, DH2)', () => {
    test('two players and the GM fill one party roll card, open and hidden (#785)', async ({ page, openClient }) => {
        await joinOrSkip(page);
        await prepareStage(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': true });
        const oneId = await createPlayer(page, PLAYER_ONE);
        const twoId = await createPlayer(page, PLAYER_TWO);
        const acolyte = (name: string, owner: string, perception: number): object => ({
            name,
            type: 'dh2-character',
            img: 'icons/svg/mystery-man.svg',
            ownership: { default: 0, [owner]: 3 },
            prototypeToken: { actorLink: true },
            system: { gameSystem: 'dh2', characteristics: { perception: { base: perception, advance: 0, modifier: 0 } } },
        });
        const ilse = await createActor(page, { data: acolyte('Ilse Varn', oneId, 50) });
        const dorn = await createActor(page, { data: acolyte('Dorn Hask', twoId, 40) });
        const sentry = await createActor(page, {
            data: {
                name: 'Hab Sentry',
                type: 'dh2-npc',
                img: 'icons/svg/mystery-man.svg',
                prototypeToken: { actorLink: false },
                system: { gameSystem: 'dh2', characteristics: { perception: { base: 40 } } },
            },
        });
        const stage = await stageScene(page, 'Party roll across clients', [
            { actorId: ilse.id, x: 300, y: 300 },
            { actorId: dorn.id, x: 500, y: 300 },
            { actorId: sentry.id, x: 800, y: 300 },
        ]);
        try {
            const one = await openClient();
            expect(await joinAsUser(one, PLAYER_ONE), 'player one joins on their own client').toBe(true);
            await prepareStage(one);
            const two = await openClient();
            expect(await joinAsUser(two, PLAYER_TWO), 'player two joins on their own client').toBe(true);
            await prepareStage(two);

            /* ---- 1. The GM calls an Awareness test from the three selected tokens ---- */
            await controlTokens(page, [ilse.id, dorn.id, sentry.id]);
            const dialog = await openRequest(page);
            const ticked = await page.locator(`${DIALOG} input[name="participants"]:checked`).evaluateAll((inputs) =>
                inputs.map(
                    (input) =>
                        input
                            .closest('label')
                            ?.textContent.replace(/\(selected\)/u, '')
                            .trim() ?? '',
                ),
            );
            expect(ticked.sort(), 'the selected tokens are ticked').toEqual(['Dorn Hask', 'Hab Sentry', 'Ilse Varn']);
            await expect(page.locator(`${DIALOG} select[name="test"]`)).toHaveValue('skill:awareness');
            expect(await snapWindow(page, 'party-roll-request-dialog', dialog)).not.toBeNull();
            const gmBefore = await messageIds(page);
            const oneBefore = await messageIds(one);
            await page.locator(`${DIALOG} [data-action="post"]`).click();
            const card = await awaitCard(page, gmBefore, 'data-party-roll=');
            expect(await rowStates(page, card.id)).toEqual({ 'Ilse Varn': 'waiting', 'Dorn Hask': 'waiting', 'Hab Sentry': 'waiting' });
            expect(await snapCard(page, 'party-roll-posted', card.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'gm-requests');

            /* ---- 2. Each player rolls their own row ---- */
            await awaitCard(one, oneBefore, 'data-party-roll=');
            await showChatMessage(one, card.id);
            const oneButtons = one.locator(cardControl(card.id, '.roll-control__party-roll'));
            await expect(oneButtons, 'player one sees a Roll button on their own row only').toHaveCount(1);
            await expect(oneButtons).toHaveAttribute('data-actor-uuid', new RegExp(`${ilse.id}$`, 'u'));
            expect(await snapCard(one, 'party-roll-player-own-row', card.id)).not.toBeNull();
            await rollRow(one, card.id, ilse.id, 5);
            await expect.poll(async () => (await rowStates(page, card.id))['Ilse Varn'], { message: "Ilse's row fills" }).toBe('passed');
            recordCoverage('party-roll.flow', 'player-rolls-own-row');

            await showChatMessage(two, card.id);
            await expect(two.locator(cardControl(card.id, '.roll-control__party-roll')), 'player two sees only their own row').toHaveCount(1);
            await rollRow(two, card.id, dorn.id, 96);
            await expect.poll(async () => (await rowStates(page, card.id))['Dorn Hask'], { message: "Dorn's row fills" }).toBe('failed');
            recordCoverage('party-roll.flow', 'second-player-rolls');

            /* ---- 3. The GM rolls the Sentry's row ---- */
            await showChatMessage(page, card.id);
            await expect(page.locator(cardControl(card.id, '.roll-control__party-roll')), 'the GM may roll the remaining row').toHaveCount(1);
            await rollRow(page, card.id, sentry.id, 3);
            await expect.poll(async () => (await rowStates(page, card.id))['Hab Sentry'], { message: "the Sentry's row fills" }).toBe('passed');
            recordCoverage('party-roll.flow', 'gm-rolls-npc-row');

            await expect
                .poll(async () => summaryLine(one, card.id), { message: "the summary reaches player one's client" })
                .toMatch(/^2\/3 passed \(3 called\); best: /u);
            expect(await rowStates(one, card.id)).toEqual({ 'Ilse Varn': 'passed', 'Dorn Hask': 'failed', 'Hab Sentry': 'passed' });
            expect(await messageIds(page), 'the rolls filled the card; no card of their own').toEqual([...gmBefore, card.id]);
            expect(await snapCard(one, 'party-roll-filled', card.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'filled-in-place');

            /* ---- 4. A hidden roll at Hard ---- */
            await controlTokens(page, [ilse.id, dorn.id]);
            const hiddenDialog = await openRequest(page);
            await page.locator(`${DIALOG} select[name="difficulty"]`).selectOption('hard');
            await page.locator(`${DIALOG} input[name="hidden"]`).check();
            expect(await snapWindow(page, 'party-roll-request-hidden', hiddenDialog)).not.toBeNull();
            const gmBeforeHidden = await messageIds(page);
            const oneBeforeHidden = await messageIds(one);
            await page.locator(`${DIALOG} [data-action="post"]`).click();
            const hiddenCard = await awaitCard(page, gmBeforeHidden, 'data-party-roll-ledger="false"');
            const ledger = await awaitCard(page, gmBeforeHidden, 'data-party-roll-ledger="true"');

            const onePublic = await awaitCard(one, oneBeforeHidden, 'data-party-roll-ledger="false"');
            expect(onePublic.id).toBe(hiddenCard.id);
            await showChatMessage(one, hiddenCard.id);
            await clickInCard(one, hiddenCard.id, `.roll-control__party-roll[data-actor-uuid$="${ilse.id}"]`);
            const hardDialog = await awaitRollDialog(one);
            await expect(one.locator(`#${hardDialog} .urd-difficulty-picker`), 'the roll dialog opens on the GM’s difficulty').toContainText('Hard');
            await enterRoll(one, hardDialog, 4);
            await submitRoll(one, hardDialog);

            await expect
                .poll(async () => (await rowStates(one, hiddenCard.id))['Ilse Varn'], { message: "player one's card shows the row rolled" })
                .toBe('rolled');
            const publicHtml = await one.evaluate((id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                const g = globalThis as unknown as { game: { messages: { get: (i: string) => { content: string } | undefined } } };
                return g.game.messages.get(id)?.content ?? '';
            }, hiddenCard.id);
            expect(publicHtml, 'no result on the players’ card').not.toMatch(/DoS|DoF| vs /u);
            // Foundry delivers a whisper to every client and hides it from non-recipients, so
            // the check is what the player is shown, not what their client holds.
            const ledgerVisibleToOne = await one.evaluate((id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                const g = globalThis as unknown as { game: { messages: { get: (i: string) => { visible: boolean } | undefined } } };
                return g.game.messages.get(id)?.visible ?? false;
            }, ledger.id);
            expect(ledgerVisibleToOne, 'the GM copy is not visible to a player').toBe(false);
            await expect(one.locator(`[data-message-id="${ledger.id}"]`), 'the GM copy is never rendered for a player').toHaveCount(0);
            expect(await snapCard(one, 'party-roll-hidden-public', hiddenCard.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'hidden-public-card');

            await expect.poll(async () => (await rowStates(page, ledger.id))['Ilse Varn'], { message: 'the GM copy shows the result' }).toBe('passed');
            expect(await rowStates(page, ledger.id)).toEqual({ 'Ilse Varn': 'passed', 'Dorn Hask': 'waiting' });
            expect(await snapCard(page, 'party-roll-hidden-gm-copy', ledger.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'hidden-gm-copy');
            expect(PARTY_ROLL_FLOWS).toHaveLength(7);
        } finally {
            await restoreSettings(page, settings);
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { scenes: [stage.sceneId], actors: [ilse.id, dorn.id, sentry.id], users: [oneId, twoId] });
        }
    });
});
