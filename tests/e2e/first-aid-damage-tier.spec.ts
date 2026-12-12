import type { Locator, Page } from '@playwright/test';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { popOutChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { fixD100 } from './lib/dice';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * First Aid's damage tier against live Foundry (Tier B, #792).
 *
 * Every line calls a patient Heavily Damaged once the damage they have taken
 * exceeds twice their Toughness bonus, not when they fall under half their wounds.
 * The patients here (Toughness 30, so TB 3 and a threshold of 6) are chosen so the
 * old half-wounds rule gets both wrong: 7 damage of 20 wounds is Heavily Damaged
 * (−10), 6 damage of 10 is Lightly Damaged (no penalty). The penalty is its own
 * row on the dialog and the card, naming why. Removing a critical injury takes its
 * Critical damage with it, and with that the −10-per-point penalty.
 */

const TOKENS = [
    { key: 'medic', name: 'e2e-792 Medic', type: 'dh2-character', x: 150, y: 300, system: { characteristics: { intelligence: { base: 40 } } } },
    {
        key: 'heavy',
        name: 'e2e-792 Heavy',
        type: 'dh2-npc',
        x: 400,
        y: 150,
        system: { characteristics: { toughness: { base: 30 } }, wounds: { max: 20, value: 13, critical: 0 } },
    },
    {
        key: 'light',
        name: 'e2e-792 Light',
        type: 'dh2-npc',
        x: 400,
        y: 450,
        system: { characteristics: { toughness: { base: 30 } }, wounds: { max: 10, value: 4, critical: 0 } },
    },
    {
        key: 'crit',
        name: 'e2e-792 Critical',
        type: 'dh2-npc',
        x: 650,
        y: 300,
        system: { characteristics: { toughness: { base: 30 } }, wounds: { max: 12, value: 0, critical: 2 } },
        items: [{ name: 'e2e-792 Injury', type: 'criticalInjury', system: { severity: 2, damageType: 'impact', bodyPart: 'body' } }],
    },
];

const FIRST_AID_DIALOG = '.application:has([data-action="selectSkillUse"][data-use-id="firstAid"])';

/** Close every open window, target `tokenId`, open the medic's Medicae test and pick First Aid. */
async function openFirstAid(page: Page, medicId: string, tokenId: string): Promise<Locator> {
    await page.evaluate(
        async ({ actorId, token }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                canvas: { tokens: { get: (i: string) => { setTarget: (t: boolean, o: object) => void } | undefined } };
                game: { actors: { get: (i: string) => { rollSkill: (k: string) => Promise<void> } | undefined } };
                foundry: { applications: { instances: Map<string, { close?: () => Promise<void> }> } };
            };
            for (const app of g.foundry.applications.instances.values()) await app.close?.();
            g.canvas.tokens.get(token)?.setTarget(true, { releaseOthers: true, groupSelection: false });
            await g.game.actors.get(actorId)?.rollSkill('medicae');
        },
        { actorId: medicId, token: tokenId },
    );
    const dialog = page.locator(FIRST_AID_DIALOG);
    await dialog.locator('[data-action="selectSkillUse"][data-use-id="firstAid"]').click();
    return dialog;
}

/** The dialog's window id, for a capture scoped to it. */
async function windowSelector(dialog: Locator): Promise<string> {
    const id = await dialog.getAttribute('id');
    if (id === null) throw new Error('roll dialog has no id');
    return `#${id}`;
}

/** The ids of the chat messages present now. */
async function messageIds(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { messages: { contents: Array<{ id: string }> } } };
        return g.game.messages.contents.map((m) => m.id);
    });
}

/** The Critical damage on the placed token's actor (an unlinked NPC's injuries live there). */
async function tokenCritical(page: Page, tokenId: string): Promise<number> {
    return page.evaluate((token) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            canvas: { tokens: { get: (i: string) => { actor: { system: { wounds: { critical: number } } } | null } | undefined } };
        };
        return g.canvas.tokens.get(token)?.actor?.system.wounds.critical ?? Number.NaN;
    }, tokenId);
}

test.describe.serial('First Aid damage tier (Tier B, #792)', () => {
    test.setTimeout(scaledMs(240_000));

    test('Heavily Damaged past twice the Toughness bonus, named on the card; a removed injury clears its Critical damage', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        try {
            const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 900, height: 700, tokens }), TOKENS);
            const medicId = scene.actors['medic'] ?? '';

            // 7 damage of 20 (13 left, more than half): past 2×TB 3, so −10, and the row says why.
            const heavy = await openFirstAid(page, medicId, scene.tokens['heavy'] ?? '');
            await expect(heavy).toContainText('Patient Heavily Damaged');
            await expect(heavy).toContainText('-10');
            await snap(page, 'first-aid-heavily-damaged-dialog', { selector: await windowSelector(heavy) });

            // Roll it (an 05 succeeds): the card carries the same sourced row.
            const before = new Set(await messageIds(page));
            await fixD100(page, [5]);
            await heavy.locator('[data-roll-dialog-footer] [data-action="roll"]').click();
            await expect.poll(async () => (await messageIds(page)).filter((id) => !before.has(id)).length, { timeout: scaledMs(15_000) }).toBeGreaterThan(0);
            const posted = (await messageIds(page)).filter((id) => !before.has(id));
            const card = await popOutChatMessage(page, posted.at(-1) ?? '');
            await expect(page.locator(card)).toContainText('Patient Heavily Damaged');
            await snap(page, 'first-aid-heavily-damaged-card', { selector: card });

            // 6 damage of 10 (4 left, under half): exactly 2×TB, so Lightly Damaged and no row.
            const light = await openFirstAid(page, medicId, scene.tokens['light'] ?? '');
            await expect(light).toContainText('First Aid');
            await expect(light).not.toContainText('Patient Heavily Damaged');
            await snap(page, 'first-aid-lightly-damaged-dialog', { selector: await windowSelector(light) });

            // Two points of Critical damage: −20, until the injury that carries it is removed.
            const critToken = scene.tokens['crit'] ?? '';
            const crit = await openFirstAid(page, medicId, critToken);
            await expect(crit).toContainText('Patient Critically Damaged');
            await expect(crit).toContainText('-20');
            await snap(page, 'first-aid-critically-damaged-dialog', { selector: await windowSelector(crit) });

            await page.evaluate(async (token) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    canvas: {
                        tokens: {
                            get: (i: string) =>
                                | {
                                      actor: {
                                          items: { filter: (f: (i: { type: string }) => boolean) => Array<{ id: string }> };
                                          deleteEmbeddedDocuments: (t: string, ids: string[]) => Promise<object[]>;
                                      } | null;
                                  }
                                | undefined;
                        };
                    };
                };
                const actor = g.canvas.tokens.get(token)?.actor ?? null;
                if (actor === null) throw new Error('critical patient token actor missing');
                const ids = actor.items.filter((item) => item.type === 'criticalInjury').map((item) => item.id);
                await actor.deleteEmbeddedDocuments('Item', ids);
            }, critToken);
            await expect.poll(async () => tokenCritical(page, critToken), { timeout: scaledMs(10_000) }).toBe(0);

            const healed = await openFirstAid(page, medicId, critToken);
            await expect(healed).toContainText('First Aid');
            await expect(healed).not.toContainText('Patient Critically Damaged');
            await snap(page, 'first-aid-injury-removed-dialog', { selector: await windowSelector(healed) });

            recordCoverage('action', 'medicae.firstAidDamageTier');
            recordCoverage('chat.render', 'firstAid.patientConditionRow');
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
        }
    });
});
