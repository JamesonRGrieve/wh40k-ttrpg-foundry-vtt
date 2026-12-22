import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { closeAllWindows, dh1Character, listed, openAdvancement, STEP } from './lib/dh1-advancement';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { deleteProbeActors } from './lib/sheet-probe';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Tier B: a DH1 character takes an alternative career (operator choice 2026-12-02).
 *
 * An alternative career is a career doc whose `alternativeTo` names its host
 * careers; the career cache merges it onto each host. The spec adds one to the
 * running cache's Guardsman table, opened from rank 5 with a Corruption ceiling,
 * named by its printed plural ("Guardsmen"). A tainted Guardsman sees it closed
 * with the reason; a clean rank-6 Guardsman takes it, the rank is stored, and from
 * there its advances replace the Guardsman's.
 *
 * Each flow records under `alternative-careers.flow`. Keys MUST match
 * ALTERNATIVE_CAREER_FLOWS in scripts/e2e-coverage.mjs.
 */

const ALTERNATIVE_CAREER_FLOWS = ['listed-for-host', 'closed-by-requirement', 'taken-at-rank', 'advances-replaced'] as const;
type FlowName = (typeof ALTERNATIVE_CAREER_FLOWS)[number];

/**
 * The books' Alternate Rank (operator report 2026-12-05: a Tech-Priest could take
 * Factor of the Lathes only at creation, never at rank 3). An alternate rank made in
 * the world is offered to a rank-3 Tech-Priest, who takes it in place of rank 3 and
 * keeps the advances of ranks 1 and 2. Keys MUST match ALTERNATE_RANK_FLOWS in
 * scripts/e2e-coverage.mjs.
 */
const ALTERNATE_RANK_FLOWS = ['world-alternate-offered', 'taken-in-place-of-rank', 'career-goes-on'] as const;
type AlternateRankFlow = (typeof ALTERNATE_RANK_FLOWS)[number];

/**
 * The books' Alternate Rank Structure (PDF Parser 2026-12-08: the Crimson Guard
 * Soldier and the Lathesmaster replace their host's whole career, starting package
 * included, from rank 1). One made in the world is offered by the builder in its
 * host's place, and a character created into it advances from its own table. Keys
 * MUST match ALTERNATE_STRUCTURE_FLOWS in scripts/e2e-coverage.mjs.
 */
const ALTERNATE_STRUCTURE_FLOWS = ['offered-at-creation', 'starting-rank-offered-at-creation', 'created-into-structure'] as const;
type AlternateStructureFlow = (typeof ALTERNATE_STRUCTURE_FLOWS)[number];

/**
 * A character created as a Lathesmaster (an Alternate Starting Rank of the Scum, with its own
 * cost table for the whole career, operator ruling #132) prices characteristics from that
 * table, buys a "choose one" advance for the Trade it picks, and takes an advance printed
 * "may be taken up to 2 times" twice. MUST match STARTING_RANK_FLOWS in scripts/e2e-coverage.mjs.
 */
const STARTING_RANK_FLOWS = ['own-cost-table', 'specialisation-picked', 'taken-twice'] as const;
type StartingRankFlow = (typeof STARTING_RANK_FLOWS)[number];

const GUARDSMAN = compendiumUuid({ line: 'dh1', category: 'origins' }, '50246daaaf45cce5');
const TECH_PRIEST = compendiumUuid({ line: 'dh1', category: 'origins' }, '52aab98382185c88');
const LATHESMASTER = compendiumUuid({ line: 'dh1', category: 'origins' }, 'LathesmasterDh1A');
const WORLD_ALTERNATE = 'e2e-factor';
const WORLD_STRUCTURE = 'e2e-crimson';
const ALTERNATIVE = 'e2e-templar';

/** A world alternative career, as In-Game Record Creation makes one. */
interface WorldAlternative {
    key: string;
    name: string;
    host: string;
    span: 'rank' | 'career';
    startingOnly: boolean;
    title: string;
    skill: string;
}

const FACTOR: WorldAlternative = {
    key: WORLD_ALTERNATE,
    name: 'E2E Factor',
    host: 'Tech-Priest',
    span: 'rank',
    startingOnly: false,
    title: 'Factor',
    skill: 'Blather',
};
const SISTER: WorldAlternative = {
    key: 'e2e-sister',
    name: 'E2E Sister',
    host: 'Adept',
    span: 'rank',
    startingOnly: true,
    title: 'Sister',
    skill: 'Logic',
};
const CRIMSON: WorldAlternative = {
    key: WORLD_STRUCTURE,
    name: 'E2E Crimson Guard',
    host: 'Guardsman',
    span: 'career',
    startingOnly: false,
    title: 'Crimson Guard',
    skill: 'Psyniscience',
};

interface CareerTableLike {
    CAREER_INFO: { name: string };
    ALTERNATIVES: object[];
}

/** Add the test's alternative career to the running cache's Guardsman table. */
async function addAlternative(page: Page): Promise<boolean> {
    return page.evaluate(async (key: string) => {
        const url = '/systems/wh40k-rpg/module/config/advancements/career-advancement-cache.js';
        const cache = (await import(/* @vite-ignore */ url)) as {
            careerAdvancementIndexReady: () => Promise<void>;
            getCareerAdvancementRegistry: (line: string) => Record<string, CareerTableLike>;
        };
        await cache.careerAdvancementIndexReady();
        const guardsman = Object.values(cache.getCareerAdvancementRegistry('dh1')).find((table) => table.CAREER_INFO.name === 'Guardsman');
        if (guardsman === undefined) return false;
        const advance = (name: string): object => ({ name, cost: 100, type: 'skill', prerequisites: [] });
        guardsman.ALTERNATIVES.push({
            key,
            name: 'E2E Templar',
            fromRank: 5,
            // An Alternative Career: it replaces the Guardsman from the rank it is taken at.
            span: 'career',
            requirements: [{ type: 'corruption', key: 'corruption', max: 9 }],
            requirementsText: 'Guardsman, rank 5 or higher, fewer than 10 Corruption Points',
            ranks: [{ rank: 6, branch: '', title: 'Templar', minXp: 6000, advances: [advance('Psyniscience')] }],
            costs: {},
        });
        // Two dozen more, closed to these characters: the list outgrows the window it used to push the advances out of.
        for (let index = 1; index <= 24; index++) {
            guardsman.ALTERNATIVES.push({
                key: `e2e-filler-${index}`,
                name: `E2E Alternate Rank ${index}`,
                fromRank: 8,
                span: 'rank',
                requirements: [],
                requirementsText: 'Guardsman, rank 8',
                ranks: [{ rank: 8, branch: '', title: `Filler ${index}`, minXp: 10_000, advances: [advance('Psyniscience')] }],
                costs: {},
            });
        }
        return true;
    }, ALTERNATIVE);
}

/**
 * Make an alternative career opening at rank 1 in the world, as In-Game Record
 * Creation does, and wait until the career index (rebuilt on the item's creation)
 * offers it to its host. Returns the world item's id, or null when it never appeared.
 */
async function createWorldAlternate(page: Page, alternative: WorldAlternative): Promise<string | null> {
    return page.evaluate(async ({ key, name, host, span, startingOnly, title, skill }: WorldAlternative) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { Item: { create: (data: object) => Promise<{ id: string } | null> } };
        const advance = (advanceName: string): object => ({ name: advanceName, cost: 100, type: 'skill', prerequisites: [] });
        const item = await g.Item.create({
            name,
            type: 'originPath',
            system: {
                step: 'career',
                stepIndex: 1,
                gameSystem: 'dh1',
                identifier: key,
                careerAdvancement: {
                    ranks: [{ rank: 1, title, minXp: null, advances: [advance(skill)] }],
                    alternativeTo: { hostNames: [host], fromRank: 1, span, startingOnly, requirementsText: `${host}, rank 1 or higher` },
                },
            },
        });
        if (item === null) return null;
        const url = '/systems/wh40k-rpg/module/config/advancements/career-advancement-cache.js';
        const cache = (await import(/* @vite-ignore */ url)) as {
            getCareerAdvancementRegistry: (line: string) => Record<string, { CAREER_INFO: { name: string }; ALTERNATIVES: Array<{ key: string }> }>;
        };
        const offered = (): boolean =>
            Object.values(cache.getCareerAdvancementRegistry('dh1')).some(
                (table) => table.CAREER_INFO.name === host && table.ALTERNATIVES.some((entry) => entry.key === key),
            );
        try {
            await globalThis.wh40kE2E.waitFor(offered, 'the world alternative in the career index', 10_000);
        } catch {
            return null;
        }
        return item.id;
    }, alternative);
}

/** The origin names the Origin Path Builder offers a fresh DH1 character, among those starting with `prefix`. */
async function builderOffers(page: Page, actorId: string, prefix: string): Promise<string[]> {
    return page.evaluate(
        async (args: { actorId: string; prefix: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as {
                game: {
                    actors: { get: (i: string) => object | undefined };
                    wh40k: {
                        OriginPathBuilder: new (actor: object) => {
                            allOrigins: Array<{ name: string }>;
                            lineageOrigins: Array<{ name: string }>;
                            _loadOrigins: () => Promise<void>;
                        };
                    };
                };
            };
            const actor = g.game.actors.get(args.actorId);
            if (actor === undefined) return [];
            const builder = new g.game.wh40k.OriginPathBuilder(actor);
            await builder._loadOrigins();
            return [...builder.allOrigins, ...builder.lineageOrigins].map((o) => o.name).filter((n) => n.startsWith(args.prefix));
        },
        { actorId, prefix },
    );
}

async function deleteWorldItem(page: Page, itemId: string): Promise<void> {
    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { items: { get: (i: string) => { delete: () => Promise<unknown> } | undefined } } };
        await g.game.items.get(id)?.delete();
    }, itemId);
}

async function takenAlternatives(page: Page, actorId: string): Promise<Array<{ identifier: string; rank: number }>> {
    return page.evaluate((id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            game: { actors: { get: (i: string) => { system: { alternativeCareers?: Array<{ identifier: string; rank: number }> } } | undefined } };
        };
        return g.game.actors.get(id)?.system.alternativeCareers ?? [];
    }, actorId);
}

test.describe.serial('DH1 alternative careers (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));
    test('a Guardsman is offered an alternative career, a tainted one is refused it, and a clean one takes it', async ({ page }) => {
        await joinOrSkip(page);
        expect(await addAlternative(page), 'the Guardsman career table is in the cache').toBe(true);
        const results: Array<{ name: FlowName; ok: boolean; detail: string }> = [];
        const record = (name: FlowName, ok: boolean, detail: string): void => {
            results.push({ name, ok, detail });
        };
        const actors: string[] = [];
        try {
            // A Guardsman with 12 Corruption: listed, but closed with the reason.
            const tainted = await dh1Character(page, 'e2e-alt-tainted', 6000, [GUARDSMAN], { corruption: 12 });
            actors.push(tainted);
            let appId = await openAdvancement(page, tainted);
            // However many are offered, the list scrolls in its own box and the advances stay in the window.
            const windowBox = await page.locator(`#${appId}`).boundingBox();
            const contentBox = await page.locator(`#${appId} [data-wh40k-hook="adv__content"]`).boundingBox();
            await snap(page, 'dh1-alternative-careers-long-list', { selector: `#${appId}` });
            expect(contentBox?.height ?? 0).toBeGreaterThan(150);
            expect((contentBox?.y ?? 0) + (contentBox?.height ?? 0)).toBeLessThanOrEqual((windowBox?.y ?? 0) + (windowBox?.height ?? 0) + 1);
            const row = page.locator(`#${appId} [data-alternative-row="${ALTERNATIVE}"]`);
            const listedForHost = (await row.count()) === 1;
            const reason = listedForHost ? await row.innerText() : '';
            const disabled = listedForHost && (await row.locator('[data-action="takeAlternativeCareer"]').isDisabled());
            record('listed-for-host', listedForHost && reason.includes('Guardsman, rank 5 or higher'), `row ${listedForHost ? 'shown' : 'missing'}: ${reason}`);
            record('closed-by-requirement', disabled && reason.includes('Corruption'), `take ${disabled ? 'disabled' : 'enabled'}; ${reason}`);
            await snap(page, 'dh1-alternative-career-closed', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            await closeAllWindows(page);

            // A clean rank-6 Guardsman takes it, at rank 6.
            const veteran = await dh1Character(page, 'e2e-alt-veteran', 6000, [GUARDSMAN]);
            actors.push(veteran);
            appId = await openAdvancement(page, veteran);
            const before = await listed(page, appId, 'skills');
            await snap(page, 'dh1-alternative-career-offered', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            await page.locator(`#${appId} [data-action="takeAlternativeCareer"][data-alternative="${ALTERNATIVE}"]`).click(STEP);
            await page.locator('.confirmation-dialog').last().locator('[data-action="confirm"]').click(STEP);
            await expect.poll(async () => takenAlternatives(page, veteran)).toEqual([{ identifier: ALTERNATIVE, rank: 6 }]);
            const takenRow = (await page.locator(`#${appId} [data-action="takeAlternativeCareer"]`).count()) === 0;
            record('taken-at-rank', takenRow, `stored ${JSON.stringify(await takenAlternatives(page, veteran))}; offer ${takenRow ? 'gone' : 'still shown'}`);

            // From rank 6 its advances replace the Guardsman's: its skill appears, rank 6's paths go.
            const after = await listed(page, appId, 'skills');
            await snap(page, 'dh1-alternative-career-taken', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            const replaced =
                after.some((name) => name.startsWith('Psyniscience')) &&
                !before.some((name) => name.startsWith('Psyniscience')) &&
                after.length <= before.length + 1;
            record('advances-replaced', replaced, `before [${before.join(', ')}]; after [${after.join(', ')}]`);
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
        }

        const failures: string[] = [];
        for (const flow of ALTERNATIVE_CAREER_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('alternative-careers.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });

    test('a rank-3 Tech-Priest takes an alternate rank made in the world in place of rank 3, and keeps ranks 1 and 2', async ({ page }) => {
        await joinOrSkip(page);
        const results: Array<{ name: AlternateRankFlow; ok: boolean; detail: string }> = [];
        const record = (name: AlternateRankFlow, ok: boolean, detail: string): void => {
            results.push({ name, ok, detail });
        };
        const actors: string[] = [];
        const itemId = await createWorldAlternate(page, FACTOR);
        try {
            record(
                'world-alternate-offered',
                itemId !== null,
                itemId === null ? 'the world alternate rank never reached the career index' : `world item ${itemId}`,
            );
            // 1000 XP is the Tech-Priest's rank 3.
            const priest = await dh1Character(page, 'e2e-alt-rank-priest', 1000, [TECH_PRIEST]);
            actors.push(priest);
            const appId = await openAdvancement(page, priest);
            const before = await listed(page, appId, 'skills');
            const take = page.locator(`#${appId} [data-action="takeAlternativeCareer"][data-alternative="${WORLD_ALTERNATE}"]`);
            await snap(page, 'dh1-alternate-rank-offered', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            const offered = (await take.count()) === 1 && !(await take.isDisabled());
            if (offered) {
                await take.click(STEP);
                await page.locator('.confirmation-dialog').last().locator('[data-action="confirm"]').click(STEP);
                await expect.poll(async () => takenAlternatives(page, priest)).toEqual([{ identifier: WORLD_ALTERNATE, rank: 3 }]);
            }
            const stored = await takenAlternatives(page, priest);
            const takenNote = await page.locator(`#${appId} [data-wh40k-hook="adv__alternative-taken"]`).count();
            record(
                'taken-in-place-of-rank',
                offered && stored.length === 1 && stored[0]?.rank === 3 && takenNote === 1,
                `offer ${offered ? 'open' : 'missing or closed'}; stored ${JSON.stringify(stored)}; note ${takenNote}`,
            );

            // Its scheme stands in for rank 3; ranks 1 and 2 (Demolition is rank 2's) stay the career's.
            const after = await listed(page, appId, 'skills');
            await snap(page, 'dh1-alternate-rank-taken', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            const goesOn =
                after.some((name) => name.startsWith('Blather')) &&
                !before.some((name) => name.startsWith('Blather')) &&
                after.some((name) => name.startsWith('Demolition'));
            record('career-goes-on', goesOn, `before [${before.join(', ')}]; after [${after.join(', ')}]`);
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
            if (itemId !== null) await deleteWorldItem(page, itemId);
        }

        const failures: string[] = [];
        for (const flow of ALTERNATE_RANK_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('alternate-ranks.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });

    test('an Alternate Rank Structure is offered at creation in its host’s place, and a character created into it advances from its table', async ({
        page,
    }) => {
        await joinOrSkip(page);
        const results: Array<{ name: AlternateStructureFlow; ok: boolean; detail: string }> = [];
        const record = (name: AlternateStructureFlow, ok: boolean, detail: string): void => {
            results.push({ name, ok, detail });
        };
        const actors: string[] = [];
        const structureId = await createWorldAlternate(page, CRIMSON);
        const rankId = await createWorldAlternate(page, FACTOR);
        const sisterId = await createWorldAlternate(page, SISTER);
        try {
            expect(structureId, 'the world Alternate Rank Structure reached the career index').not.toBeNull();
            // The builder lists the structure as a starting career; the one-rank Alternate Rank stays for play.
            const fresh = await dh1Character(page, 'e2e-alt-structure-fresh', 0, []);
            actors.push(fresh);
            const offered = await builderOffers(page, fresh, 'E2E ');
            record('offered-at-creation', offered.includes(CRIMSON.name) && !offered.includes(FACTOR.name), `builder offers [${offered.join(', ')}]`);
            record('starting-rank-offered-at-creation', sisterId !== null && offered.includes(SISTER.name), `builder offers [${offered.join(', ')}]`);

            // Created into it: its own rank-1 advance is listed, and it is not offered again.
            const created = await dh1Character(page, 'e2e-alt-structure-created', 0, [`Item.${structureId ?? ''}`]);
            actors.push(created);
            const appId = await openAdvancement(page, created);
            const skills = await listed(page, appId, 'skills');
            const reoffered = await page.locator(`#${appId} [data-action="takeAlternativeCareer"][data-alternative="${WORLD_STRUCTURE}"]`).count();
            await snap(page, 'dh1-alternate-structure-created', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            record(
                'created-into-structure',
                skills.some((name) => name.startsWith(CRIMSON.skill)) && reoffered === 0,
                `skills [${skills.join(', ')}]; offered again ${reoffered}`,
            );
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
            if (structureId !== null) await deleteWorldItem(page, structureId);
            if (rankId !== null) await deleteWorldItem(page, rankId);
            if (sisterId !== null) await deleteWorldItem(page, sisterId);
        }

        const failures: string[] = [];
        for (const flow of ALTERNATE_STRUCTURE_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('alternate-structures.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });

    test('a Lathesmaster prices characteristics from its own table, picks a Trade, and takes Sound Constitution twice', async ({ page }) => {
        await joinOrSkip(page);
        const results: Array<{ name: StartingRankFlow; ok: boolean; detail: string }> = [];
        const record = (name: StartingRankFlow, ok: boolean, detail: string): void => {
            results.push({ name, ok, detail });
        };
        const actors: string[] = [];
        try {
            const lathesmaster = await dh1Character(page, 'e2e-lathesmaster', 1000, [LATHESMASTER]);
            actors.push(lathesmaster);
            const appId = await openAdvancement(page, lathesmaster);

            // Agility costs 500 at Simple on the Lathesmaster's table; the Scum's would be 100.
            const agility = await page
                .locator(`#${appId} [data-action="purchaseCharacteristic"][data-characteristic="agility"]`)
                .evaluate((el) => el.parentElement?.textContent ?? '');
            record('own-cost-table', /\b500\b/u.test(agility) && !/\b100\b/u.test(agility), `agility row: ${agility.replace(/\s+/gu, ' ').trim()}`);

            // "Trade (Any One)": the purchase asks which Trade, and that one is bought.
            await page.locator(`#${appId} [data-action="switchTab"][data-tab="skills"]`).click(STEP);
            await page.waitForTimeout(scaledMs(400));
            const tradeRow = page.locator(`#${appId} [data-action="openCompendiumItem"][data-name="Trade"]`).first().locator('xpath=../..');
            await tradeRow.locator('[data-action="purchaseAdvance"]').click(STEP);
            const prompt = page.locator('.application.dialog').last();
            const canonical = prompt.locator('select[name="canonical"]');
            let trade = 'Armourer';
            if ((await canonical.count()) > 0) {
                trade = (await canonical.locator('option').first().getAttribute('value')) ?? trade;
                await canonical.selectOption(trade);
            } else await prompt.locator('input[name="custom"]').fill(trade);
            await snap(page, 'dh1-lathesmaster-trade-picker', { selector: '.application.dialog' });
            await prompt.locator('button[data-action="ok"]').click(STEP);
            await page.locator('.confirmation-dialog').last().locator('[data-action="confirm"]').click(STEP);
            const tradeEntries = async (): Promise<Array<{ name: string; advance: number }>> =>
                page.evaluate((id) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as {
                        game: {
                            actors: {
                                get: (i: string) => { system: { skills: Record<string, { entries?: Array<{ name: string; advance: number }> }> } } | undefined;
                            };
                        };
                    };
                    return g.game.actors.get(id)?.system.skills['trade']?.entries ?? [];
                }, lathesmaster);
            await expect.poll(async () => (await tradeEntries()).some((entry) => entry.name === trade)).toBe(true);
            const entries = await tradeEntries();
            record(
                'specialisation-picked',
                entries.some((entry) => entry.name === trade && entry.advance === 1) && !entries.some((entry) => entry.name === 'Any One'),
                `trade entries ${JSON.stringify(entries)}`,
            );

            // Sound Constitution, "may be taken up to 2 times": still for sale after one, owned after two.
            const buySoundConstitution = async (): Promise<number> => {
                await page.locator(`#${appId} [data-action="switchTab"][data-tab="talents"]`).click(STEP);
                await page.waitForTimeout(scaledMs(400));
                const row = page.locator(`#${appId} [data-action="openCompendiumItem"][data-name="Sound Constitution"]`).first().locator('xpath=../..');
                const buy = row.locator('[data-action="purchaseAdvance"]');
                const forSale = await buy.count();
                if (forSale > 0) {
                    await buy.click(STEP);
                    await page.locator('.confirmation-dialog').last().locator('[data-action="confirm"]').click(STEP);
                    await page.waitForTimeout(scaledMs(800));
                }
                return forSale;
            };
            const first = await buySoundConstitution();
            const second = await buySoundConstitution();
            const third = await buySoundConstitution();
            const held = await page.evaluate((id) => {
                // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                const g = globalThis as unknown as {
                    game: { actors: { get: (i: string) => { items: Array<{ type: string; name: string }> } | undefined } };
                };
                return g.game.actors.get(id)?.items.filter((item) => item.type === 'talent' && item.name === 'Sound Constitution').length ?? 0;
            }, lathesmaster);
            await snap(page, 'dh1-lathesmaster-taken-twice', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            record('taken-twice', first === 1 && second === 1 && third === 0 && held === 2, `for sale ${first}/${second}/${third}; held ${held}`);
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
        }

        const failures: string[] = [];
        for (const flow of STARTING_RANK_FLOWS) {
            const result = results.find((r) => r.name === flow);
            if (result?.ok === true) recordCoverage('starting-ranks.flow', flow);
            else failures.push(`flow ${flow}: ${result?.detail ?? 'flow did not run'}`);
        }
        expect(failures, failures.join('\n')).toEqual([]);
    });
});
