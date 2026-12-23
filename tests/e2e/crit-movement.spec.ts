import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: a Critical Effect that throws the target is rolled, stated on the damage card,
 * and moved by the GM (#767).
 *
 * The target has no wounds left, so all of each hit is Critical damage, read on the DH2
 * Critical Effects rows (Toughness 10: each hit's Critical damage is its total less 1):
 *
 * - Explosive, Body, severity 1: "flings the target backwards 1d5 metres". The card states
 *   the distance; **Move Token** moves the token that far straight away from the shooter,
 *   who stands due west of it.
 * - Explosive, Body, severity 2, with a wall 0.8 m east of the target: the token stops short
 *   of the wall, half a square before it.
 * - Explosive, Leg, severity 4: 1d5 metres in the direction the Scatter Diagram
 *   gives. The card draws the diagram with the rolled direction marked, and the
 *   token moves the rolled distance.
 *
 * Grid: 100 px = 1 m. The shooter stands at (300, 500); the target 3 m east.
 *
 * Each flow records under `crit-movement.flow`. Keys MUST match CRIT_MOVEMENT_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const CRIT_MOVEMENT_FLOWS = [
    'thrown-card-states-distance',
    'away-moves-token-from-attacker',
    'wall-stops-thrown-token',
    'scatter-card-draws-diagram',
    'scatter-moves-token-rolled-distance',
] as const;
type FlowName = (typeof CRIT_MOVEMENT_FLOWS)[number];

/** Pixels per metre on the harness scene. */
const PX_PER_METRE = 100;

const TOKENS = [
    { key: 'shooter', name: 'Crit Thrower', type: 'dh2-character', x: 300, y: 500 },
    {
        key: 'target',
        name: 'Thrown Target',
        type: 'dh2-npc',
        x: 600,
        y: 500,
        system: { wounds: { value: 0, max: 10, critical: 0 }, characteristics: { toughness: { base: 10 }, strength: { base: 10 }, agility: { base: 10 } } },
    },
];

/** The thrown block of a damage card, as its button carries it. */
interface ThrownView {
    messageId: string;
    direction: string;
    metres: number;
    scatter: number;
    text: string;
    diagramRolled: string;
}

/** A token's position on the scene, read from its document. */
async function tokenAt(page: Page, tokenId: string): Promise<{ x: number; y: number }> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime canvas global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { canvas: { scene: { tokens: { get: (i: string) => { x: number; y: number } | undefined } } } };
        const token = g.canvas.scene.tokens.get(id);
        return { x: token?.x ?? Number.NaN, y: token?.y ?? Number.NaN };
    }, tokenId);
}

/** The UUID of the actor a scene token carries (an unlinked token has its own). */
async function tokenActorUuid(page: Page, tokenId: string): Promise<string> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime canvas global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { canvas: { tokens: { get: (i: string) => { actor: { uuid: string } | null } | undefined } } };
        return g.canvas.tokens.get(id)?.actor?.uuid ?? '';
    }, tokenId);
}

/** A hit to apply through the Assign Damage dialog. */
interface ThrowingHit {
    target: string;
    attacker: string;
    location: string;
    damageType: string;
    damage: number;
}

/**
 * Post a card holding only a damage card's Assign Damage control for `hit`, apply it through
 * the dialog, and return the thrown block of the result card it posts; null when none does.
 */
async function applyThrowingHit(page: Page, hit: ThrowingHit): Promise<ThrownView | null> {
    const control = await page.evaluate(async (h: ThrowingHit) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime ChatMessage global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { ChatMessage: { create: (d: object) => Promise<{ id: string }> } };
        const content =
            `<div class="wh40k-rpg"><button type="button" class="roll-control__assign-damage" data-hit-index="0" data-location="${h.location}" ` +
            `data-total-damage="${h.damage}" data-total-penetration="0" data-total-fatigue="0" data-damage-type="${h.damageType}" ` +
            `data-target-uuid="${h.target}" data-attacker-uuid="${h.attacker}"><span>Assign Damage</span></button></div>`;
        return (await g.ChatMessage.create({ content })).id;
    }, hit);
    await page.evaluate((id: string) => {
        document.querySelector<HTMLButtonElement>(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__assign-damage`)?.click();
    }, control);
    const dialog = page.locator('select[name="hit.damageType"]').first();
    await dialog.waitFor({ timeout: scaledMs(15_000) });
    const dialogId = await dialog.evaluate((el: HTMLSelectElement) => el.closest('.application')?.id ?? '');
    await page.locator(`#${dialogId} [data-roll-dialog-footer] [data-action="roll"]`).click();
    await page.waitForSelector(`#${dialogId}`, { state: 'detached' });
    return page.evaluate(async () => {
        const thrownCard = (): HTMLElement | null =>
            [...document.querySelectorAll<HTMLElement>('#sidebar .chat-log .message')]
                .filter((m) => m.querySelector('.roll-control__crit-move:not([disabled])') !== null)
                .at(-1) ?? null;
        await globalThis.wh40kE2E.pollUntil(() => thrownCard() !== null, 20000);
        const card = thrownCard();
        const block = card?.querySelector<HTMLElement>('[data-crit-movement]');
        const button = card?.querySelector<HTMLButtonElement>('.roll-control__crit-move');
        if (card === null || block === null || block === undefined || button === null || button === undefined) return null;
        return {
            messageId: card.dataset['messageId'] ?? '',
            direction: block.dataset['critMovement'] ?? '',
            metres: Number(button.dataset['metres']),
            scatter: Number(button.dataset['scatter']),
            text: block.querySelector<HTMLElement>('[data-crit-movement-text]')?.innerText.trim() ?? '',
            diagramRolled: block.querySelector<HTMLElement>('[data-crit-movement-rolled]')?.dataset['critMovementRolled'] ?? '',
        };
    });
}

/** Click the card's Move Token and wait for the token's move to finish; returns where it ends. */
async function moveFromCard(page: Page, messageId: string, tokenId: string): Promise<{ x: number; y: number }> {
    const before = await tokenAt(page, tokenId);
    await page.evaluate(
        async (a: { messageId: string; tokenId: string; x: number; y: number }) => {
            document.querySelector<HTMLButtonElement>(`#sidebar .chat-log .message[data-message-id="${a.messageId}"] .roll-control__crit-move`)?.click();
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime canvas global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                canvas: {
                    scene: { tokens: { get: (i: string) => { x: number; y: number } | undefined } };
                    tokens: { get: (i: string) => { movementAnimationPromise: Promise<void> | null } | undefined };
                };
            };
            await globalThis.wh40kE2E.pollUntil(() => {
                const token = g.canvas.scene.tokens.get(a.tokenId);
                return token !== undefined && (token.x !== a.x || token.y !== a.y);
            }, 10000);
            // The position read while the token animates is part way along: wait for the move to end.
            await g.canvas.tokens.get(a.tokenId)?.movementAnimationPromise;
        },
        { messageId, tokenId, ...before },
    );
    return tokenAt(page, tokenId);
}

/** Make a wall across the scene at `x`; returns its id. */
async function addWall(page: Page, sceneId: string, x: number): Promise<string> {
    return page.evaluate(
        async (a: { sceneId: string; x: number }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { scenes: { get: (i: string) => { createEmbeddedDocuments: (t: string, d: object[]) => Promise<Array<{ id: string }>> } | undefined } };
            };
            const created = await g.game.scenes.get(a.sceneId)?.createEmbeddedDocuments('Wall', [{ c: [a.x, 0, a.x, 2000] }]);
            return created?.at(0)?.id ?? '';
        },
        { sceneId, x },
    );
}

/** Remove a wall from the scene. */
async function removeWall(page: Page, sceneId: string, wallId: string): Promise<void> {
    await page.evaluate(
        async (a: { sceneId: string; wallId: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: { scenes: { get: (i: string) => { deleteEmbeddedDocuments: (t: string, ids: string[]) => Promise<object[]> } | undefined } };
            };
            await g.game.scenes.get(a.sceneId)?.deleteEmbeddedDocuments('Wall', [a.wallId]);
        },
        { sceneId, wallId },
    );
}

/** Capture one chat message, popped out of the sidebar so nothing covers it. */
async function snapMessage(page: Page, label: string, messageId: string): Promise<void> {
    await snap(page, label, { selector: await popOutChatMessage(page, messageId) });
}

test.describe.serial('critical effects that throw the target (Tier B, #767)', () => {
    test.setTimeout(scaledMs(240_000));
    test('the card states the throw, and Move Token moves the token away, short of a wall, or along the scatter', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 3000, height: 2000, tokens }), TOKENS);
            const targetToken = scene.tokens['target'] ?? '';
            const target = await tokenActorUuid(page, targetToken);
            const attacker = await tokenActorUuid(page, scene.tokens['shooter'] ?? '');
            const hit = (location: string, damage: number): ThrowingHit => ({ target, attacker, location, damageType: 'explosive', damage });

            // --- Severity 1, Body: thrown straight away from the shooter -------------------------
            const away = await applyThrowingHit(page, hit('body', 2));
            pass(
                'thrown-card-states-distance',
                away?.direction === 'away' && away.metres >= 1 && away.metres <= 5 && away.text.includes(`${away.metres} m`),
                `card ${JSON.stringify(away)}`,
            );
            if (away !== null) {
                await snapMessage(page, 'crit-movement-away-card', away.messageId);
                const origin = await tokenAt(page, targetToken);
                const end = await moveFromCard(page, away.messageId, targetToken);
                const dx = end.x - origin.x;
                const dy = end.y - origin.y;
                pass(
                    'away-moves-token-from-attacker',
                    Math.abs(dx - away.metres * PX_PER_METRE) <= 2 && Math.abs(dy) <= 2,
                    `moved (${dx}, ${dy}) for ${away.metres} m`,
                );
            } else {
                pass('away-moves-token-from-attacker', false, 'no thrown card for the Body hit');
            }

            // --- Severity 2, Body, a wall 0.8 m east of the target: stops half a square short --
            const start = await tokenAt(page, targetToken);
            const centreX = start.x + PX_PER_METRE / 2;
            const wallX = centreX + 80;
            const wall = await addWall(page, scene.sceneId, wallX);
            const blocked = await applyThrowingHit(page, hit('body', 2));
            if (blocked !== null) {
                const end = await moveFromCard(page, blocked.messageId, targetToken);
                const endCentre = end.x + PX_PER_METRE / 2;
                pass(
                    'wall-stops-thrown-token',
                    blocked.direction === 'away' && end.x > start.x && endCentre < wallX && Math.abs(endCentre - (wallX - PX_PER_METRE / 2)) <= 2,
                    `card ${JSON.stringify(blocked)}; centre ${centreX} -> ${endCentre}, wall at ${wallX}`,
                );
                await snap(page, 'crit-movement-wall-stop', { fullPage: true, closeWindows: true });
            } else {
                pass('wall-stops-thrown-token', false, 'no thrown card for the second Body hit');
            }
            await removeWall(page, scene.sceneId, wall);

            // --- Severity 4, Leg: thrown along a scatter roll ------------------------------------
            const scatter = await applyThrowingHit(page, hit('leftLeg', 3));
            pass(
                'scatter-card-draws-diagram',
                scatter?.direction === 'scatter' && scatter.scatter >= 1 && scatter.scatter <= 10 && scatter.diagramRolled === String(scatter.scatter),
                `card ${JSON.stringify(scatter)}`,
            );
            if (scatter !== null) {
                await snapMessage(page, 'crit-movement-scatter-card', scatter.messageId);
                const from = await tokenAt(page, targetToken);
                const to = await moveFromCard(page, scatter.messageId, targetToken);
                const moved = Math.hypot(to.x - from.x, to.y - from.y);
                pass(
                    'scatter-moves-token-rolled-distance',
                    Math.abs(moved - scatter.metres * PX_PER_METRE) <= 3,
                    `moved ${moved.toFixed(1)} px for ${scatter.metres} m on direction ${scatter.scatter}`,
                );
            } else {
                pass('scatter-moves-token-rolled-distance', false, 'no thrown card for the Leg hit');
            }
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of CRIT_MOVEMENT_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('crit-movement.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
