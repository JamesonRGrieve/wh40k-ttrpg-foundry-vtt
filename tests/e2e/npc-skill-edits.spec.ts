import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B coverage of building an NPC's stat block by hand (#815), with the Freeform
 * settings off: rank boxes that set and lower a skill or a specialisation, the
 * add-specialisation dialog, the talent and trait drop zones and delete buttons, a
 * trait's whole name, and a skill's name opening its rules text.
 *
 * Every step clicks the control a GM clicks and reads the stored source.
 *
 * Each flow records under `npc-skill-edits.flow`. Keep `FlowName`
 * in sync with NPC_SKILL_EDITS_FLOWS in scripts/e2e-coverage.mjs.
 */

type FlowName =
    | 'play-mode-ranks-are-labels'
    | 'rank-click-sets-skill'
    | 'rank-click-again-lowers-skill'
    | 'rank-click-sets-specialisation'
    | 'dialog-adds-specialisation'
    | 'drop-zones-show-in-edit-mode'
    | 'talent-deletes'
    | 'trait-name-shows-whole'
    | 'skill-name-opens-without-error'
    | 'edits-survive-reload';

/** The rank boxes' keys on a DH2 sheet, by rank: Known, Trained, Experienced, Veteran. */
const RANK_KEYS = ['trained', 'plus10', 'plus20', 'plus30'];

const NPC_NAME = 'e2e-815-npc-skill-edits';
const TALENT_NAME = 'e2e Talent';
const TRAIT_NAME = 'e2e Unnatural Characteristic of the Toughness';

interface StoredRow {
    advance?: number;
    entries?: Array<{ name?: string; advance?: number }>;
}
interface NpcLike {
    id: string;
    _source: { system: { trainedSkills: Record<string, StoredRow | undefined> } };
    items: { size: number };
    sheet: { id: string; render: (options: { force: boolean }) => Promise<void> };
}
interface FoundryPage {
    Actor: { create: (data: object) => Promise<NpcLike | null> };
    game: { actors: { get: (id: string) => (NpcLike & { delete: () => Promise<void> }) | undefined } };
}

async function openNpc(page: Page): Promise<{ id: string; sheetId: string }> {
    return page.evaluate(
        async (args) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as FoundryPage;
            const actor = await g.Actor.create({
                name: args.name,
                type: 'dh2-npc',
                system: {
                    trainedSkills: { commonLore: { name: 'Common Lore', advance: 0, entries: [{ name: 'Imperium', specialization: 'Imperium', advance: 1 }] } },
                },
                items: [
                    { name: args.talent, type: 'talent' },
                    { name: args.trait, type: 'trait' },
                ],
            });
            if (actor === null) throw new Error('Actor.create returned null');
            await actor.sheet.render({ force: true });
            return { id: actor.id, sheetId: actor.sheet.id };
        },
        { name: NPC_NAME, talent: TALENT_NAME, trait: TRAIT_NAME },
    );
}

/** The stored rank of a skill, or of one of its specialisations by name; null when not stored. */
async function storedRank(page: Page, id: string, skill: string, specialisation: string | null = null): Promise<number | null> {
    return page.evaluate(
        (args) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as FoundryPage;
            const row = g.game.actors.get(args.id)?._source.system.trainedSkills[args.skill];
            const read = args.specialisation === null ? row : row?.entries?.find((entry) => entry.name === args.specialisation);
            return read?.advance ?? null;
        },
        { id, skill, specialisation },
    );
}

async function ownedItems(page: Page, id: string): Promise<number> {
    return page.evaluate((actorId) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as FoundryPage;
        return g.game.actors.get(actorId)?.items.size ?? -1;
    }, id);
}

test.describe.serial("a GM builds an NPC's skills, talents and traits on its sheet (Tier B, #815)", () => {
    test.setTimeout(scaledMs(240_000));
    test('ranks, specialisations, talents and traits edit in place and save', async ({ page }) => {
        await joinOrSkip(page);
        const pageErrors: string[] = [];
        page.on('pageerror', (error) => pageErrors.push(error.message));
        const wait = { timeout: scaledMs(15_000) };
        const pass = (flow: FlowName): void => recordCoverage('npc-skill-edits.flow', flow);

        const { id, sheetId } = await openNpc(page);
        try {
            const sheet = page.locator(`[id="${sheetId}"]`);
            const box = (skill: string, level: number, index = ''): ReturnType<Page['locator']> =>
                sheet.locator(`[data-action="setSkillLevel"][data-skill="${skill}"][data-index="${index}"][data-level="${RANK_KEYS[level - 1] ?? ''}"]`);
            await expect(sheet.getByTestId('skill-name').first()).toBeVisible(wait);

            await expect(sheet.locator('[data-action="setSkillLevel"]')).toHaveCount(0);
            pass('play-mode-ranks-are-labels');

            await sheet.locator('.window-header .mode-slider').click();
            await expect(box('dodge', 3)).toBeVisible(wait);

            await box('dodge', 3).click();
            await expect.poll(async () => storedRank(page, id, 'dodge'), wait).toBe(3);
            await expect(box('dodge', 3)).toHaveAttribute('aria-pressed', 'true', wait);
            pass('rank-click-sets-skill');

            await box('dodge', 3).click();
            await expect.poll(async () => storedRank(page, id, 'dodge'), wait).toBe(2);
            pass('rank-click-again-lowers-skill');

            await box('commonLore', 4, '0').click();
            await expect.poll(async () => storedRank(page, id, 'commonLore', 'Imperium'), wait).toBe(4);
            pass('rank-click-sets-specialisation');

            await sheet.locator('[data-action="openAddSpecialistDialog"]').first().click();
            const dialog = page.locator('.wh40k-rpg.specialist-skill');
            await dialog.locator('#skill-select').selectOption('commonLore', wait);
            await dialog.locator('#custom-specialization').fill('Tech');
            await snap(page, 'npc-skill-edits-dialog', { selector: '.wh40k-rpg.specialist-skill' });
            await dialog.locator('[data-action="add"]').click();
            await expect.poll(async () => storedRank(page, id, 'commonLore', 'Tech'), wait).toBe(1);
            await expect.poll(async () => storedRank(page, id, 'commonLore', 'Imperium'), wait).toBe(4);
            pass('dialog-adds-specialisation');

            await expect(sheet.locator('[data-action="itemCreate"][data-type="trait"]').first()).toBeAttached(wait);
            await expect(sheet.locator('.wh40k-panel__dropzone[data-type="talent"]').first()).toBeAttached(wait);
            pass('drop-zones-show-in-edit-mode');

            const trait = sheet.getByTestId('trait-name').filter({ hasText: TRAIT_NAME });
            await trait.scrollIntoViewIfNeeded();
            const whole = await trait.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
            expect(whole, 'the trait name is cut').toBe(true);
            await snap(page, 'npc-skill-edits-traits', { selector: `[id="${sheetId}"]`, closeWindows: true, keepWindow: sheetId });
            pass('trait-name-shows-whole');

            const talent = sheet.locator('[data-action="itemEdit"]').filter({ hasText: TALENT_NAME });
            const talentId = await talent.first().getAttribute('data-item-id');
            // The row's buttons show and take clicks only while the pointer is on the row.
            await talent.first().hover();
            await sheet.locator(`[data-action="itemDelete"][data-item-id="${talentId ?? ''}"]`).click();
            const confirm = page.locator('dialog [data-action="yes"], .dialog [data-action="yes"], .application [data-action="yes"]');
            await expect
                .poll(async () => {
                    if ((await confirm.count()) > 0) await confirm.first().click();
                    return ownedItems(page, id);
                }, wait)
                .toBe(1);
            pass('talent-deletes');

            const skillName = sheet.locator('[data-action="viewSkillInfo"][data-skill="dodge"]').first();
            await skillName.scrollIntoViewIfNeeded();
            await snap(page, 'npc-skill-edits-skills', { selector: `[id="${sheetId}"]`, closeWindows: true, keepWindow: sheetId });
            const before = pageErrors.length;
            await skillName.click();
            await page.waitForTimeout(1_000);
            expect(pageErrors.slice(before), 'clicking a skill name threw').toEqual([]);
            pass('skill-name-opens-without-error');

            await page.reload();
            await joinOrSkip(page);
            expect(await storedRank(page, id, 'dodge')).toBe(2);
            expect(await storedRank(page, id, 'commonLore', 'Tech')).toBe(1);
            pass('edits-survive-reload');
        } finally {
            await page
                .evaluate(async (actorId) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as FoundryPage;
                    await g.game.actors.get(actorId)?.delete();
                }, id)
                .catch(() => undefined);
        }
    });
});
