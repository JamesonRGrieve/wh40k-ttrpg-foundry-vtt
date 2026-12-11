import { restoreSettings, setWorldSettings, snapCard } from './combat-resolution-flow';
import { type HarnessScene, installAttackHarness, leanWeapon } from './lib/attack-harness';
import { showChatMessage } from './lib/chat-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { clearScreenOverlays } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B (#788): the evasion card's action labels wrap only between words in the
 * real chat log.
 *
 * Foundry's chat log breaks a long word anywhere (`overflow-wrap: anywhere`), which
 * split DODGE into "DODG" / "E" on the evasion card. A lasgun hit on a heretic posts
 * the card; in the sidebar's chat log, every word of every Dodge / Parry / Take Hit
 * label must sit on one line.
 */

const LASGUN = compendiumUuid({ line: 'dh2', category: 'weapons' }, 'z3A4b5C6d7E8f9G0');

const TOKENS = [
    {
        key: 'firer',
        name: 'Label Trooper',
        type: 'dh2-character',
        x: 200,
        y: 400,
        items: [leanWeapon('Lasgun', LASGUN, 30)],
        system: { characteristics: { ballisticSkill: { base: 60 } } },
    },
    { key: 'target', name: 'Label Heretic', type: 'dh2-npc', x: 500, y: 400 },
];

/** The label spans, queried inside the card element (a selector list scoped by a prefix would scope only its first part). */
const LABELS = '.roll-control__evade span, .roll-control__take-hit span';

test.describe.serial('evasion card labels in the chat log (Tier B, #788)', () => {
    test.setTimeout(scaledMs(180_000));
    test('no Dodge / Parry / Take Hit label breaks inside a word', async ({ page }) => {
        await joinOrSkip(page);
        await installAttackHarness(page);
        const settings = await setWorldSettings(page, { 'allow-manual-roll': false, 'auto-roll-damage': false });
        const scene: HarnessScene = await page.evaluate(async (tokens) => globalThis.wh40kAttack.setup({ width: 900, height: 800, tokens }), TOKENS);
        try {
            const result = await page.evaluate(async (a) => globalThis.wh40kAttack.attack(a), {
                firer: scene.tokens['firer'] ?? '',
                target: scene.tokens['target'] ?? '',
                weaponName: 'Lasgun',
                faces: [[10, 100]] as Array<[number, number]>,
            });
            const cardId = await page.evaluate(
                ({ ids, sel }) => ids.find((id) => document.querySelector(`#sidebar .chat-log .message[data-message-id="${id}"] ${sel}`) !== null) ?? '',
                { ids: result.messageIds, sel: '[data-evasion-prompt]' },
            );
            expect(cardId, `the hit posted an evasion card (${result.notices.join(' | ')})`).not.toBe('');

            await showChatMessage(page, cardId);
            const spans = await page.evaluate(
                ({ id, sel }) => {
                    const card = document.querySelector(`#sidebar .chat-log .message[data-message-id="${id}"]`);
                    const out: Array<{ word: string; lines: number }> = [];
                    for (const label of card?.querySelectorAll<HTMLElement>(sel) ?? []) {
                        const text = label.firstChild;
                        if (!(text instanceof Text)) continue;
                        for (const match of text.data.matchAll(/\S+/gu)) {
                            const range = document.createRange();
                            range.setStart(text, match.index);
                            range.setEnd(text, match.index + match[0].length);
                            out.push({ word: match[0], lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size });
                        }
                    }
                    return out;
                },
                { id: cardId, sel: LABELS },
            );
            expect(spans.length, 'the card carries its evasion labels').toBeGreaterThan(0);
            expect(
                spans.filter((s) => s.lines !== 1),
                'label words not laid out on exactly one line',
            ).toEqual([]);

            await clearScreenOverlays(page);
            expect(await snapCard(page, 'evasion-card-labels-whole-words', cardId)).not.toBeNull();
            recordCoverage('chat.evasion', 'label-wrap');
        } finally {
            await page.evaluate(async () => globalThis.wh40kAttack.teardown());
            await restoreSettings(page, settings);
        }
    });
});
