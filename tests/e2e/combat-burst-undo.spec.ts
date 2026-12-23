import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness, leanWeapon } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: tonight's combat card changes on a live canvas, through the real attack path.
 *
 * - A DH2 Standard Attack shows its printed +10 on the card.
 * - A Full Auto burst rolls its damage onto its own attack card (no separate damage
 *   card), and **Apply all hits** applies every hit to the target at once, posting one
 *   result card with each hit and the totals.
 * - **Undo** on that result card puts the target's wounds back and strikes the card
 *   through as Undone.
 * - The evasion prompt's buttons size to their labels (no squeezed, wrapped labels).
 * - The evasion prompt warns that a Reaction loses a carried Full Aim.
 *
 * Grid: 100 px = 1 m. The shooter stands at (300, 500); the target 3 m east.
 *
 * Each flow records under `combat-burst.flow`. Keys MUST match COMBAT_BURST_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const COMBAT_BURST_FLOWS = [
    'standard-attack-plus-ten',
    'evasion-buttons-size-to-labels',
    'evasion-warns-reaction-loses-full-aim',
    'burst-damage-on-attack-card',
    'apply-all-hits-one-card',
    'apply-all-hits-wounds',
    'undo-restores-wounds',
] as const;
type FlowName = (typeof COMBAT_BURST_FLOWS)[number];

const dh2Weapon = (docId: string): string => compendiumUuid({ line: 'dh2', category: 'weapons' }, docId);
const LASGUN = dh2Weapon('z3A4b5C6d7E8f9G0');
const AUTOGUN = dh2Weapon('r5S6t7U8v9W0x1Y2');

const TOKENS = [
    {
        key: 'shooter',
        name: 'Burst Shooter',
        type: 'dh2-character',
        x: 300,
        y: 500,
        system: { characteristics: { ballisticSkill: { base: 60 } } },
        items: [leanWeapon('Lasgun', LASGUN, 30), leanWeapon('Autogun', AUTOGUN, 30)],
    },
    {
        key: 'target',
        name: 'Burst Target',
        type: 'dh2-npc',
        x: 600,
        y: 500,
        system: { wounds: { value: 40, max: 40, critical: 0 }, characteristics: { toughness: { base: 20 } } },
    },
];

/** The text and button hooks of a chat message, by id. */
async function messageView(page: Page, id: string): Promise<{ text: string; buttons: string[]; undone: boolean }> {
    return page.evaluate((messageId) => {
        const el = document.querySelector(`#sidebar .chat-log .message[data-message-id="${messageId}"]`);
        const buttons = [...(el?.querySelectorAll('button') ?? [])].map((b) => [...b.classList].find((c) => c.startsWith('roll-control__')) ?? '');
        return { text: el?.textContent.replace(/\s+/g, ' ') ?? '', buttons, undone: el?.textContent.includes('Undone') === true };
    }, id);
}

/** The target actor's wounds. */
async function woundsOf(page: Page, actorId: string): Promise<number> {
    return page.evaluate((id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: { tokens: { placeables: Array<{ actor: { id: string; system: { wounds: { value: number } } } | null }> } };
        };
        return g.canvas.tokens.placeables.find((t) => t.actor?.id === id)?.actor?.system.wounds.value ?? -1;
    }, actorId);
}

/** The whispered evasion prompt that followed an attack, if any. */
async function evasionPrompt(page: Page, since: readonly string[]): Promise<string | null> {
    return page.evaluate((ids) => {
        for (const id of ids) {
            if (document.querySelector(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__take-hit`) !== null) return id;
        }
        return null;
    }, since);
}

/** Capture one chat message, popped out of the sidebar so nothing covers it. */
async function snapMessage(page: Page, label: string, messageId: string): Promise<void> {
    await snap(page, label, { selector: await popOutChatMessage(page, messageId) });
}

/** Click the confirmation dialog's Confirm (Undo asks first). */
async function confirmDialog(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await globalThis.wh40kE2E.pollUntil(() => document.querySelector('.confirmation-dialog [data-action="confirm"]') !== null, 8000);
        document.querySelector<HTMLButtonElement>('.confirmation-dialog [data-action="confirm"]')?.click();
    });
}

test.describe.serial('burst damage, Apply all hits and Undo (Tier B)', () => {
    test.setTimeout(scaledMs(240_000));
    test('a burst lands on one card, applies in one go, and undoes', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1200, height: 1000, tokens }), TOKENS);
            const shooter = scene.tokens['shooter'] ?? '';
            const target = scene.tokens['target'] ?? '';
            const targetActor = scene.actors['target'] ?? '';

            // --- Standard Attack: DH2 prints Ordinary (+10) --------------------------------
            const single = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
                firer: shooter,
                target,
                weaponName: 'Lasgun',
                faces: [[5, 100]] as Array<[number, number]>,
                choices: { action: 'Standard Attack' },
            });
            const singleId = single.messageIds.at(0);
            const singleCard = singleId === undefined ? null : await messageView(page, singleId);
            pass('standard-attack-plus-ten', singleCard?.text.includes('+10') === true, `card ${singleCard?.text.slice(0, 300) ?? 'none'}`);

            // The evasion prompt: buttons as wide as their labels, in a row that wraps.
            const promptId = await evasionPrompt(page, single.messageIds);
            const bases =
                promptId === null
                    ? []
                    : await page.evaluate(
                          (id) =>
                              [
                                  ...document.querySelectorAll<HTMLElement>(
                                      `#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__evade, #sidebar .chat-log .message[data-message-id="${id}"] .roll-control__take-hit`,
                                  ),
                              ].map((b) => getComputedStyle(b).flexBasis),
                          promptId,
                      );
            pass(
                'evasion-buttons-size-to-labels',
                bases.length === 3 && bases.every((b) => b === 'auto'),
                `prompt ${String(promptId)}; bases ${JSON.stringify(bases)}`,
            );
            // Taking a Reaction loses a carried Full Aim: the prompt says so before the player picks.
            const aimWarning =
                promptId === null
                    ? null
                    : await page.evaluate(
                          (id) =>
                              document
                                  .querySelector<HTMLElement>(`#sidebar .chat-log .message[data-message-id="${id}"] [data-aim-warning]`)
                                  ?.innerText.trim() ?? null,
                          promptId,
                      );
            pass('evasion-warns-reaction-loses-full-aim', aimWarning?.includes('Full Aim') === true, `warning ${String(aimWarning)}`);
            if (promptId !== null) {
                await snapMessage(page, 'combat-evasion-prompt', promptId);
                await page.evaluate(async (a) => globalThis.wh40kAttack.clickInMessage(a), {
                    messageId: promptId,
                    buttonSelector: '.roll-control__take-hit',
                    faces: [],
                    expectMessages: 1,
                });
            }

            // --- Full Auto burst: damage onto its own card --------------------------------
            const before = await woundsOf(page, targetActor);
            const burst = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
                firer: shooter,
                target,
                weaponName: 'Autogun',
                faces: [[2, 100]] as Array<[number, number]>,
                choices: { action: 'Full Auto Burst' },
            });
            const burstCardId = burst.messageIds.at(0) ?? '';
            const burstPrompt = await evasionPrompt(page, burst.messageIds);
            if (burstPrompt !== null)
                await page.evaluate(async (a) => globalThis.wh40kAttack.clickInMessage(a), {
                    messageId: burstPrompt,
                    buttonSelector: '.roll-control__take-hit',
                    faces: [],
                    expectMessages: 1,
                });
            // Roll the damage (it may already have rolled itself); it lands on the attack card.
            const rolled = await page.evaluate(async (id) => {
                const sel = `#sidebar .chat-log .message[data-message-id="${id}"]`;
                const button = document.querySelector<HTMLButtonElement>(`${sel} .roll-control__roll-damage:not([disabled])`);
                button?.click();
                return globalThis.wh40kE2E.pollUntil(() => document.querySelector(`${sel} [data-embedded-damage]`) !== null, 15000);
            }, burstCardId);
            pass('burst-damage-on-attack-card', rolled, `no embedded damage on ${burstCardId}`);
            if (rolled) await snapMessage(page, 'combat-burst-card', burstCardId);

            // --- Apply all hits ---------------------------------------------------------------
            const applied = rolled
                ? await page.evaluate(async (a) => globalThis.wh40kAttack.clickInMessage(a), {
                      messageId: burstCardId,
                      buttonSelector: '.roll-control__assign-all',
                      faces: [],
                      expectMessages: 1,
                  })
                : [];
            const resultId = applied.at(-1) ?? null;
            const result = resultId === null ? null : await messageView(page, resultId);
            const after = await woundsOf(page, targetActor);
            pass(
                'apply-all-hits-one-card',
                applied.length === 1 && result?.text.includes('hits applied') === true,
                `cards ${applied.length}; ${result?.text.slice(0, 300) ?? 'none'}`,
            );
            pass('apply-all-hits-wounds', after < before, `wounds ${before} -> ${after}`);
            if (resultId !== null) await snapMessage(page, 'combat-apply-all-result', resultId);

            // --- Undo -------------------------------------------------------------------------
            if (resultId !== null) {
                await page.evaluate((id) => {
                    document.querySelector<HTMLButtonElement>(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__undo`)?.click();
                }, resultId);
                await confirmDialog(page);
                await page.waitForTimeout(1500);
            }
            const restored = await woundsOf(page, targetActor);
            const undone = resultId === null ? null : await messageView(page, resultId);
            pass(
                'undo-restores-wounds',
                restored === before && undone?.undone === true,
                `wounds ${after} -> ${restored} (was ${before}); undone ${String(undone?.undone)}`,
            );
            if (resultId !== null) await snapMessage(page, 'combat-undo-undone', resultId);
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of COMBAT_BURST_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('combat-burst.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
