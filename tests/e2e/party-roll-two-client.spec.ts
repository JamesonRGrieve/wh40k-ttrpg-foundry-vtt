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
 *   4. A hidden roll at Hard: the roll dialog opens on Hard. Player one uses the digital
 *      roll and player two enters dice; both cards show only that a row was rolled. The
 *      players' clients are watched throughout: no socket message, chat message or
 *      stored setting of theirs holds a result. The GM's card shows both results, and
 *      still does after the GM reloads.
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
    'hidden-gm-view',
    'hidden-nothing-sent',
    'hidden-survives-reload',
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

/** Each row's state on a card as the client's chat log shows it: a GM's client draws a hidden roll's results in. */
async function shownStates(client: Page, messageId: string): Promise<Record<string, string>> {
    await showChatMessage(client, messageId);
    return client
        .locator(cardControl(messageId, '[data-party-roll-row]'))
        .evaluateAll((rows) =>
            Object.fromEntries(
                rows.map((row) => [
                    row.querySelector('.tw-font-bold')?.textContent.trim() ?? '',
                    row instanceof HTMLElement ? row.dataset['partyRollState'] ?? '' : '',
                ]),
            ),
        );
}

/** Record every socket message this client receives from now on. */
async function recordSocket(client: Page): Promise<void> {
    await client.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game.socket` has no browser-side types
        const g = globalThis as unknown as { game: { socket: { onAny: (listener: (...args: object[]) => void) => void } }; partyRollTraffic: string[] };
        g.partyRollTraffic = [];
        g.game.socket.onAny((...args) => g.partyRollTraffic.push(JSON.stringify(args)));
    });
}

/** What a client holds of a hidden roll: the traffic it received, its copy of the card, and its own stored results. */
async function heldByClient(client: Page, messageId: string): Promise<{ traffic: string[]; card: string; stored: string }> {
    return client.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as {
            game: { messages: { get: (i: string) => object | undefined }; settings: { get: (scope: string, key: string) => string } };
            partyRollTraffic: string[];
        };
        return {
            traffic: g.partyRollTraffic,
            card: JSON.stringify(g.game.messages.get(id) ?? {}),
            stored: g.game.settings.get('wh40k-rpg', 'party-roll-secrets'),
        };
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
            await recordSocket(one);
            await recordSocket(two);
            await page.locator(`${DIALOG} [data-action="post"]`).click();
            const hiddenCard = await awaitCard(page, gmBeforeHidden, 'data-party-roll=');
            expect((await awaitCard(one, oneBeforeHidden, 'data-party-roll=')).id).toBe(hiddenCard.id);

            await clickInCard(one, hiddenCard.id, `.roll-control__party-roll[data-actor-uuid$="${ilse.id}"]`);
            const hardDialog = await awaitRollDialog(one);
            await expect(one.locator(`#${hardDialog} .urd-difficulty-picker`), 'the roll dialog opens on the GM’s difficulty').toContainText('Hard');
            await one.locator(`#${hardDialog} [data-action="systemRoll"]`).click();
            await one.waitForSelector(`#${hardDialog}`, { state: 'detached' });
            await rollRow(two, hiddenCard.id, dorn.id, 96);

            const rolled = { 'Ilse Varn': 'rolled', 'Dorn Hask': 'rolled' };
            await expect.poll(async () => rowStates(one, hiddenCard.id), { message: "player one's card shows both rows rolled" }).toEqual(rolled);
            await expect.poll(async () => rowStates(two, hiddenCard.id), { message: "player two's card shows both rows rolled" }).toEqual(rolled);
            expect(await shownStates(one, hiddenCard.id), 'the card drawn for a player adds nothing').toEqual(rolled);
            expect(await snapCard(one, 'party-roll-hidden-public', hiddenCard.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'hidden-public-card');

            await expect.poll(async () => (await shownStates(page, hiddenCard.id))['Dorn Hask'], { message: "the GM sees Dorn's failure" }).toBe('failed');
            const gmStates = await shownStates(page, hiddenCard.id);
            expect(gmStates['Ilse Varn'], "the GM sees Ilse's result").toMatch(/^(?:passed|failed)$/u);
            await expect(page.locator(cardControl(hiddenCard.id, '[data-party-roll-hidden]'))).toHaveText('Only GMs see the results');
            await expect(page.locator(cardControl(hiddenCard.id, `[data-party-roll-row$="${ilse.id}"]`)), 'with the die and the target').toContainText(
                /\d+ vs \d+/u,
            );
            expect(await messageIds(page), 'one card, and no whispered copy').toEqual([...gmBeforeHidden, hiddenCard.id]);
            expect(await snapCard(page, 'party-roll-hidden-gm-view', hiddenCard.id)).not.toBeNull();
            recordCoverage('party-roll.flow', 'hidden-gm-view');

            /* ---- The players' clients never held a result ---- */
            for (const client of [one, two]) {
                const held = await heldByClient(client, hiddenCard.id);
                expect(
                    held.traffic.some((message) => message.includes(hiddenCard.id)),
                    "the recorder saw the card's updates",
                ).toBe(true);
                for (const message of [...held.traffic, held.card]) {
                    expect(message).not.toContain('partyRollSecrets');
                    expect(message).not.toContain('partyRollHidden');
                    expect(message).not.toMatch(/"(?:dos|dof)\\*"/u);
                }
                expect(held.stored).toBe('[]');
            }
            recordCoverage('party-roll.flow', 'hidden-nothing-sent');

            /* ---- The GM's results outlast a reload ---- */
            await page.reload();
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            await page.waitForFunction(() => (globalThis as unknown as { game?: { ready?: boolean } }).game?.ready === true, null, { timeout: 120_000 });
            await prepareStage(page);
            await expect.poll(async () => shownStates(page, hiddenCard.id), { message: 'the results are still there' }).toEqual(gmStates);
            recordCoverage('party-roll.flow', 'hidden-survives-reload');
            expect(PARTY_ROLL_FLOWS).toHaveLength(9);
        } finally {
            await restoreSettings(page, settings);
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { scenes: [stage.sceneId], actors: [ilse.id, dorn.id, sentry.id], users: [oneId, twoId] });
        }
    });
});
