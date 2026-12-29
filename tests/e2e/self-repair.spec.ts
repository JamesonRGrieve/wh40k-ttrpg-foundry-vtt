import type { Page } from '@playwright/test';
import { type HarnessScene, type HarnessTokenSpec, installAttackHarness } from './lib/attack-harness';
import { canvasClip } from './lib/canvas-capture';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { fixD100 } from './lib/dice';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: creatures that repair themselves in combat, and the Unnatural Characteristics
 * their traits give them, on the packs' own Necron Warrior.
 *
 * - The Warrior carries its printed traits, and its Strength Bonus counts Unnatural Strength.
 * - Wounded, it takes its Regeneration test at the start of its turn and heals on a pass.
 * - Dead, it keeps its body and tests when the round ends: a pass stands it up.
 * - The GM's **Failed** puts it back down, and **Passed** stands it up again.
 * - A test failed badly enough ends it; the body becomes its loot pile a round later.
 *
 * Keys MUST match SELF_REPAIR_FLOWS in scripts/e2e-coverage.mjs.
 */
const SELF_REPAIR_FLOWS = [
    'necron-carries-printed-traits',
    'unnatural-strength-counts',
    'regeneration-heals-at-turn-start',
    'dead-necron-keeps-its-body',
    'reanimation-stands-it-up',
    'gm-ruling-puts-it-down-and-up',
    'bad-failure-ends-it',
    'body-settles-a-round-later',
] as const;
type FlowName = (typeof SELF_REPAIR_FLOWS)[number];

const TOKENS: HarnessTokenSpec[] = [{ key: 'marine', name: 'Watching Marine', type: 'dw-character', x: 300, y: 500 }];

/** The Necron's state, read off its own token. */
interface NecronState {
    wounds: number;
    max: number;
    dead: boolean;
    hidden: boolean;
    traits: string[];
    strength: { total: number; bonus: number };
}

/** A compendium pack, as this spec searches one. */
interface ActorPack {
    metadata: { name: string; type: string };
    index: { contents: Array<{ _id: string; name: string }> };
    getDocument: (id: string) => Promise<{ toObject: () => object }>;
}

/** The runtime surface this spec drives. */
interface Runtime {
    game: {
        packs: { find: (test: (pack: ActorPack) => boolean) => ActorPack | undefined };
        scenes: { get: (id: string) => { createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>> } | undefined };
        combat: {
            combatant: { tokenId: string } | null;
            round: number;
            turns: Array<{ tokenId: string }>;
            nextTurn: () => Promise<object>;
            createEmbeddedDocuments: (type: string, data: object[]) => Promise<object[]>;
            startCombat: () => Promise<object>;
        } | null;
        messages: { contents: Array<{ id: string; getFlag: (scope: string, key: string) => object | undefined }> };
    };
    canvas: {
        tokens: {
            get: (id: string) =>
                | {
                      document: { hidden: boolean };
                      actor: {
                          statuses: Set<string>;
                          items: Array<{ type: string; name: string }>;
                          system: { wounds: { value: number; max: number }; characteristics: { strength: { total: number; bonus: number } } };
                          update: (data: object) => Promise<object>;
                          toggleStatusEffect: (id: string, options: object) => Promise<object>;
                      };
                  }
                | undefined;
        };
    };
    Actor: {
        create: (
            data: object,
        ) => Promise<{ id: string; delete: () => Promise<object>; getTokenDocument: (data: object) => Promise<{ toObject: () => object }> }>;
    };
    Combat: { create: (data: object) => Promise<object> };
}

/** Import the pack's Necron Warrior and place an unlinked token of it; returns its ids. */
async function placeWarrior(page: Page, sceneId: string): Promise<{ tokenId: string; actorId: string }> {
    return page.evaluate(
        async ({ sceneId: scene }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Runtime;
            // Deathwatch's own Necron Warrior, whichever of its actor packs holds it.
            const pack = g.game.packs.find(
                (p) => p.metadata.type === 'Actor' && p.metadata.name.startsWith('dw-') && p.index.contents.some((e) => e.name === 'Necron Warrior'),
            );
            const entry = pack?.index.contents.find((e) => e.name === 'Necron Warrior');
            if (pack === undefined || entry === undefined) throw new Error('no Necron Warrior in the pack');
            const actor = await g.Actor.create((await pack.getDocument(entry._id)).toObject());
            const token = await actor.getTokenDocument({ x: 600, y: 500, actorLink: false, hidden: false });
            const placed = (await g.game.scenes.get(scene)?.createEmbeddedDocuments('Token', [token.toObject()]))?.at(0);
            if (placed === undefined) throw new Error('the Necron token was not placed');
            await globalThis.wh40kE2E.pollUntil(() => g.canvas.tokens.get(placed.id) !== undefined, 20000);
            return { tokenId: placed.id, actorId: actor.id };
        },
        { sceneId },
    );
}

async function stateOf(page: Page, tokenId: string): Promise<NecronState> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const token = (globalThis as unknown as Runtime).canvas.tokens.get(id);
        if (token === undefined) throw new Error('the Necron token is gone');
        const { actor, document: doc } = token;
        const { strength } = actor.system.characteristics;
        return {
            wounds: actor.system.wounds.value,
            max: actor.system.wounds.max,
            dead: actor.statuses.has('dead'),
            hidden: doc.hidden,
            traits: actor.items.filter((i) => i.type === 'trait').map((i) => i.name),
            strength: { total: strength.total, bonus: strength.bonus },
        };
    }, tokenId);
}

/** Start a combat of the two tokens. */
async function startCombat(page: Page, sceneId: string, tokenIds: string[]): Promise<void> {
    await page.evaluate(
        async ({ scene, ids }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Runtime;
            await g.Combat.create({ scene, active: true });
            await g.game.combat?.createEmbeddedDocuments(
                'Combatant',
                ids.map((tokenId, i) => ({ tokenId, sceneId: scene, initiative: 20 - i })),
            );
            await g.game.combat?.startCombat();
        },
        { scene: sceneId, ids: tokenIds },
    );
}

/** Advance until the round after this one begins; the marine acts first, the Necron second. */
async function endRound(page: Page): Promise<void> {
    await page.evaluate(async () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Runtime;
        const from = g.game.combat?.round ?? 0;
        // Bounded: a combat of two never needs more than two steps to end its round.
        for (let i = 0; i < 4 && g.game.combat?.round === from; i++) {
            // eslint-disable-next-line no-await-in-loop -- each step must land before the next
            await g.game.combat.nextTurn();
        }
    });
}

/** Advance to the Necron's turn. */
async function toTurnOf(page: Page, tokenId: string): Promise<void> {
    await page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Runtime;
        for (let i = 0; i < 4 && g.game.combat?.combatant?.tokenId !== id; i++) {
            // eslint-disable-next-line no-await-in-loop -- each step must land before the next
            await g.game.combat?.nextTurn();
        }
    }, tokenId);
}

/** Capture the Necron's square on the map, with the card windows out of the way. */
async function snapNecron(page: Page, label: string): Promise<void> {
    const clip = await canvasClip(page, [{ x: 650, y: 550 }], 200);
    await snap(page, label, { closeWindows: true, ...(clip === null ? { selector: '#board' } : { clip }) });
    // The clip helper collapses the sidebar; the chat cards the test presses live in it.
    await page.evaluate(async () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `ui` global has no browser-side types
        (globalThis as unknown as { ui: { sidebar: { expand: () => void } } }).ui.sidebar.expand();
        await globalThis.wh40kE2E.settle(400);
    });
}

const recoveryCards = async (page: Page): Promise<string[]> =>
    page.evaluate(() =>
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        (globalThis as unknown as Runtime).game.messages.contents.filter((m) => m.getFlag('wh40k-rpg', 'recovery') !== undefined).map((m) => m.id),
    );

/** Wait for a self-repair card beyond `before`; returns its id. */
async function nextCard(page: Page, before: string[]): Promise<string> {
    let card: string | undefined;
    await expect
        .poll(
            async () => {
                card = (await recoveryCards(page)).find((id) => !before.includes(id));
                return card !== undefined;
            },
            { timeout: scaledMs(20_000), message: 'no self-repair card was posted' },
        )
        .toBe(true);
    return card ?? '';
}

/** The first row of a card: its outcome and text. */
async function rowOf(page: Page, messageId: string): Promise<{ outcome: string; text: string }> {
    const row = page.locator(`#sidebar .chat-log .message[data-message-id="${messageId}"] [data-recovery-row="0"]`);
    return { outcome: (await row.getAttribute('data-recovery-outcome')) ?? '', text: ((await row.textContent()) ?? '').replace(/\s+/g, ' ') };
}

/** Click a GM ruling on a card's first row and wait for the row to change. */
async function rule(page: Page, messageId: string, ruling: 'pass' | 'fail', outcome: string): Promise<void> {
    const message = `#sidebar .chat-log .message[data-message-id="${messageId}"]`;
    await page.evaluate((sel) => document.querySelector<HTMLElement>(sel)?.click(), `${message} [data-recovery-ruling="${ruling}"]`);
    await expect(page.locator(`${message} [data-recovery-row="0"]`)).toHaveAttribute('data-recovery-outcome', outcome, { timeout: scaledMs(15_000) });
}

test.describe.serial('self-repair: Regeneration and Reanimation in combat (Tier B)', () => {
    test.setTimeout(scaledMs(240_000));
    test('a Necron Warrior heals on its turn, stands up after death, and is ended by a bad failure', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        let actorId = '';
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1200, height: 1000, tokens }), TOKENS);
            const warrior = await placeWarrior(page, scene.sceneId);
            actorId = warrior.actorId;
            const { tokenId } = warrior;

            const fresh = await stateOf(page, tokenId);
            const printed = ['Regeneration', 'Reanimation Protocols', 'Unnatural', 'Undying', 'Machine'];
            pass(
                'necron-carries-printed-traits',
                printed.every((name) => fresh.traits.some((t) => t.includes(name))),
                JSON.stringify(fresh.traits),
            );
            pass('unnatural-strength-counts', fresh.strength.bonus === Math.floor(fresh.strength.total / 10) * 2, JSON.stringify(fresh.strength));

            // --- Regeneration (5): wounded, a passed test at the start of its turn heals 5 -------
            await startCombat(page, scene.sceneId, [scene.tokens['marine'] ?? '', tokenId]);
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                await (globalThis as unknown as Runtime).canvas.tokens.get(id)?.actor.update({ 'system.wounds.value': 3 });
            }, tokenId);
            let before = await recoveryCards(page);
            await fixD100(page, [10]);
            await toTurnOf(page, tokenId);
            const healed = await nextCard(page, before);
            await expect.poll(async () => (await stateOf(page, tokenId)).wounds, { timeout: scaledMs(10_000) }).toBe(8);
            pass('regeneration-heals-at-turn-start', (await rowOf(page, healed)).outcome === 'recovers', JSON.stringify(await rowOf(page, healed)));
            await snap(page, 'self-repair-regeneration-card', { selector: await popOutChatMessage(page, healed) });

            // --- Reanimation: dead, it keeps its body, and a pass at the round's end stands it up --
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const actor = (globalThis as unknown as Runtime).canvas.tokens.get(id)?.actor;
                await actor?.update({ 'system.wounds.value': 0 });
                await actor?.toggleStatusEffect('dead', { active: true, overlay: true });
            }, tokenId);
            const body = await stateOf(page, tokenId);
            pass('dead-necron-keeps-its-body', body.dead && !body.hidden, JSON.stringify(body));
            before = await recoveryCards(page);
            await fixD100(page, [5]);
            await endRound(page);
            const risen = await nextCard(page, before);
            await expect.poll(async () => (await stateOf(page, tokenId)).dead, { timeout: scaledMs(10_000) }).toBe(false);
            const standing = await stateOf(page, tokenId);
            pass('reanimation-stands-it-up', standing.wounds === 5, JSON.stringify(standing));
            await snap(page, 'self-repair-reanimation-card', { selector: await popOutChatMessage(page, risen) });
            await snapNecron(page, 'self-repair-necron-standing');

            // --- The GM overrules the roll both ways ----------------------------------------------
            await rule(page, risen, 'fail', 'fails');
            await expect.poll(async () => (await stateOf(page, tokenId)).dead, { timeout: scaledMs(10_000) }).toBe(true);
            await rule(page, risen, 'pass', 'recovers');
            await expect.poll(async () => (await stateOf(page, tokenId)).dead, { timeout: scaledMs(10_000) }).toBe(false);
            pass('gm-ruling-puts-it-down-and-up', (await rowOf(page, risen)).text.includes('GM ruling'), (await rowOf(page, risen)).text);
            await snap(page, 'self-repair-gm-ruling', { selector: await popOutChatMessage(page, risen) });

            // --- A failure by three degrees or more ends it; its body settles one round later --------
            await page.evaluate(async (id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                await (globalThis as unknown as Runtime).canvas.tokens.get(id)?.actor.toggleStatusEffect('dead', { active: true, overlay: true });
            }, tokenId);
            before = await recoveryCards(page);
            await fixD100(page, [99]);
            await endRound(page);
            const ended = await nextCard(page, before);
            pass('bad-failure-ends-it', (await rowOf(page, ended)).outcome === 'over', JSON.stringify(await rowOf(page, ended)));
            await snap(page, 'self-repair-down-for-good', { selector: await popOutChatMessage(page, ended) });
            const waiting = await stateOf(page, tokenId);
            before = await recoveryCards(page);
            await endRound(page);
            await expect.poll(async () => (await stateOf(page, tokenId)).hidden, { timeout: scaledMs(15_000) }).toBe(true);
            pass(
                'body-settles-a-round-later',
                !waiting.hidden && (await recoveryCards(page)).length === before.length,
                `hidden before: ${String(waiting.hidden)}`,
            );
            await snapNecron(page, 'self-repair-loot-pile');
        } finally {
            await page.evaluate(async (id) => {
                await globalThis.wh40kAttack.teardown();
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as { game: { actors: { get: (i: string) => { delete: () => Promise<object> } | undefined } } };
                await g.game.actors.get(id)?.delete();
            }, actorId);
        }

        const failures: string[] = [];
        for (const flow of SELF_REPAIR_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('self-repair.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
