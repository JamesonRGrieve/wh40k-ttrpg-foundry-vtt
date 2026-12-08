import type { Locator, Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: a record made in play works like a compendium one (operator 2026-12-04:
 * "All entities should be creatable in system with that setting created and all
 * should fully function"; playtest: a player could not add a missing DH1 career).
 *
 * - A hand-made career's advance table is filled in on its own sheet: a rank, then
 *   an advance inside that rank, both saved to the item.
 * - Its characteristic costs, a free-form object, save from their JSON box.
 * - The Origin Path Builder offers the hand-made career, and leaves out an
 *   alternative career (one taken later from the Advancement dialog).
 * - A gear item's per-line cost saves through the shared cost section, which its
 *   own sheet did not edit before.
 *
 * Each flow records under `custom-career.flow`. Keys MUST match CUSTOM_CAREER_FLOWS
 * in scripts/e2e-coverage.mjs.
 */

const CUSTOM_CAREER_FLOWS = ['advance-table-saved', 'characteristic-costs-saved', 'offered-in-builder', 'alternative-not-offered', 'gear-cost-saved'] as const;
type FlowName = (typeof CUSTOM_CAREER_FLOWS)[number];

const PREFIX = 'e2e custom career';
const STEP = { timeout: scaledMs(30_000) };

interface ItemLike {
    id: string;
    name: string;
    type: string;
    system: {
        careerAdvancement?: { characteristicCosts: object; ranks: Array<{ advances: Array<{ name: string; cost: number }> }> };
        cost?: { dh2?: { influence: number | null } };
    };
    sheet: { id: string; rendered: boolean; inEditMode: boolean; render: (o: { force: boolean }) => Promise<object>; close: () => Promise<object> };
    delete: () => Promise<object>;
}
interface BuilderLike {
    allOrigins: Array<{ name: string }>;
    lineageOrigins: Array<{ name: string }>;
    _loadOrigins: () => Promise<void>;
}
interface Globals {
    Item: { create: (d: object) => Promise<ItemLike | null> };
    Actor: { create: (d: object) => Promise<{ id: string; delete: () => Promise<object> } | null> };
    game: {
        items: { get: (id: string) => ItemLike | undefined; filter: (fn: (i: ItemLike) => boolean) => ItemLike[] };
        actors: { get: (id: string) => object | undefined; filter: (fn: (a: { name: string }) => boolean) => Array<{ delete: () => Promise<object> }> };
        wh40k: { OriginPathBuilder: new (actor: object) => BuilderLike };
    };
}

/** A DH1 hand-made career, an alternative career for the Guardsman, and a gear item, as world items. */
async function setUp(page: Page): Promise<{ careerId: string; gearId: string; actorId: string }> {
    return page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        const career = await g.Item.create({
            name: `${prefix} Hand-made Career`,
            type: 'originPath',
            system: { step: 'career', stepIndex: 1, gameSystem: 'dh1' },
        });
        await g.Item.create({
            name: `${prefix} Alternative Career`,
            type: 'originPath',
            system: { step: 'career', stepIndex: 1, gameSystem: 'dh1', careerAdvancement: { alternativeTo: { hostNames: ['Guardsman'], fromRank: 2 } } },
        });
        const gear = await g.Item.create({ name: `${prefix} gear`, type: 'gear' });
        const actor = await g.Actor.create({ name: `${prefix} acolyte`, type: 'dh1-character' });
        if (career === null || gear === null || actor === null) throw new Error('probe documents not created');
        return { careerId: career.id, gearId: gear.id, actorId: actor.id };
    }, PREFIX);
}

/** Open a world item's sheet in edit mode; its window as a locator. */
async function openForEdit(page: Page, itemId: string): Promise<Locator> {
    const sheetId = await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const item = (globalThis as unknown as Globals).game.items.get(id);
        if (item === undefined) return '';
        await item.sheet.render({ force: true });
        await globalThis.wh40kE2E.waitFor(() => item.sheet.rendered, 'item sheet render', globalThis.wh40kE2E.scaledMs(10_000));
        return item.sheet.id;
    }, itemId);
    const sheet = page.locator(`#${sheetId}`);
    const editing = await page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        return (globalThis as unknown as Globals).game.items.get(id)?.sheet.inEditMode ?? false;
    }, itemId);
    if (!editing) await sheet.locator('.window-header .mode-slider, [data-action="toggleEditMode"]').first().click(STEP);
    await expect
        .poll(
            async () =>
                page.evaluate((id: string) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    return (globalThis as unknown as Globals).game.items.get(id)?.sheet.inEditMode ?? false;
                }, itemId),
            STEP,
        )
        .toBe(true);
    return sheet;
}

/** The stored item, read fresh. */
async function stored(page: Page, itemId: string): Promise<ItemLike['system'] | null> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const item = (globalThis as unknown as Globals).game.items.get(id);
        return item === undefined ? null : (JSON.parse(JSON.stringify(item.system)) as ItemLike['system']);
    }, itemId);
}

async function cleanup(page: Page): Promise<void> {
    await page.evaluate(async (prefix: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as Globals;
        for (const item of g.game.items.filter((i) => i.name.startsWith(prefix))) {
            // eslint-disable-next-line no-await-in-loop -- one sheet closed and its item deleted at a time
            await item.sheet.close();
            // eslint-disable-next-line no-await-in-loop -- see above
            await item.delete();
        }
        await Promise.all(g.game.actors.filter((a) => a.name.startsWith(prefix)).map(async (a) => a.delete()));
    }, PREFIX);
}

test.describe.serial('a record made in play fully functions (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test("a hand-made career's advance table saves and the builder offers it; an alternative career is left out", async ({ page }) => {
        await joinOrSkip(page);
        await cleanup(page);
        const ids = await setUp(page);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        try {
            // The career's advance table: add a rank, then an advance inside that rank.
            const career = await openForEdit(page, ids.careerId);
            await career.locator('[data-action="addEntry"][data-path="system.careerAdvancement.ranks"]').click(STEP);
            const addAdvance = career.locator('[data-action="addEntry"][data-path="system.careerAdvancement.ranks.0.advances"]');
            await addAdvance.click(STEP);
            const name = career.locator('[name="system.careerAdvancement.ranks.0.advances.0.name"]');
            const firstAdvance = async (): Promise<string> =>
                JSON.stringify((await stored(page, ids.careerId))?.careerAdvancement?.ranks.at(0)?.advances.at(0) ?? null);
            await name.fill('Dodge', STEP);
            await name.press('Tab');
            // Each change saves and re-renders the sheet: type the next field only once the last has saved,
            // or the re-render replaces the input under the typing.
            try {
                await expect
                    .poll(async () => (await stored(page, ids.careerId))?.careerAdvancement?.ranks.at(0)?.advances.at(0)?.name ?? null, STEP)
                    .toBe('Dodge');
            } catch (error) {
                // What the sheet shows against what was stored, and anything it told the user, so a failure explains itself.
                const shown = await name.evaluate((input: HTMLInputElement) => ({ value: input.value, inForm: input.form !== null, name: input.name }));
                const notices = await page.locator('#notifications li').allTextContents();
                const detail = `stored ${await firstAdvance()}; input ${JSON.stringify(shown)}; notices ${JSON.stringify(notices)}`;
                throw new Error(`the advance's name did not save: ${detail}`, { cause: error });
            }
            const cost = career.locator('[name="system.careerAdvancement.ranks.0.advances.0.cost"]');
            await cost.fill('100', STEP);
            await cost.press('Tab');
            // Polled as the whole stored advance, so a failure shows what did save.
            await expect.poll(firstAdvance, STEP).toContain('"cost":100');
            const advance = (await stored(page, ids.careerId))?.careerAdvancement?.ranks.at(0)?.advances.at(0);
            results.push({ name: 'advance-table-saved', ok: advance?.name === 'Dodge' && advance.cost === 100, detail: JSON.stringify(advance) });
            await snap(page, 'custom-career-advance-table', { selector: `#${(await career.getAttribute('id')) ?? ''}` });

            // Its characteristic costs, a free-form object, save from the JSON box.
            const costs = career.locator('textarea[data-schema-json][name="system.careerAdvancement.characteristicCosts"]');
            await costs.fill('{"weaponSkill":[100,250,500,750]}', STEP);
            await costs.press('Tab');
            await expect
                .poll(async () => JSON.stringify((await stored(page, ids.careerId))?.careerAdvancement?.characteristicCosts ?? {}), STEP)
                .toBe('{"weaponSkill":[100,250,500,750]}');
            results.push({ name: 'characteristic-costs-saved', ok: true, detail: 'saved' });

            // The builder offers the hand-made career and leaves out the alternative one.
            const offered = await page.evaluate(
                async (args: { actorId: string; prefix: string }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as Globals;
                    const actor = g.game.actors.get(args.actorId);
                    if (actor === undefined) return [];
                    const builder = new g.game.wh40k.OriginPathBuilder(actor);
                    await builder._loadOrigins();
                    return [...builder.allOrigins, ...builder.lineageOrigins].map((o) => o.name).filter((n) => n.startsWith(args.prefix));
                },
                { actorId: ids.actorId, prefix: PREFIX },
            );
            results.push({ name: 'offered-in-builder', ok: offered.includes(`${PREFIX} Hand-made Career`), detail: JSON.stringify(offered) });
            results.push({ name: 'alternative-not-offered', ok: !offered.includes(`${PREFIX} Alternative Career`), detail: JSON.stringify(offered) });

            // A gear item's DH2 Influence cost, through the shared cost section.
            const gear = await openForEdit(page, ids.gearId);
            const influence = gear.locator('[name="system.cost.dh2.influence"]');
            await influence.fill('20', STEP);
            await influence.press('Tab');
            await expect.poll(async () => (await stored(page, ids.gearId))?.cost?.dh2?.influence ?? null, STEP).toBe(20);
            results.push({ name: 'gear-cost-saved', ok: true, detail: 'saved' });
        } finally {
            await cleanup(page);
        }

        const failures: string[] = [];
        for (const flow of CUSTOM_CAREER_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('custom-career.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
