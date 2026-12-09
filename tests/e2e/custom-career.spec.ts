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
 * - Saving it leaves it a normal career: its alternative-career block stays off
 *   (null) until the author turns the switch on, which shows the block's fields,
 *   and back off.
 * - The Origin Path Builder offers the hand-made career, and leaves out an
 *   alternative career (one taken later from the Advancement dialog).
 * - A gear item's per-line cost saves through the shared cost section, which its
 *   own sheet did not edit before.
 *
 * Each flow records under `custom-career.flow`. Keys MUST match CUSTOM_CAREER_FLOWS
 * in scripts/e2e-coverage.mjs.
 */

const CUSTOM_CAREER_FLOWS = [
    'advance-table-saved',
    'characteristic-costs-saved',
    'alternative-switch',
    'offered-in-builder',
    'alternative-not-offered',
    'gear-cost-saved',
] as const;
type FlowName = (typeof CUSTOM_CAREER_FLOWS)[number];

const PREFIX = 'e2e custom career';
const STEP = { timeout: scaledMs(30_000) };

interface ItemLike {
    id: string;
    name: string;
    type: string;
    system: {
        careerAdvancement?: {
            characteristicCosts: object;
            ranks: Array<{ advances: Array<{ name: string; cost: number }> }>;
            alternativeTo: { fromRank: number } | null;
        };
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

/**
 * Wait until `input` is the element the sheet keeps: adding an entry re-renders the sheet
 * more than once, and text typed into an input a later render replaces never reaches the
 * form. The element is marked, and the wait ends once a mark survives a quiet spell.
 */
async function settled(input: Locator): Promise<void> {
    await expect(async () => {
        await input.evaluate((element) => element.setAttribute('data-e2e-settle', '1'));
        await new Promise((resolve) => {
            setTimeout(resolve, scaledMs(1_500));
        });
        expect(await input.getAttribute('data-e2e-settle')).toBe('1');
    }).toPass(STEP);
}

/**
 * Record, in the page, every change event on a career-advance input (its value and
 * whether the input was still in the document), every update sent for the item and
 * every one that came back, and every error Foundry reports, so a save that never
 * lands shows where the value was lost: never submitted, refused, or stored and lost.
 */
async function logCareerEdits(page: Page, itemId: string): Promise<void> {
    await page.evaluate((id: string) => {
        type CareerChange = { system?: { careerAdvancement?: object | null } };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime global Hooks is injected by the licensed app
        const g = globalThis as unknown as {
            Hooks: { on: (hook: string, fn: (...args: never[]) => void) => number };
            e2eCareerLog?: string[];
            e2eLastCareerChange?: string;
        };
        if (g.e2eCareerLog !== undefined) return;
        const log: string[] = [];
        g.e2eCareerLog = log;
        document.addEventListener(
            'change',
            (event) => {
                const target = event.target;
                if (target instanceof HTMLInputElement && target.name.includes('careerAdvancement.ranks')) {
                    log.push(`change ${target.name}=${JSON.stringify(target.value)} connected=${String(target.isConnected)}`);
                }
            },
            true,
        );
        const career = (changed: CareerChange): string => JSON.stringify(changed.system?.careerAdvancement ?? null).slice(0, 2_000);
        /** Every value under `value` that JSON would not carry faithfully (NaN, Infinity, undefined, a non-plain object), by path. */
        const unfaithful = (value: unknown, path: string, out: string[]): string[] => {
            if (value === null || typeof value !== 'object') return out;
            for (const key of Object.keys(value)) {
                const child: unknown = Reflect.get(value, key);
                const at = `${path}.${key}`;
                if (child === undefined || (typeof child === 'number' && !Number.isFinite(child))) out.push(`${at}=${String(child)}`);
                else if (child !== null && typeof child === 'object') {
                    const proto: object | null = Object.getPrototypeOf(child) as object | null;
                    if (!Array.isArray(child) && proto !== Object.prototype && proto !== null) out.push(`${at}:${child.constructor.name}`);
                    unfaithful(child, at, out);
                }
            }
            return out;
        };
        type Live = { id: string; updateSource: (changes: object, options: object) => object };
        g.Hooks.on('preUpdateItem', (doc: Live, changed: CareerChange, options: object) => {
            if (doc.id !== id) return;
            log.push(`update ${career(changed)} options ${JSON.stringify(options).slice(0, 300)}`);
            if (changed.system?.careerAdvancement === undefined) return;
            g.e2eLastCareerChange = JSON.stringify(changed);
            log.push(`unfaithful ${JSON.stringify(unfaithful(changed, 'changes', []).slice(0, 20))}`);
            // The client's own next step, on the live object: a dry run with no fallback; its diff is what is sent.
            try {
                const diff = doc.updateSource(structuredClone(changed), { clean: true, dryRun: true, fallback: false });
                log.push(`live dry run diff ${JSON.stringify(diff).slice(0, 600)}`);
            } catch (error) {
                log.push(`live dry run threw ${error instanceof Error ? error.message : String(error)}`);
            }
        });
        g.Hooks.on('updateItem', (doc: { id: string }, changed: object, options: object) => {
            if (doc.id === id) log.push(`updated ${JSON.stringify(changed).slice(0, 1_000)} options ${JSON.stringify(options).slice(0, 300)}`);
        });
        g.Hooks.on('error', (location: string, error: Error) => {
            log.push(`error ${location}: ${error.message}`);
        });
    }, itemId);
}

/** The item's stored `system.careerAdvancement` source, as JSON. */
async function storedCareerSource(page: Page, itemId: string): Promise<string> {
    return page.evaluate((id: string) => {
        type Stored = { _source: { system: { careerAdvancement?: object | null } } };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const item = (globalThis as unknown as { game: { items: { get: (key: string) => Stored | undefined } } }).game.items.get(id);
        return JSON.stringify(item?._source.system.careerAdvancement ?? null);
    }, itemId);
}

/**
 * Replay the last career change the sheet sent, after a save was lost: through the
 * client's own pre-update steps (a migrating clean, then a dry run with no fallback),
 * whose diff is what goes to the server, and then as a direct `item.update`, read back.
 * The first shows whether the client dropped the change, the second whether the
 * server did.
 */
async function replayCareerChange(page: Page, itemId: string): Promise<string> {
    return page.evaluate(async (id: string) => {
        type Probe = {
            _source: { system: { careerAdvancement: object | null } };
            constructor: { cleanData: (data: object, options: object, state: object) => object };
            updateSource: (changes: object, options: object) => object;
            update: (changes: object) => Promise<object | undefined>;
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { items: { get: (key: string) => Probe | undefined } }; e2eLastCareerChange?: string };
        const item = g.game.items.get(id);
        const sent = g.e2eLastCareerChange;
        if (item === undefined || sent === undefined) return 'no change to replay';
        const fresh = (): object => JSON.parse(sent) as object;
        let dryRun: string;
        try {
            const state = { creation: false, model: item, source: item._source };
            const cleaned = item.constructor.cleanData(fresh(), { migrate: true, sanitize: true, partial: true }, state);
            dryRun = JSON.stringify(item.updateSource(cleaned, { clean: true, dryRun: true, fallback: false })).slice(0, 1_000);
        } catch (error) {
            dryRun = `threw ${error instanceof Error ? error.message : String(error)}`;
        }
        let direct: string;
        try {
            await item.update(fresh());
            direct = JSON.stringify(item._source.system.careerAdvancement).slice(0, 600);
        } catch (error) {
            direct = `threw ${error instanceof Error ? error.message : String(error)}`;
        }
        return `dry run diff ${dryRun}; direct update stored ${direct}`;
    }, itemId);
}

/** The page's career edit log (see {@link logCareerEdits}). */
async function careerLog(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: the log is a page global this spec installs
        return (globalThis as unknown as { e2eCareerLog?: string[] }).e2eCareerLog ?? [];
    });
}

/** Type `text` into `input` once and leave it; that one typing must save (`saved` comes to contain `expected`). */
async function typeOnce(page: Page, input: Locator, text: string, saved: () => Promise<string>, expected: string, itemId: string): Promise<void> {
    await settled(input);
    await input.fill(text, STEP);
    await input.press('Tab');
    try {
        await expect.poll(saved, STEP).toContain(expected);
    } catch (error) {
        const log = JSON.stringify(await careerLog(page));
        const source = await storedCareerSource(page, itemId);
        throw new Error(`"${text}" did not save: stored ${await saved()}; source ${source}; edits ${log}; replay ${await replayCareerChange(page, itemId)}`, {
            cause: error,
        });
    }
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
            const firstAdvance = async (): Promise<string> =>
                JSON.stringify((await stored(page, ids.careerId))?.careerAdvancement?.ranks.at(0)?.advances.at(0) ?? null);
            const advanceInput = (field: string): Locator => career.locator(`[name="system.careerAdvancement.ranks.0.advances.0.${field}"]`);
            // The level (1-4) is a number box: Foundry's range slider for a bounded number cannot be
            // empty, so an unset level submitted NaN and the save dropped the whole table.
            await expect(advanceInput('level')).toHaveAttribute('type', 'number', STEP);
            await expect(advanceInput('level')).toHaveValue('', STEP);
            await logCareerEdits(page, ids.careerId);
            await typeOnce(page, advanceInput('name'), 'Dodge', firstAdvance, '"name":"Dodge"', ids.careerId);
            await typeOnce(page, advanceInput('cost'), '100', firstAdvance, '"cost":100', ids.careerId);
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

            // Every save so far left it a normal career; the switch turns the alternative block on, then off.
            const alternative = async (): Promise<string> => JSON.stringify((await stored(page, ids.careerId))?.careerAdvancement?.alternativeTo ?? null);
            const stayedOff = await alternative();
            const toggle = career.locator('[data-action="toggleGroup"][data-path="system.careerAdvancement.alternativeTo"]');
            await toggle.click(STEP);
            await expect.poll(alternative, STEP).toContain('"fromRank":1');
            await expect(career.locator('[name="system.careerAdvancement.alternativeTo.fromRank"]')).toBeVisible(STEP);
            await expect(toggle).toHaveAttribute('aria-pressed', 'true', STEP);
            await snap(page, 'custom-career-alternative-switch-on', { selector: `#${(await career.getAttribute('id')) ?? ''}` });
            await toggle.click(STEP);
            await expect.poll(alternative, STEP).toBe('null');
            await expect(career.locator('[name="system.careerAdvancement.alternativeTo.fromRank"]')).toHaveCount(0, STEP);
            results.push({ name: 'alternative-switch', ok: stayedOff === 'null', detail: `before the switch: ${stayedOff}` });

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
