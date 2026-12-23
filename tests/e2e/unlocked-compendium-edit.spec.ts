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
 * Tier B (user report, 0.4.0): a GM edits items in a compendium they have unlocked.
 *
 * - A locked career's sheet has no Add button. Unlocked, a rank gains an advance, and
 *   the Advancement window offers it to a character of that career.
 * - An item or actor stored with one copy of a field per game line saves an edit to the copy
 *   the world shows: the copy's other fields and the other line's copy are kept.
 *
 * Each flow records under `unlocked-compendium.flow`. Keys MUST match
 * UNLOCKED_COMPENDIUM_FLOWS in scripts/e2e-coverage.mjs.
 */

const TECH_PRIEST = compendiumUuid({ line: 'dh1', category: 'origins' }, '52aab98382185c88');
const ADVANCES = 'system.careerAdvancement.ranks.0.advances';
/** A skill the Tech-Priest's own table does not offer. */
const ADDED = 'Blather';

interface Advance {
    name: string;
}
interface PackItem {
    id: string;
    system: { careerAdvancement: { ranks: Array<{ advances: Advance[] }> }; source: { book?: string; page?: string } };
    toObject: () => { system: { careerAdvancement: { ranks: object[] } } };
    update: (changes: object) => Promise<object>;
    sheet: { id: string; rendered: boolean; render: (options: { force: boolean }) => Promise<object>; close: () => Promise<object> };
}
interface Pack {
    collection: string;
    clear: () => void;
    configure: (configuration: { locked: boolean }) => Promise<object>;
    deleteCompendium: () => Promise<object>;
    getDocument: (id: string) => Promise<PackItem>;
}
interface Globals {
    fromUuid: (uuid: string) => Promise<PackItem & { pack: string }>;
    game: { packs: { get: (id: string) => Pack } };
    foundry: {
        documents: { collections: { CompendiumCollection: { createCompendium: (metadata: object) => Promise<Pack> } } };
        helpers: { SocketInterface: { dispatch: (event: string, request: object) => Promise<{ result: Array<{ system: object }> }> } };
    };
}

async function setLocked(page: Page, uuid: string, locked: boolean): Promise<void> {
    await page.evaluate(
        async (args: { uuid: string; locked: boolean }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const g = globalThis as unknown as Globals;
            const item = await g.fromUuid(args.uuid);
            await g.game.packs.get(item.pack).configure({ locked: args.locked });
        },
        { uuid, locked },
    );
}

/** Open a compendium item's sheet; its window's element id. */
async function openPackSheet(page: Page, uuid: string): Promise<string> {
    return page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const { sheet } = await (globalThis as unknown as Globals).fromUuid(id);
        await sheet.render({ force: true });
        await globalThis.wh40kE2E.waitFor(() => sheet.rendered, 'compendium item sheet', globalThis.wh40kE2E.scaledMs(10_000));
        return sheet.id;
    }, uuid);
}

async function firstRankAdvances(page: Page): Promise<string[]> {
    return page.evaluate(async (uuid: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const item = await (globalThis as unknown as Globals).fromUuid(uuid);
        return (item.system.careerAdvancement.ranks[0]?.advances ?? []).map((advance) => advance.name);
    }, TECH_PRIEST);
}

async function careerRanks(page: Page): Promise<object[]> {
    return page.evaluate(async (uuid: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        return (await (globalThis as unknown as Globals).fromUuid(uuid)).toObject().system.careerAdvancement.ranks;
    }, TECH_PRIEST);
}

async function restoreRanks(page: Page, ranks: object[]): Promise<void> {
    await page.evaluate(
        async (args: { uuid: string; ranks: object[] }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            const item = await (globalThis as unknown as Globals).fromUuid(args.uuid);
            await item.update({ 'system.careerAdvancement.ranks': args.ranks });
        },
        { uuid: TECH_PRIEST, ranks },
    );
}

test.describe.serial('editing an unlocked compendium (Tier B)', () => {
    test.setTimeout(scaledMs(300_000));

    test("a GM adds an advance to a compendium career's rank, and the Advancement window offers it", async ({ page }) => {
        await joinOrSkip(page);
        const actors: string[] = [];
        const ranks = await careerRanks(page);
        try {
            await setLocked(page, TECH_PRIEST, true);
            const lockedId = await openPackSheet(page, TECH_PRIEST);
            await expect(page.locator(`#${lockedId}`)).toBeVisible(STEP);
            await expect(page.locator(`#${lockedId} [data-action="addEntry"]`)).toHaveCount(0);
            await closeAllWindows(page);
            recordCoverage('unlocked-compendium.flow', 'locked-read-only');

            await setLocked(page, TECH_PRIEST, false);
            const before = await firstRankAdvances(page);
            expect(before).not.toContain(ADDED);
            const sheet = page.locator(`#${await openPackSheet(page, TECH_PRIEST)}`);
            await sheet.locator(`[data-action="addEntry"][data-path="${ADVANCES}"]`).click(STEP);
            await expect.poll(async () => (await firstRankAdvances(page)).length, STEP).toBe(before.length + 1);
            const row = `${ADVANCES}.${before.length}`;
            // A save redraws the sheet, so each value is typed again until it is the stored one.
            await expect(async () => {
                const name = sheet.locator(`[name="${row}.name"]`);
                await name.fill(ADDED, { timeout: scaledMs(5_000) });
                await name.press('Tab');
                await expect.poll(async () => firstRankAdvances(page), { timeout: scaledMs(5_000) }).toEqual([...before, ADDED]);
            }).toPass(STEP);
            await sheet.locator(`[name="${row}.name"]`).scrollIntoViewIfNeeded(STEP);
            await snap(page, 'unlocked-compendium-career-row-added', { selector: `#${(await sheet.getAttribute('id')) ?? ''}` });
            await closeAllWindows(page);
            recordCoverage('unlocked-compendium.flow', 'row-added');

            const priest = await dh1Character(page, 'e2e-unlocked-priest', 100, [TECH_PRIEST]);
            actors.push(priest);
            const appId = await openAdvancement(page, priest);
            const offered = await listed(page, appId, 'skills');
            await page.locator(`#${appId}`).getByText(ADDED).first().scrollIntoViewIfNeeded(STEP);
            await snap(page, 'unlocked-compendium-advance-offered', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });
            expect(
                offered.some((name) => name.startsWith(ADDED)),
                offered.join(', '),
            ).toBe(true);
            recordCoverage('unlocked-compendium.flow', 'reaches-advancement');
        } finally {
            await closeAllWindows(page);
            await deleteProbeActors(page, actors);
            await setLocked(page, TECH_PRIEST, false);
            await restoreRanks(page, ranks);
            await setLocked(page, TECH_PRIEST, true);
        }
        expect(await firstRankAdvances(page)).not.toContain(ADDED);
    });

    for (const [documentName, type] of [
        ['Item', 'talent'],
        ['Actor', 'dh2-npc'],
    ] as const) {
        test(`an ${documentName} edit is saved to the world line's copy, and the other line's copy is kept`, async ({ page }) => {
            await joinOrSkip(page);
            const result = await page.evaluate(
                async (probe: { documentName: string; type: string }) => {
                    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
                    const g = globalThis as unknown as Globals;
                    const pack = await g.foundry.documents.collections.CompendiumCollection.createCompendium({
                        label: `E2E per-line ${probe.documentName}`,
                        type: probe.documentName,
                    });
                    const id = 'e2ePerLineItem01';
                    const send = async (action: string, operation: object): Promise<{ result: Array<{ system: object }> }> =>
                        g.foundry.helpers.SocketInterface.dispatch('modifyDocument', {
                            type: probe.documentName,
                            action,
                            operation: { ...operation, pack: pack.collection },
                        });
                    const copy = (number: string): object => ({ provenance: 'raw', book: `Book ${number}`, page: number });
                    try {
                        // Sent past the client, which would flatten it: a pack's own documents are stored like this.
                        await send('create', {
                            keepId: true,
                            data: [{ _id: id, name: 'E2E per-line', type: probe.type, system: { source: { dh2: copy('5'), rt: copy('7') } } }],
                        });
                        const read = async (): Promise<object> => ({ ...(await pack.getDocument(id)).system.source });
                        const shown = (await pack.getDocument(id)).system.source.page;
                        await (await pack.getDocument(id)).update({ 'system.source.page': '99' });
                        const live = await read();
                        const stored = (await send('get', { query: { _id: id } })).result[0]?.system;
                        pack.clear();
                        return { shown, live, stored, reloaded: await read() };
                    } finally {
                        await pack.deleteCompendium();
                    }
                },
                { documentName, type },
            );
            // The seed world's line is dh2.
            expect(result.shown).toBe('5');
            // Compared together, so a fault shows what each copy holds.
            const edited = { provenance: 'raw', book: 'Book 5', page: '99' };
            expect(result).toMatchObject({
                live: edited,
                reloaded: edited,
                stored: { source: { dh2: edited, rt: { provenance: 'raw', book: 'Book 7', page: '7' } } },
            });
            recordCoverage('unlocked-compendium.flow', documentName === 'Item' ? 'line-copy-saved' : 'actor-line-copy-saved');
        });
    }
});
