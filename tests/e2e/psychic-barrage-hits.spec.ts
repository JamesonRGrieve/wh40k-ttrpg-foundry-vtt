import { restoreSettings, setWorldSettings } from './combat-resolution-flow';
import { type HarnessScene, installAttackHarness } from './lib/attack-harness';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B (#813): a Psychic Barrage scores its hit progression on a live cast.
 *
 * A DH2 psyker (Willpower 70, psy rating 4) casts Flame Breath, a Barrage, at a
 * heretic with a 01. The cast scores one hit for the first degree of success and
 * one per two more, held to the effective psy rating the power was used at. Before
 * the fix every Barrage and Storm scored one hit, because the progression read
 * flags the power's data never carried.
 */

const FLAME_BREATH = compendiumUuid({ line: 'dh2', category: 'psychic-powers' }, 'Qd6yNrW3xTmK8pFb');

const TOKENS = [
    {
        key: 'psyker',
        name: 'Barrage Psyker',
        type: 'dh2-character',
        x: 200,
        y: 400,
        items: [{ name: 'Flame Breath', type: 'psychicPower', _stats: { compendiumSource: FLAME_BREATH } }],
        system: { characteristics: { willpower: { base: 70 } }, psy: { rating: 4 } },
    },
    { key: 'target', name: 'Barrage Heretic', type: 'dh2-npc', x: 500, y: 400 },
];

/** What the stored roll scored: its degrees of success, the psy rating used and the hits. */
interface CastOutcome {
    dos: number;
    pr: number;
    hits: number;
}

test.describe.serial('Psychic Barrage hits (Tier B, #813)', () => {
    test.setTimeout(scaledMs(180_000));
    test('a Barrage cast with many degrees of success scores more than one hit, held to the psy rating', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': false, 'auto-roll-damage': false });
        const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 900, height: 800, tokens }), TOKENS);
        try {
            const result = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
                firer: scene.tokens['psyker'] ?? '',
                target: scene.tokens['target'] ?? '',
                weaponName: 'Flame Breath',
                faces: [[1, 100]] as Array<[number, number]>,
            });
            expect(result.actionId, `the cast stored its roll (${result.notices.join(' | ')})`).not.toBeNull();

            const outcome = await page.evaluate(async (id): Promise<CastOutcome> => {
                interface BasicModule {
                    DHBasicActionManager: {
                        storedRolls: Record<string, { rollData: { dos: number; pr: number }; damageData?: { additionalHits: number } } | undefined>;
                    };
                }
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                const g = globalThis as unknown as { game: { system: { id: string } } };
                const basic = (await import(/* @vite-ignore */ `/systems/${g.game.system.id}/module/actions/basic-action-manager.js`)) as BasicModule;
                const action = basic.DHBasicActionManager.storedRolls[id];
                return { dos: action?.rollData.dos ?? 0, pr: action?.rollData.pr ?? 0, hits: 1 + (action?.damageData?.additionalHits ?? -1) };
            }, result.actionId ?? '');

            const progression = 1 + Math.floor((outcome.dos - 1) / 2);
            expect(outcome.dos, 'a 01 against Willpower 70 scores several degrees of success').toBeGreaterThanOrEqual(5);
            expect(outcome.hits, `the Barrage's hits (DoS ${outcome.dos}, PR ${outcome.pr})`).toBe(Math.min(progression, outcome.pr));
            expect(outcome.hits, 'a Barrage with several degrees of success scores more than one hit').toBeGreaterThan(1);

            const cardId = result.messageIds.at(-1) ?? '';
            await clearScreenOverlays(page);
            expect(await snap(page, 'psychic-barrage-hits-card', { selector: `#sidebar .chat-log .message[data-message-id="${cardId}"]` })).not.toBeNull();
            recordCoverage('psychic.attack-type', 'barrage');
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
            await restoreSettings(page, settings);
        }
    });
});
