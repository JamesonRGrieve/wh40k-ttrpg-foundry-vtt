import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B: the talent editor's rows on real Foundry. Its Add and Remove buttons did
 * nothing (they looked for class names the template had lost), and changing tab threw
 * away what was typed. This adds, saves, reopens and removes modifiers by hand and
 * reads the result off the talent and its owner.
 */

const ACTOR_NAME = 'e2e-talent-editor';

interface ProbeTalent {
    system: { modifiers: { characteristics: Record<string, number>; combat: Record<string, number>; situational: { skills: object[] } } };
}
interface ProbeActor {
    items: { contents: Array<ProbeTalent & { sheet: { render: (opts: { force: boolean }) => Promise<void>; id: string } }> };
    system: { characteristics: { strength: { total: number } } };
    delete: () => Promise<void>;
}
interface ProbeWindow {
    Actor: { create: (data: object) => Promise<ProbeActor | null> };
    game: { actors: { getName: (name: string) => ProbeActor | undefined } };
}

const SITUATIONAL = { key: 'awareness', value: 10, condition: 'In the dark', icon: 'fa-moon', appliesToVariant: 'Visual', oncePerRound: true };

/** What the talent stores and what its owner's Strength comes to. */
async function read(page: Page): Promise<{ characteristics: Record<string, number>; attack: number; situational: object | undefined; strength: number }> {
    return page.evaluate((name) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const actor = (globalThis as unknown as ProbeWindow).game.actors.getName(name);
        const talent = actor?.items.contents[0];
        if (actor === undefined || talent === undefined) throw new Error('probe talent missing');
        const { characteristics, combat, situational } = talent.system.modifiers;
        return {
            characteristics: { ...characteristics },
            attack: combat['attack'] ?? 0,
            situational: situational.skills[0],
            strength: actor.system.characteristics.strength.total,
        };
    }, ACTOR_NAME);
}

/** Open the editor on its Modifiers tab with the talent sheet's own button. */
async function openEditor(page: Page): Promise<void> {
    await page.evaluate(async (name) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const talent = (globalThis as unknown as ProbeWindow).game.actors.getName(name)?.items.contents[0];
        if (talent === undefined) throw new Error('probe talent missing');
        await talent.sheet.render({ force: true });
        // The sheet's own editor button, which an owned talent shows in edit mode.
        const root = (): HTMLElement | null => document.getElementById(talent.sheet.id);
        const editorButton = (): HTMLElement | null | undefined =>
            root()?.querySelector<HTMLElement>('[data-action="openTalentEditor"][data-section="modifiers"]');
        if (editorButton() == null) root()?.querySelector<HTMLElement>('[data-action="toggleEditMode"]')?.click();
        await globalThis.wh40kE2E.pollUntil(() => editorButton() != null);
        const button = editorButton();
        if (button == null) throw new Error('no editor button on the talent sheet');
        button.click();
    }, ACTOR_NAME);
    await expect(page.locator('#talent-editor-dialog div[data-section="modifiers"]')).toBeVisible();
}

/** What a talent stores from the editor's other tabs. */
interface EditedTabs {
    prerequisites: object;
    grants: object;
}

/** One row for every list on the tabs besides Modifiers, by field name. */
const OTHER_TABS: ReadonlyArray<{ section: string; rows: ReadonlyArray<{ list: string; fields: Record<string, string> }> }> = [
    {
        section: 'prerequisites',
        rows: [
            { list: 'characteristics', fields: { key: 'strength', value: '40' } },
            { list: 'skills', fields: { name: 'Dodge' } },
            { list: 'talents', fields: { name: 'Jaded' } },
        ],
    },
    {
        section: 'situational',
        rows: [
            { list: 'characteristics', fields: { key: 'agility', value: '5', condition: 'On ice' } },
            { list: 'skills', fields: { key: 'dodge', value: '10', condition: 'While prone' } },
            { list: 'combat', fields: { key: 'attack', value: '15', condition: 'From above' } },
        ],
    },
    {
        section: 'grants',
        rows: [
            { list: 'skills', fields: { name: 'Awareness', specialization: 'Sight', level: 'plus10' } },
            { list: 'talents', fields: { name: 'Jaded', specialization: 'Any' } },
            { list: 'traits', fields: { name: 'Fear', level: '2' } },
            { list: 'specialAbilities', fields: { name: 'Fixture Ability', description: 'Does a thing.' } },
        ],
    },
];

test.describe('talent editor (Tier B)', () => {
    test.afterEach(async ({ page }) => {
        await page.evaluate(async (name) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            await (globalThis as unknown as ProbeWindow).game.actors.getName(name)?.delete();
        }, ACTOR_NAME);
    });

    test('modifiers can be added, kept across tabs, saved, and removed again', async ({ page }) => {
        await joinOrSkip(page);
        await page.evaluate(
            async ({ name, situational }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const w = globalThis as unknown as ProbeWindow;
                await w.game.actors.getName(name)?.delete();
                await w.Actor.create({
                    name,
                    type: 'rt-character',
                    system: { gameSystem: 'rt', characteristics: { strength: { base: 30 } } },
                    items: [{ name: 'e2e Fixture Talent', type: 'talent', system: { modifiers: { situational: { skills: [situational] } } } }],
                });
            },
            { name: ACTOR_NAME, situational: SITUATIONAL },
        );
        const before = await read(page);

        const editor = page.locator('#talent-editor-dialog');
        const add = async (type: string): Promise<void> =>
            editor.locator(`button[data-action="addItem"][data-category="modifiers"][data-type="${type}"]`).click();
        const field = (name: string): ReturnType<Page['locator']> => editor.locator(`[name="modifiers.${name}"]`);

        await openEditor(page);
        await add('characteristics');
        await field('characteristics.0.key').selectOption('strength');
        await field('characteristics.0.value').fill('10');
        await add('combat');
        await field('combat.0.key').selectOption('attack');
        await field('combat.0.value').fill('5');

        // Another tab and back: the unsaved rows are still there.
        await editor.locator('[data-action="switchSection"][data-section="grants"]').click();
        await expect(editor.locator('div[data-section="grants"]')).toBeVisible();
        await editor.locator('[data-action="switchSection"][data-section="modifiers"]').click();
        await expect(field('characteristics.0.key')).toHaveValue('strength');
        await expect(field('characteristics.0.value')).toHaveValue('10');
        await clearScreenOverlays(page, 'talent-editor-dialog');
        expect(await snap(page, 'talent-editor-modifiers-added', { selector: '#talent-editor-dialog' })).not.toBeNull();

        await editor.locator('button[type="submit"]').click();
        await expect(editor).toHaveCount(0);
        await expect.poll(async () => (await read(page)).strength).toBe(before.strength + 10);
        const saved = await read(page);
        expect(saved.characteristics['strength']).toBe(10);
        expect(saved.attack).toBe(5);
        // The fields the editor shows no input for are kept.
        expect(saved.situational).toMatchObject(SITUATIONAL);

        // Reopened, the rows are there; removing one takes its modifier off the character.
        await openEditor(page);
        await expect(field('characteristics.0.value')).toHaveValue('10');
        await editor.locator('div[data-category="modifiers"][data-type="characteristics"] [data-action="removeItem"]').click();
        await expect(field('characteristics.0.key')).toHaveCount(0);
        await editor.locator('button[type="submit"]').click();
        await expect.poll(async () => (await read(page)).strength).toBe(before.strength);
        expect((await read(page)).attack, 'the other modifier stays').toBe(5);
        recordCoverage('action', 'TalentEditorDialog.addItem+removeItem+switchSection+save');
    });

    test('prerequisites, situational modifiers and grants are added, saved, and removed again', async ({ page }) => {
        await joinOrSkip(page);
        await page.evaluate(async (name) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const w = globalThis as unknown as ProbeWindow;
            await w.game.actors.getName(name)?.delete();
            const items = [{ name: 'e2e Fixture Talent', type: 'talent' }];
            await w.Actor.create({ name, type: 'rt-character', system: { gameSystem: 'rt' }, items });
        }, ACTOR_NAME);
        const editor = page.locator('#talent-editor-dialog');
        const save = async (): Promise<void> => {
            await editor.locator('button[type="submit"]').click();
            await expect(editor).toHaveCount(0);
        };
        const showTab = async (section: string): Promise<void> => {
            await editor.locator(`[data-action="switchSection"][data-section="${section}"]`).click();
            await expect(editor.locator(`div[data-section="${section}"]`)).toBeVisible();
        };
        const stored = async (): Promise<object> =>
            page.evaluate((name) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const talent = (globalThis as unknown as ProbeWindow).game.actors.getName(name)?.items.contents[0];
                if (talent === undefined) throw new Error('probe talent missing');
                const { prerequisites, modifiers, grants } = talent.system as ProbeTalent['system'] & EditedTabs;
                return JSON.parse(JSON.stringify({ prerequisites, situational: modifiers.situational, grants })) as object;
            }, ACTOR_NAME);

        await openEditor(page);
        for (const { section, rows } of OTHER_TABS) {
            await showTab(section);
            for (const { list, fields } of rows) {
                await editor.locator(`button[data-action="addItem"][data-category="${section}"][data-type="${list}"]`).click();
                for (const [field, value] of Object.entries(fields)) {
                    const input = editor.locator(`[name="${section}.${list}.0.${field}"]`);
                    if ((await input.evaluate((el) => el.tagName)) === 'SELECT') await input.selectOption(value);
                    else await input.fill(value);
                }
            }
            await clearScreenOverlays(page, 'talent-editor-dialog');
            expect(await snap(page, `talent-editor-${section}-added`, { selector: '#talent-editor-dialog' })).not.toBeNull();
        }
        await save();
        await expect.poll(stored).toMatchObject({
            prerequisites: { characteristics: { strength: 40 }, skills: ['Dodge'], talents: ['Jaded'] },
            situational: {
                characteristics: [{ key: 'agility', value: 5, condition: 'On ice' }],
                skills: [{ key: 'dodge', value: 10, condition: 'While prone' }],
                combat: [{ key: 'attack', value: 15, condition: 'From above' }],
            },
            grants: {
                skills: [{ name: 'Awareness', specialization: 'Sight', level: 'plus10' }],
                talents: [{ name: 'Jaded', specialization: 'Any' }],
                traits: [{ name: 'Fear', level: 2 }],
                specialAbilities: [{ name: 'Fixture Ability', description: 'Does a thing.' }],
            },
        });

        // Reopened, every row is there; removing them all empties the talent again.
        await openEditor(page);
        for (const { section, rows } of OTHER_TABS) {
            await showTab(section);
            for (const { list } of rows) {
                await editor.locator(`div[data-category="${section}"][data-type="${list}"] [data-action="removeItem"]`).click();
                await expect(editor.locator(`[name^="${section}.${list}.0."]`)).toHaveCount(0);
            }
        }
        await save();
        await expect.poll(stored).toMatchObject({
            prerequisites: { characteristics: { strength: 0 }, skills: [], talents: [] },
            situational: { characteristics: [], skills: [], combat: [] },
            grants: { skills: [], talents: [], traits: [], specialAbilities: [] },
        });
    });
});
