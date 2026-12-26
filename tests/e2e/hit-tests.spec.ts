import type { Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness, leanWeapon } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { fixD100 } from './lib/dice';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: the tests a hit demands of its target are rolled and applied (#769).
 *
 * A DH2 shooter hits a weak target (Toughness 10, Strength 10), and the hit is applied
 * through the Assign Damage dialog:
 *
 * - the Grav Pistol's Concussive (1): a Hit Tests card posts after the damage, with a
 *   Toughness row whose target shows the quality rating as its own modifier; the target
 *   fails and is Stunned (the status on its token), and is knocked Prone when the damage
 *   beats its Strength Bonus;
 * - the GM's **Passed** on the Concussive row takes the Stun back and marks the row as a
 *   GM ruling;
 * - the Needle Pistol's Toxic (5), out of combat, is rolled at once; the failure deals
 *   its 1d10 through the damage pipeline, which posts its own damage card and lowers
 *   the target's wounds again.
 *
 * Grid: 100 px = 1 m. The shooter stands at (300, 500); the target 3 m east.
 *
 * Each flow records under `hit-tests.flow`. Keys MUST match HIT_TEST_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const HIT_TEST_FLOWS = [
    'hit-tests-card-after-damage',
    'hit-test-row-shows-rating-modifier',
    'concussive-failure-stuns-target',
    'gm-ruling-passed-takes-stun-back',
    'toxic-rolled-at-once-out-of-combat',
    'toxic-failure-deals-damage',
] as const;
type FlowName = (typeof HIT_TEST_FLOWS)[number];

const dh2Weapon = (docId: string): string => compendiumUuid({ line: 'dh2', category: 'weapons' }, docId);
const GRAV_PISTOL = dh2Weapon('T1xWzuRp25qvelp2');
const NEEDLE_PISTOL = dh2Weapon('DH2NeedlePist001');

const TOKENS = [
    {
        key: 'shooter',
        name: 'Hit Test Shooter',
        type: 'dh2-character',
        x: 300,
        y: 500,
        system: { characteristics: { ballisticSkill: { base: 60 } } },
        items: [leanWeapon('Grav Pistol', GRAV_PISTOL, 6), leanWeapon('Needle Pistol', NEEDLE_PISTOL, 6)],
    },
    {
        key: 'target',
        name: 'Hit Test Target',
        type: 'dh2-npc',
        x: 600,
        y: 500,
        system: { wounds: { value: 60, max: 60, critical: 0 }, characteristics: { toughness: { base: 10 }, strength: { base: 10 }, agility: { base: 10 } } },
    },
];

/** One row of a Hit Tests card, as the card's data attributes state it. */
interface HitTestRowView {
    source: string;
    outcome: string;
    effect: string;
    components: string[];
}

/** The id of the Hit Tests card posted since `before`, once it posts; null if none does. */
async function hitTestCardSince(page: Page, before: readonly string[]): Promise<string | null> {
    return page.evaluate(
        async (known: string[]) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game: { messages: { contents: Array<{ id: string; getFlag: (scope: string, key: string) => unknown }> } } };
            const posted = (): string | null =>
                g.game.messages.contents.find((m) => !known.includes(m.id) && m.getFlag('wh40k-rpg', 'hitTests') !== undefined)?.id ?? null;
            await globalThis.wh40kE2E.pollUntil(() => posted() !== null, 20000);
            return posted();
        },
        [...before],
    );
}

/** A Hit Tests card's rows, as its rendered data attributes state them. */
async function hitTestRows(page: Page, messageId: string): Promise<HitTestRowView[]> {
    return page.evaluate(async (id: string) => {
        const sel = `#sidebar .chat-log .message[data-message-id="${id}"] li[data-hit-test-row]`;
        await globalThis.wh40kE2E.pollUntil(() => document.querySelector(sel) !== null, 10000);
        return [...document.querySelectorAll<HTMLElement>(sel)].map((row) => ({
            source: row.querySelector<HTMLElement>('[data-hit-test-source]')?.innerText.trim() ?? '',
            outcome: row.dataset['hitTestOutcome'] ?? '',
            effect: row.querySelector<HTMLElement>('[data-hit-test-effect]')?.innerText.trim() ?? '',
            components: [...row.querySelectorAll<HTMLElement>('[data-hit-test-component]')].map((c) => c.innerText.replace(/\s+/g, ' ').trim()),
        }));
    }, messageId);
}

/** Ids of every chat message now in the log. */
async function messageIds(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime game global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { messages: { contents: Array<{ id: string }> } } };
        return g.game.messages.contents.map((m) => m.id);
    });
}

/** The target token's wounds and statuses, read from its own actor (an unlinked token carries its own). */
async function targetState(page: Page, tokenId: string): Promise<{ wounds: number; statuses: string[] }> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime canvas global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: { tokens: { get: (i: string) => { actor: { statuses: Set<string>; system: { wounds: { value: number } } } | null } | undefined } };
        };
        const actor = g.canvas.tokens.get(id)?.actor ?? null;
        return { wounds: actor?.system.wounds.value ?? -1, statuses: [...(actor?.statuses ?? [])] };
    }, tokenId);
}

/**
 * Attack with `weapon`, take the hit, and apply its damage through the Assign Damage
 * dialog. Returns the ids the log held before the damage was applied, so the caller can
 * find what the application posted.
 */
async function hitAndApply(page: Page, scene: HarnessScene, weapon: string): Promise<{ before: string[]; detail: string }> {
    const shooter = scene.tokens['shooter'] ?? '';
    const target = scene.tokens['target'] ?? '';
    const attack = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
        firer: shooter,
        target,
        weaponName: weapon,
        faces: [[5, 100]] as Array<[number, number]>,
        choices: { action: 'Standard Attack' },
    });
    const prompt = await page.evaluate(
        (ids: string[]) =>
            ids.find((id) => document.querySelector(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__take-hit`) !== null) ?? null,
        attack.messageIds,
    );
    if (prompt !== null) {
        await page.evaluate(async (a) => globalThis.wh40kAttack.clickInMessage(a), {
            messageId: prompt,
            buttonSelector: '.roll-control__take-hit',
            faces: [],
            expectMessages: 1,
        });
    }
    // The damage card: rolled on the hit by default, else from the attack card's Roll Damage.
    const findDamageCard = async (): Promise<string | null> =>
        page.evaluate(() => {
            const cards = [...document.querySelectorAll<HTMLElement>('#sidebar .chat-log .message')].filter(
                (m) => m.querySelector('.roll-control__assign-damage:not([data-applied])') !== null,
            );
            return cards.at(-1)?.dataset['messageId'] ?? null;
        });
    let damageCard = await findDamageCard();
    const attackCard = attack.messageIds.at(0);
    if (damageCard === null && attackCard !== undefined) {
        await page.evaluate(async (a) => globalThis.wh40kAttack.clickInMessage(a), {
            messageId: attackCard,
            buttonSelector: '.roll-control__roll-damage',
            faces: [[8, 10]] as Array<[number, number]>,
            expectMessages: 1,
        });
        damageCard = await findDamageCard();
    }
    if (damageCard === null) return { before: [], detail: `no damage card for ${weapon}; notices ${attack.notices.join(' | ')}` };
    const before = await messageIds(page);
    await page.evaluate((id: string) => {
        document.querySelector<HTMLButtonElement>(`#sidebar .chat-log .message[data-message-id="${id}"] .roll-control__assign-damage`)?.click();
    }, damageCard);
    const dialog = page.locator('select[name="hit.damageType"]').first();
    await dialog.waitFor({ timeout: scaledMs(15_000) });
    const dialogId = await dialog.evaluate((el: HTMLSelectElement) => el.closest('.application')?.id ?? '');
    // Applying the damage rolls the target's own test: a 90 fails, where a chance 01 would resist.
    await fixD100(page, [90]);
    await page.locator(`#${dialogId} [data-roll-dialog-footer] [data-action="roll"]`).click();
    await page.waitForSelector(`#${dialogId}`, { state: 'detached' });
    return { before, detail: '' };
}

/** Click the GM's Passed on one row of a Hit Tests card, and wait for the card to re-render resisted. */
async function rulePassed(page: Page, messageId: string, row: number): Promise<void> {
    await page.evaluate(
        async (a: { messageId: string; row: number }) => {
            const sel = `#sidebar .chat-log .message[data-message-id="${a.messageId}"]`;
            document.querySelector<HTMLButtonElement>(`${sel} button[data-hit-test-ruling="pass"][data-hit-test-row="${a.row}"]`)?.click();
            await globalThis.wh40kE2E.pollUntil(
                () => document.querySelector(`${sel} li[data-hit-test-row="${a.row}"][data-hit-test-outcome="resisted"]`) !== null,
                10000,
            );
        },
        { messageId, row },
    );
}

/** Capture one chat message, popped out of the sidebar so nothing covers it. */
async function snapMessage(page: Page, label: string, messageId: string): Promise<void> {
    await snap(page, label, { selector: await popOutChatMessage(page, messageId) });
}

test.describe.serial('hit tests: rolled for the target, applied, and ruled by the GM (Tier B, #769)', () => {
    test.setTimeout(scaledMs(240_000));
    test('Concussive stuns and the GM can rule it passed; Toxic deals its extra damage', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const passed = new Map<FlowName, string | null>();
        const pass = (flow: FlowName, ok: boolean, detail: string): void => {
            passed.set(flow, ok ? null : detail);
        };
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 1200, height: 1000, tokens }), TOKENS);
            const target = scene.tokens['target'] ?? '';

            // --- Concussive (1): the Hit Tests card, the Stun, and the GM's ruling ---------------
            const grav = await hitAndApply(page, scene, 'Grav Pistol');
            const concussive = grav.detail === '' ? await hitTestCardSince(page, grav.before) : null;
            pass('hit-tests-card-after-damage', concussive !== null, grav.detail || 'no Hit Tests card after the Grav Pistol hit');
            const rows = concussive === null ? [] : await hitTestRows(page, concussive);
            const stunRow = rows.findIndex((row) => row.source.startsWith('Concussive') && row.effect.includes('Stunned'));
            // findIndex gives -1 for no row, which .at() would read as the last row.
            const stun = stunRow < 0 ? undefined : rows.at(stunRow);
            pass('hit-test-row-shows-rating-modifier', stun?.components.some((c) => c.endsWith('-10')) === true, `rows ${JSON.stringify(rows)}`);
            const stunned = await targetState(page, target);
            pass(
                'concussive-failure-stuns-target',
                stun?.outcome === 'suffers' && stunned.statuses.includes('stunned'),
                `row ${JSON.stringify(stun ?? null)}; statuses ${JSON.stringify(stunned.statuses)}`,
            );
            if (concussive !== null) await snapMessage(page, 'hit-tests-concussive-card', concussive);

            if (concussive !== null && stunRow >= 0) {
                await rulePassed(page, concussive, stunRow);
                const after = await targetState(page, target);
                const row = (await hitTestRows(page, concussive)).at(stunRow);
                pass(
                    'gm-ruling-passed-takes-stun-back',
                    row?.outcome === 'resisted' && !after.statuses.includes('stunned'),
                    `row ${JSON.stringify(row ?? null)}; statuses ${JSON.stringify(after.statuses)}`,
                );
                await snapMessage(page, 'hit-tests-concussive-ruled-passed', concussive);
            } else {
                pass('gm-ruling-passed-takes-stun-back', false, 'no Stunned row to rule on');
            }

            // --- Toxic (5): rolled at once out of combat; the failure's 1d10 posts its own damage --
            const woundsBefore = (await targetState(page, target)).wounds;
            const needle = await hitAndApply(page, scene, 'Needle Pistol');
            const toxic = needle.detail === '' ? await hitTestCardSince(page, needle.before) : null;
            const toxicRows = toxic === null ? [] : await hitTestRows(page, toxic);
            const toxicRow = toxicRows.find((row) => row.source.startsWith('Toxic'));
            pass(
                'toxic-rolled-at-once-out-of-combat',
                toxicRow !== undefined && toxicRow.outcome !== 'pending',
                needle.detail || `rows ${JSON.stringify(toxicRows)}`,
            );
            if (toxic !== null) await snapMessage(page, 'hit-tests-toxic-card', toxic);
            // The hit's own result card, then the failure's extra damage card: two Undo-bearing cards.
            const damageCards = await page.evaluate(
                (a: { known: string[]; card: string }) =>
                    [...document.querySelectorAll<HTMLElement>('#sidebar .chat-log .message')]
                        .filter((m) => m.querySelector('.roll-control__undo') !== null)
                        .map((m) => m.dataset['messageId'] ?? '')
                        .filter((id) => !a.known.includes(id) && id !== a.card),
                { known: needle.before, card: toxic ?? '' },
            );
            const woundsAfter = (await targetState(page, target)).wounds;
            pass(
                'toxic-failure-deals-damage',
                toxicRow?.outcome === 'suffers' && damageCards.length >= 2 && woundsAfter < woundsBefore,
                `row ${JSON.stringify(toxicRow ?? null)}; damage cards ${JSON.stringify(damageCards)}; wounds ${woundsBefore} -> ${woundsAfter}`,
            );
            const extra = damageCards.at(-1);
            if (extra !== undefined) await snapMessage(page, 'hit-tests-toxic-extra-damage', extra);
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }

        const failures: string[] = [];
        for (const flow of HIT_TEST_FLOWS) {
            const detail = passed.get(flow);
            if (detail === null) recordCoverage('hit-tests.flow', flow);
            else failures.push(`flow ${flow}: ${detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
