import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';
import { addCompendiumItems, cleanupProbes, openProbeSheet, showSheetTab } from './occult-sheet-flow';

/**
 * Tier B (#793): a character's origin characteristic modifiers reach its base once.
 *
 * The Origin Path Builder writes them into each characteristic's base on commit
 * and marks the base as including them. A character whose base was written any
 * other way (an import) carries no mark, so the actor reports what its base still
 * owes its origins and applies it once. A DH2 Voidborn owes Intelligence +5,
 * Willpower +5 and Strength −5; a second apply adds nothing, and a base already
 * marked owes nothing. The characteristic tooltip lists the origin under
 * "Included in base", apart from the modifiers added on top.
 */

// Found by name at run time; the public tree names no pack id.
const VOIDBORN = { line: 'dh2', documentName: 'Item', type: 'originPath', name: 'Voidborn' };
const BUILDER_URL = '/systems/wh40k-rpg/module/applications/character-creation/origin-path-builder.js';
const VOIDBORN_OWES = { intelligence: 5, willpower: 5, strength: -5 };
const ROLLED = { intelligence: 35, willpower: 30, strength: 30 };

/** What the actor reported and did, read in the page. */
interface OriginState {
    owed: Record<string, number>;
    bases: Record<string, number>;
    marked: boolean;
}

interface OriginActor {
    pendingOriginCorrection: Record<string, number>;
    applyOriginCorrection: () => Promise<Record<string, number>>;
    system: {
        characteristics: Record<string, { base: number }>;
        characterGeneration: { originModifiersInBase: boolean };
    };
    items: { find: (fn: (item: { type: string; system: object }) => boolean) => { system: object } | undefined };
}

interface OriginWindow {
    game: { actors: { get: (id: string) => OriginActor | undefined } };
}

interface GrantWindow {
    game: {
        actors: {
            get: (
                id: string,
            ) => { system: { skills: { dodge: { originRank: number; rank: number } }; originPath: { homeWorld: string; background: string } } } | undefined;
        };
    };
}

interface BuilderLike {
    selections: Map<string, { system: object }>;
    _collectOriginCharacteristicBonuses: () => Record<string, number>;
}

async function voidbornUuid(page: Page): Promise<string> {
    return page.evaluate(async (ref) => globalThis.wh40kE2E.compendiumUuid(ref), VOIDBORN);
}

/** A DH2 character with the rolled bases and the Voidborn origin, its sheet on the Skills tab. */
async function voidbornCharacter(page: Page, name: string, marked: boolean): Promise<{ actorId: string; sheetId: string }> {
    const characteristics = Object.fromEntries(Object.entries(ROLLED).map(([key, base]) => [key, { base }]));
    const ids = await openProbeSheet(
        page,
        { name, type: 'dh2-character', system: { gameSystem: 'dh2', characteristics, characterGeneration: { originModifiersInBase: marked } } },
        'skills',
    );
    await addCompendiumItems(page, ids.actorId, [await voidbornUuid(page)]);
    return ids;
}

async function originState(page: Page, actorId: string): Promise<OriginState> {
    return page.evaluate(
        ({ id, keys }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
            const actor = (globalThis as unknown as OriginWindow).game.actors.get(id);
            if (actor === undefined) throw new Error(`actor ${id} missing`);
            const characteristics = new Map(Object.entries(actor.system.characteristics));
            return {
                owed: actor.pendingOriginCorrection,
                bases: Object.fromEntries(keys.map((key) => [key, characteristics.get(key)?.base ?? Number.NaN])),
                marked: actor.system.characterGeneration.originModifiersInBase,
            };
        },
        { id: actorId, keys: Object.keys(ROLLED) },
    );
}

async function applyCorrection(page: Page, actorId: string): Promise<Record<string, number>> {
    return page.evaluate(async (id) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
        const actor = (globalThis as unknown as OriginWindow).game.actors.get(id);
        if (actor === undefined) throw new Error(`actor ${id} missing`);
        return actor.applyOriginCorrection();
    }, actorId);
}

/** The bases plus what the origin owes them. */
function corrected(): Record<string, number> {
    const owes = new Map(Object.entries(VOIDBORN_OWES));
    return Object.fromEntries(Object.entries(ROLLED).map(([key, base]) => [key, base + (owes.get(key) ?? 0)]));
}

test.describe.serial('origin characteristic modifiers reach the base once (Tier B, #793)', () => {
    test.setTimeout(scaledMs(180_000));

    test.beforeEach(async ({ page }) => {
        await joinOrSkip(page);
    });

    test.afterEach(async ({ page }) => {
        await cleanupProbes(page);
    });

    test('an imported Voidborn gets its origin modifiers once, and the tooltip lists them in the base', async ({ page }) => {
        const { actorId, sheetId } = await voidbornCharacter(page, 'Imported Voidborn', false);

        expect(await originState(page, actorId)).toEqual({ owed: VOIDBORN_OWES, bases: ROLLED, marked: false });
        expect(await applyCorrection(page, actorId)).toEqual(VOIDBORN_OWES);
        expect(await originState(page, actorId)).toEqual({ owed: {}, bases: corrected(), marked: true });

        // A second apply finds nothing owed and leaves the bases alone.
        expect(await applyCorrection(page, actorId)).toEqual({});
        expect(await originState(page, actorId)).toEqual({ owed: {}, bases: corrected(), marked: true });

        await showSheetTab(page, actorId, 'skills');
        const label = page.locator(`#${sheetId} [data-characteristic="intelligence"] > button[data-wh40k-tooltip="characteristic"]`);
        await expect(label).toBeVisible();
        await clearScreenOverlays(page, sheetId);
        await label.hover();
        // The tab's own tooltip still counts as visible while it fades out, so wait for this one by its type.
        const tooltip = page.locator('#tooltip.active.wh40k-tooltip--characteristic');
        await expect(tooltip).toBeVisible();
        const lists = await tooltip.locator('.wh40k-tooltip__sources').evaluateAll((els) =>
            els.map((el) => ({
                title: el.querySelector('.wh40k-tooltip__sources-title')?.textContent.trim() ?? '',
                rows: [...el.querySelectorAll('.wh40k-tooltip__source-name')].map((row) => row.textContent.trim()),
            })),
        );
        expect(lists).toContainEqual({ title: 'Included in base:', rows: ['Voidborn'] });
        expect(lists.filter((list) => list.title !== 'Included in base:').flatMap((list) => list.rows)).not.toContain('Voidborn');
        await snap(page, 'origin-characteristics-included-in-base', { selector: `#${sheetId}`, keepTooltip: true });
        recordCoverage('sheet.render', 'actor.originCharacteristicsInBase');
    });

    // An imported character's build already carries what its origins grant, so the
    // importer embeds them marked as applied: they name the steps and add nothing.
    // Outcast grants Dodge at Known; the build's own Dodge advance holds it.
    test('origins embedded with their grants applied name the steps and add nothing', async ({ page }) => {
        const outcast = await page.evaluate(async (ref) => globalThis.wh40kE2E.compendiumUuid(ref), { ...VOIDBORN, name: 'Outcast' });
        const characteristics = Object.fromEntries(Object.entries(ROLLED).map(([key, base]) => [key, { base }]));
        const skills = { dodge: { advance: 1 } };
        const make = async (name: string, applied: boolean): Promise<{ actorId: string; sheetId: string }> => {
            const ids = await openProbeSheet(
                page,
                {
                    name,
                    type: 'dh2-character',
                    system: {
                        gameSystem: 'dh2',
                        characteristics,
                        skills,
                        characterGeneration: { originModifiersInBase: applied, originGrantsApplied: applied },
                    },
                },
                'skills',
            );
            await addCompendiumItems(page, ids.actorId, [await voidbornUuid(page), outcast]);
            return ids;
        };
        const readDodge = async (id: string): Promise<{ originRank: number; rank: number; homeWorld: string; background: string }> =>
            page.evaluate((actorId) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const actor = (globalThis as unknown as GrantWindow).game.actors.get(actorId);
                if (actor === undefined) throw new Error(`actor ${actorId} missing`);
                const { dodge } = actor.system.skills;
                return {
                    originRank: dodge.originRank,
                    rank: dodge.rank,
                    homeWorld: actor.system.originPath.homeWorld,
                    background: actor.system.originPath.background,
                };
            }, id);

        const built = await make('Granting Outcast', false);
        expect(await readDodge(built.actorId)).toEqual({ originRank: 1, rank: 2, homeWorld: 'Voidborn', background: 'Outcast' });

        const imported = await make('Imported Outcast', true);
        expect(await readDodge(imported.actorId)).toEqual({ originRank: 0, rank: 1, homeWorld: 'Voidborn', background: 'Outcast' });
        expect(await originState(page, imported.actorId)).toEqual({ owed: {}, bases: ROLLED, marked: true });

        await showSheetTab(page, imported.actorId, 'skills');
        await clearScreenOverlays(page, imported.sheetId);
        await snap(page, 'origin-grants-applied-import', { selector: `#${imported.sheetId}` });
        recordCoverage('sheet.render', 'actor.originGrantsApplied');
    });

    test('a builder-committed Voidborn owes nothing, and the builder sums what an import is owed', async ({ page }) => {
        const { actorId, sheetId } = await voidbornCharacter(page, 'Built Voidborn', true);

        expect(await originState(page, actorId)).toEqual({ owed: {}, bases: ROLLED, marked: true });
        expect(await applyCorrection(page, actorId)).toEqual({});
        expect(await originState(page, actorId)).toEqual({ owed: {}, bases: ROLLED, marked: true });

        // The builder's commit sum and the actor's correction are one rule.
        const sums = await page.evaluate(
            async ({ id, builderUrl }) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: browser-context Foundry globals have no repo types
                const actor = (globalThis as unknown as OriginWindow).game.actors.get(id);
                if (actor === undefined) throw new Error(`actor ${id} missing`);
                const origin = actor.items.find((item) => item.type === 'originPath');
                if (origin === undefined) throw new Error('Voidborn missing');
                const mod = (await import(/* @vite-ignore */ builderUrl)) as { default: new (a: object) => BuilderLike };
                const builder = new mod.default(actor);
                builder.selections.set('homeWorld', { system: origin.system });
                return builder._collectOriginCharacteristicBonuses();
            },
            { id: actorId, builderUrl: BUILDER_URL },
        );
        expect(sums).toEqual(VOIDBORN_OWES);

        await showSheetTab(page, actorId, 'skills');
        await clearScreenOverlays(page, sheetId);
        await snap(page, 'origin-characteristics-builder-marked', { selector: `#${sheetId}` });
        recordCoverage('sheet.render', 'actor.originCharacteristicsMarked');
    });
});
