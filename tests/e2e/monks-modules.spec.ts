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
    snapWindow,
    stageScene,
    submitRoll,
    viewScene,
} from './combat-resolution-flow';
import { canvasClip } from './lib/canvas-capture';
import { showChatMessage } from './lib/chat-capture';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: this system with the real Monk's modules (ironmonk108) switched on.
 *
 * Needs the module cache (`scripts/install-e2e-monks.sh`) and a world started with
 * `E2E_MONKS=1`; without them it skips.
 */

const MODULES = [
    'always-hp',
    'breaktime',
    'monks-hotbar-expansion',
    'monks-active-tiles',
    'monks-bloodsplats',
    'monks-combat-details',
    'monks-common-display',
    'monks-enhanced-journal',
    'monks-little-details',
    'monks-player-settings',
    'monks-scene-navigation',
    'monks-sound-enhancements',
    'monks-tokenbar',
    'monks-wall-enhancement',
    'multiple-document-selection',
] as const;

/** One token's outcome on a TokenBar card. */
interface TokenOutcome {
    name: string;
    passed: boolean | string | null;
    total: number | null;
}

interface TokenBarFlagToken {
    name: string;
    passed?: boolean | string;
    total?: number;
    roll?: { total: number };
}

async function joinWithModules(page: Page): Promise<void> {
    await joinOrSkip(page);
    const missing = await page.evaluate((ids) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { modules: { get: (id: string) => { active: boolean } | undefined } } };
        return ids.filter((id) => g.game.modules.get(id)?.active !== true);
    }, MODULES);
    test.skip(missing.length > 0, `Monk's modules not active: ${missing.join(', ')}`);
    await prepareStage(page);
}

/** The outcomes on a TokenBar card, by the module's own flags. */
async function outcomes(page: Page, messageId: string): Promise<TokenOutcome[]> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as {
            game: { messages: { get: (i: string) => { flags: { 'monks-tokenbar'?: Record<string, TokenBarFlagToken> } } | undefined } };
        };
        return Object.entries(g.game.messages.get(id)?.flags['monks-tokenbar'] ?? {})
            .filter(([key]) => key.startsWith('token'))
            .map(([, token]) => ({ name: token.name, passed: token.passed ?? null, total: token.roll?.total ?? null }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, messageId);
}

/** Post a request through the module's macro API for every token on the scene. */
async function requestRoll(page: Page, options: object): Promise<void> {
    await page.evaluate(async (opts) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` / `canvas` globals have no browser-side types
        const g = globalThis as unknown as {
            canvas: { tokens: { placeables: object[] } };
            game: { MonksTokenBar: { requestRoll: (tokens: object[], options: object) => Promise<object | undefined> } };
        };
        await g.game.MonksTokenBar.requestRoll([...g.canvas.tokens.placeables], { silent: true, ...opts });
    }, options);
}

async function totalExperience(page: Page, actorId: string): Promise<number> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { actors: { get: (i: string) => { system: { experience: { total: number } } } } } };
        return g.game.actors.get(id).system.experience.total;
    }, actorId);
}

/** Open the module's Assign XP window for the scene's tokens. The world has no player, so characters without one share too. */
async function openAssignXp(page: Page, xp: number): Promise<void> {
    await page.evaluate(async (amount) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` / `canvas` globals have no browser-side types
        const g = globalThis as unknown as {
            canvas: { tokens: { placeables: object[] } };
            game: {
                settings: { set: (module: string, key: string, value: boolean) => Promise<boolean> };
                MonksTokenBar: { assignXP: (tokens: object[], options: object) => Promise<object | undefined> };
            };
        };
        await g.game.settings.set('monks-tokenbar', 'npc-xp-sharing', true);
        await g.game.MonksTokenBar.assignXP([...g.canvas.tokens.placeables], { xp: amount, dividexp: 'no-split' });
    }, xp);
    await page.waitForSelector('#assignexperience');
}

const acolyte = {
    name: 'Ilse Varn',
    type: 'dh2-character',
    img: 'icons/svg/mystery-man.svg',
    prototypeToken: { actorLink: true },
    system: {
        gameSystem: 'dh2',
        throneGelt: 120,
        wounds: { max: 10, value: 10 },
        characteristics: { perception: { base: 50, advance: 0, modifier: 0 }, strength: { base: 100, advance: 0, modifier: 0 } },
    },
};
const sentry = {
    name: 'Hab Sentry',
    type: 'dh2-npc',
    img: 'icons/svg/mystery-man.svg',
    prototypeToken: { actorLink: true },
    system: { gameSystem: 'dh2', wounds: { max: 8, value: 8 }, characteristics: { perception: { base: 40 }, strength: { base: 5 } } },
};

test.describe("Monk's modules (Tier B, DH2)", () => {
    test.setTimeout(scaledMs(240_000));
    test('TokenBar requests, contests and experience follow the rules here', async ({ page }) => {
        await joinWithModules(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': true });
        const pc = await createActor(page, { data: acolyte });
        const npc = await createActor(page, { data: sentry });
        const stage = await stageScene(page, 'Monks TokenBar', [
            { actorId: pc.id, x: 300, y: 300 },
            { actorId: npc.id, x: 600, y: 300 },
        ]);
        try {
            /* ---- The request dialog lists this system's tests ---- */
            const appId = await page.evaluate(async () => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` / `canvas` globals have no browser-side types
                const g = globalThis as unknown as {
                    canvas: { tokens: { placeables: object[] } };
                    game: { MonksTokenBar: { requestRoll: (tokens: object[], options: object) => Promise<{ id: string; close: () => Promise<object> }> } };
                };
                return (await g.game.MonksTokenBar.requestRoll([...g.canvas.tokens.placeables], {})).id;
            });
            await page.waitForSelector(`#${appId}`);
            await expect(page.locator(`#${appId}`)).toContainText('Awareness');
            await expect(page.locator(`#${appId}`)).toContainText('Weapon Skill');
            expect(await snapWindow(page, 'monks-tokenbar-request', appId)).not.toBeNull();
            await page.locator(`#${appId} [data-action="close"]`).first().click();

            /* ---- Rolled at once: each row judged against that actor's own target ---- */
            let before = await messageIds(page);
            await requestRoll(page, { request: [{ type: 'ability', key: 'strength' }], fastForward: true });
            const quick = await awaitCard(page, before, 'monks-tokenbar');
            await expect.poll(async () => (await outcomes(page, quick.id)).every(({ total }) => total !== null)).toBe(true);
            for (const { name, passed, total } of await outcomes(page, quick.id)) {
                const target = name === 'Ilse Varn' ? 100 : 5;
                expect(passed, `${name} rolled ${String(total)} against ${target}`).toBe((total ?? 0) === 1 || ((total ?? 0) <= target && total !== 100));
            }
            expect(await snapCard(page, 'monks-tokenbar-rolled', quick.id)).not.toBeNull();

            /* ---- Rolled from the card: the actor's own dialog opens, with the DC as a modifier ---- */
            before = await messageIds(page);
            await requestRoll(page, { request: [{ type: 'skill', key: 'awareness' }], dc: 10 });
            const card = await awaitCard(page, before, 'monks-tokenbar');
            await page
                .locator(`${await showChatMessage(page, card.id)} .item[data-item-id] .item-roll`)
                .first()
                .click();
            const dialog = await awaitRollDialog(page);
            await expect(page.locator(`#${dialog}`)).toContainText('Request modifier');
            expect(await snapWindow(page, 'monks-tokenbar-roll-dialog', dialog)).not.toBeNull();
            await enterRoll(page, dialog, 5);
            await submitRoll(page, dialog);
            await expect.poll(async () => (await outcomes(page, card.id)).filter(({ passed }) => passed === true).length).toBe(1);
            expect(await messageIds(page), 'no card of our own is posted').toEqual([...before, card.id]);

            /* ---- A contest goes to the side the opposed-test rules give it to ---- */
            before = await messageIds(page);
            await page.evaluate(async () => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` / `canvas` globals have no browser-side types
                const g = globalThis as unknown as {
                    canvas: { tokens: { placeables: Array<{ name: string }> } };
                    game: { MonksTokenBar: { requestContestedRoll: (a: object, b: object, options: object) => Promise<object | undefined> } };
                };
                const [one, two] = g.canvas.tokens.placeables;
                const request = { type: 'ability', key: 'strength' };
                await g.game.MonksTokenBar.requestContestedRoll({ token: one, request }, { token: two, request }, { silent: true, fastForward: true });
            });
            const contest = await awaitCard(page, before, 'contested');
            await expect.poll(async () => (await outcomes(page, contest.id)).every(({ total }) => total !== null)).toBe(true);
            const sides = await outcomes(page, contest.id);
            // The card compares the ranks; a tie, two failures included, has no winner.
            const lead = (sides[0]?.total ?? 0) - (sides[1]?.total ?? 0);
            const verdicts = [lead, -lead].map((by) => ['failed', 'tied', 'won'][Math.sign(by) + 1]);
            await expect
                .poll(async () => (await outcomes(page, contest.id)).map(({ passed }) => passed))
                .toEqual(verdicts);
            expect(await snapCard(page, 'monks-tokenbar-contested', contest.id)).not.toBeNull();

            /* ---- Assign XP adds to the character's total ---- */
            const xpBefore = await totalExperience(page, pc.id);
            before = await messageIds(page);
            await openAssignXp(page, 150);
            const xpWindow = page.locator('#assignexperience');
            await expect(xpWindow.locator('.actor-list'), 'a new character is on the party side').toContainText('Ilse Varn');
            expect(await snapWindow(page, 'monks-tokenbar-assign-xp', 'assignexperience')).not.toBeNull();
            await xpWindow.locator('[data-action="assignXP"]').click();
            const award = await awaitCard(page, before, 'assignxp');
            await page.locator(`${await showChatMessage(page, award.id)} .assign-all`).click();
            await expect.poll(async () => totalExperience(page, pc.id)).toBe(xpBefore + 150);
        } finally {
            await viewScene(page, stage.previousSceneId);
            // The module's card reads its actors when the log is drawn, so the cards go first.
            await deleteDocuments(page, { messages: await messageIds(page), scenes: [stage.sceneId], actors: [pc.id, npc.id] });
            await restoreSettings(page, settings);
        }
    });

    test('damage, defeat, statuses, money and sounds reach our actors', async ({ page }) => {
        await joinWithModules(page);
        const pc = await createActor(page, { data: acolyte });
        const npc = await createActor(page, { data: sentry });
        const stage = await stageScene(page, 'Monks combat', [
            { actorId: pc.id, x: 300, y: 300 },
            { actorId: npc.id, x: 600, y: 300 },
        ]);
        try {
            const result = await page.evaluate(
                async ({ pcId, npcId }) => {
                    interface ActorLike {
                        id: string;
                        system: { wounds: { value: number; critical: number } };
                        applyDamage: (amount: number, multiplier: number) => Promise<object>;
                        toggleStatusEffect: (id: string, options: object) => Promise<object>;
                    }
                    interface TokenLike {
                        actor: ActorLike;
                        document: { id: string };
                    }
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals have no browser-side types
                    const g = globalThis as unknown as {
                        CONFIG: { statusEffects: Array<{ id: string }> };
                        Combat: {
                            create: (data: object) => Promise<{
                                id: string;
                                combatants: { contents: Array<{ actorId: string; defeated: boolean }> };
                                delete: () => Promise<object>;
                                createEmbeddedDocuments: (t: string, d: object[]) => Promise<object[]>;
                            }>;
                        };
                        canvas: { tokens: { placeables: TokenLike[] } };
                        game: {
                            actors: { get: (id: string) => ActorLike };
                            scenes: { viewed: { id: string } };
                            MonksBloodsplats: { isDefeated: (token: TokenLike) => boolean };
                            MonksEnhancedJournal: { currencies: Array<{ id: string }>; currencyname: string };
                        };
                    };
                    const npcActor = g.game.actors.get(npcId);
                    const combat = await g.Combat.create({ scene: g.game.scenes.viewed.id });
                    await combat.createEmbeddedDocuments(
                        'Combatant',
                        g.canvas.tokens.placeables.map((token) => ({ tokenId: token.document.id, actorId: token.actor.id, sceneId: g.game.scenes.viewed.id })),
                    );
                    await npcActor.applyDamage(3, 1);
                    const hurt = npcActor.system.wounds.value;
                    await npcActor.applyDamage(-2, 1);
                    const healed = npcActor.system.wounds.value;
                    await npcActor.applyDamage(20, 1);
                    await globalThis.wh40kE2E.waitFor(
                        () => combat.combatants.contents.find((c) => c.actorId === npcId)?.defeated === true,
                        'Combat Details to mark the NPC defeated',
                    );
                    await npcActor.toggleStatusEffect('dead', { active: true });
                    await g.game.actors.get(pcId).toggleStatusEffect('dead', { active: true });
                    const splat = (id: string): boolean =>
                        g.canvas.tokens.placeables.filter((t) => t.actor.id === id).some((t) => g.game.MonksBloodsplats.isDefeated(t));
                    const outcome = {
                        hurt,
                        healed,
                        critical: npcActor.system.wounds.critical,
                        npcSplat: splat(npcId),
                        pcSplat: splat(pcId),
                        statuses: g.CONFIG.statusEffects.map(({ id }) => id),
                        currencies: g.game.MonksEnhancedJournal.currencies.map(({ id }) => id),
                    };
                    await combat.delete();
                    return outcome;
                },
                { pcId: pc.id, npcId: npc.id },
            );
            expect(result).toMatchObject({ hurt: 5, healed: 7, critical: 13, npcSplat: true, pcSplat: false, currencies: ['throneGelt'] });
            expect(result.statuses).toContain('stunned');
            expect(new Set(result.statuses).size, 'no status is listed twice').toBe(result.statuses.length);
            const tokens = [
                { x: 350, y: 350 },
                { x: 650, y: 350 },
            ];
            const clip = await canvasClip(page, tokens, 150);
            expect(await snap(page, 'monks-bloodsplats-canvas', clip === null ? { selector: '#board' } : { clip, closeWindows: true })).not.toBeNull();

            const sheetId = await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                const g = globalThis as unknown as {
                    game: { actors: { get: (i: string) => { sheet: { id: string; render: (force: boolean) => Promise<object> } } } };
                };
                const { sheet } = g.game.actors.get(id);
                await sheet.render(true);
                return sheet.id;
            }, npc.id);
            await expect(page.locator(`#${sheetId} .mse-actor-sound`)).toHaveCount(1);
            expect(await snapWindow(page, 'monks-sounds-npc-sheet', sheetId)).not.toBeNull();
        } finally {
            await viewScene(page, stage.previousSceneId);
            await deleteDocuments(page, { scenes: [stage.sceneId], actors: [pc.id, npc.id] });
        }
    });
});
