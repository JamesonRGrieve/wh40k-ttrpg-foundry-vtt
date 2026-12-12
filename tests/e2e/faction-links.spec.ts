/**
 * Faction journal links and factions on the Relations tab (Tier B, #796).
 *
 * An NPC's Faction, Subfaction and Allegiance each hold a journal UUID or free
 * text. Here the GM:
 *   - drops a faction journal onto a Commissar's Faction field: the field holds
 *     the journal's UUID and shows its name as a link, which opens the journal;
 *   - finds the faction on the Event Tracker's Relations tab with its members:
 *     the Commissar (linked) and a trooper whose Allegiance names the journal by
 *     text; a second, free-text faction gets its own card;
 *   - sets the party's standing with the faction, which the tracker stores.
 */
import type { Page } from '@playwright/test';
import { closeWindow, createActor, deleteDocuments, openActorSheet } from './combat-resolution-flow';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';

const DASHBOARD = '#wh40k-event-tracker';
const JOURNAL_NAME = 'E2E-796 Officio Prefectus';
const FREE_FACTION = 'E2E-796 Hive Gangers';

/** Create the faction journal; returns its UUID and id. */
async function createJournal(page: Page): Promise<{ uuid: string; id: string }> {
    return page.evaluate(async (name) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime JournalEntry global has no browser-side types
        const g = globalThis as unknown as { JournalEntry: { create: (data: object) => Promise<{ uuid: string; id: string } | null> } };
        const journal = await g.JournalEntry.create({
            name,
            pages: [{ name, type: 'text', text: { content: '<p>Political officers of the Astra Militarum.</p>' } }],
        });
        if (journal === null) throw new Error('journal create failed');
        return { uuid: journal.uuid, id: journal.id };
    }, JOURNAL_NAME);
}

/** Drop the journal onto a faction field of an open sheet, as the GM dragging it from the sidebar. */
async function dropJournalOnField(page: Page, sheetId: string, field: string, journalUuid: string): Promise<void> {
    await page.evaluate(
        (args: { sheetId: string; field: string; uuid: string }) => {
            const target = document.querySelector(`#${args.sheetId} [data-faction-field="${args.field}"]`);
            if (target === null) throw new Error(`no ${args.field} field on the sheet`);
            const transfer = new DataTransfer();
            transfer.setData('text/plain', JSON.stringify({ type: 'JournalEntry', uuid: args.uuid }));
            target.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
        },
        { sheetId, field, uuid: journalUuid },
    );
}

/** A system field of an actor, as stored. */
async function storedField(page: Page, actorId: string, field: string): Promise<string> {
    return page.evaluate(
        (args: { actorId: string; field: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
            const g = globalThis as unknown as { game: { actors: { get: (id: string) => { system: Record<string, string> } | undefined } } };
            return g.game.actors.get(args.actorId)?.system[args.field] ?? '';
        },
        { actorId, field },
    );
}

/** Open the Event Tracker on its Relations tab (an empty graph stands in when the world has none). */
async function openRelations(page: Page): Promise<void> {
    await page.evaluate(() => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as {
            game: { wh40k: { EventTracker: { _graph: object | null; open: () => void } } };
            __factionProbeGraph?: object | null;
        };
        const tracker = g.game.wh40k.EventTracker;
        g.__factionProbeGraph = tracker._graph;
        // A copy (empty when no graph is loaded), so the dashboard opens; the stash restores the original.
        tracker._graph = { ...tracker._graph };
        tracker.open();
    });
    await page.locator(DASHBOARD).waitFor();
    await page.locator(`${DASHBOARD} [data-action="selectTab"][data-tab="relations"]`).click();
    await page.locator(`${DASHBOARD} [data-wh40k-hook="evt-factions"]`).waitFor();
}

/** Close the tracker, restore its graph, and clear the standing this spec set. */
async function resetTracker(page: Page, factionKey: string): Promise<void> {
    await page.evaluate(async (key) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals have no browser-side types
        const g = globalThis as unknown as {
            game: { wh40k: { EventTracker: { _graph: object | null; setFactionStanding: (faction: string, attitude: string) => Promise<void> } } };
            foundry: { applications: { instances: Map<string, { close: () => Promise<object> }> } };
            __factionProbeGraph?: object | null;
        };
        await g.foundry.applications.instances.get('wh40k-event-tracker')?.close();
        await g.game.wh40k.EventTracker.setFactionStanding(key, '');
        if (g.__factionProbeGraph !== undefined) g.game.wh40k.EventTracker._graph = g.__factionProbeGraph;
        g.__factionProbeGraph = undefined;
    }, factionKey);
}

async function deleteJournal(page: Page, id: string): Promise<void> {
    await page.evaluate(async (journalId) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
        const g = globalThis as unknown as { game: { journal: { get: (id: string) => { delete: () => Promise<object> } | undefined } } };
        await g.game.journal.get(journalId)?.delete();
    }, id);
}

test.describe.serial('Faction journal links (Tier B, #796)', () => {
    test('a journal dropped on a Faction links it, opens it, and the Relations tab lists the faction with its members', async ({ page }) => {
        await joinOrSkip(page);
        const journal = await createJournal(page);
        const commissar = await createActor(page, {
            data: { name: 'E2E-796 Commissar Vane', type: 'dh2-npc', system: { gameSystem: 'dh2', faction: '', allegiance: FREE_FACTION } },
        });
        const trooper = await createActor(page, {
            data: { name: 'E2E-796 Trooper Halk', type: 'dh2-npc', system: { gameSystem: 'dh2', allegiance: JOURNAL_NAME } },
        });
        let sheetId = '';
        try {
            sheetId = await openActorSheet(page, commissar.id, 'npc');
            const sheet = page.locator(`#${sheetId}`);
            // Free text until a journal is dropped: the Faction is a text input.
            await expect(sheet.locator('[data-faction-field="faction"] input[name="system.faction"]')).toBeVisible();

            await dropJournalOnField(page, sheetId, 'faction', journal.uuid);
            await expect.poll(async () => storedField(page, commissar.id, 'faction')).toBe(journal.uuid);
            const link = sheet.locator('[data-faction-field="faction"] [data-action="openFactionJournal"]');
            await expect(link).toHaveText(JOURNAL_NAME);
            await expect(sheet.locator('[data-faction-field="faction"] [data-action="clearFactionLink"]')).toBeVisible();
            // The Allegiance stays free text on the NPC tab.
            await expect(sheet.locator('[data-faction-field="allegiance"] input[name="system.allegiance"]')).toHaveValue(FREE_FACTION);
            // The header's Faction row sits below the sidebar's fold: bring it into view for the shots.
            await sheet.locator('[data-sidebar-field="system.faction"]').scrollIntoViewIfNeeded();
            await clearScreenOverlays(page, sheetId);
            expect(await snap(page, 'faction-link-sheet', { selector: `#${sheetId}` })).not.toBeNull();
            expect(await snap(page, 'faction-link-field-closeup', { selector: `#${sheetId} [data-sidebar-field="system.faction"]` })).not.toBeNull();

            await link.click();
            const journalSheet = page.locator(`[id$="JournalEntry-${journal.id}"]`);
            await expect(journalSheet).toBeVisible();
            await clearScreenOverlays(page, journal.id);
            expect(await snap(page, 'faction-link-journal-opened', { selector: `[id$="JournalEntry-${journal.id}"]` })).not.toBeNull();
            await closeWindow(page, sheetId);

            await openRelations(page);
            const dashboard = page.locator(DASHBOARD);
            const card = dashboard.locator(`[data-wh40k-hook="evt-faction-card"][data-faction-key="${journal.uuid}"]`);
            await expect(card.locator(`a.content-link[data-uuid="${journal.uuid}"]`)).toHaveText(JOURNAL_NAME);
            // The linked Commissar and the trooper naming the journal by text share the card.
            await expect(card.locator('[data-faction-member]')).toHaveText([/Commissar Vane[\s\S]*Faction/, /Trooper Halk[\s\S]*Allegiance/]);
            const gangers = dashboard.locator('[data-wh40k-hook="evt-faction-card"][data-faction-key="name:e2e-796 hive gangers"]');
            await expect(gangers.locator('[data-faction-member]')).toHaveText([/Commissar Vane/]);
            await card.scrollIntoViewIfNeeded();
            await clearScreenOverlays(page, 'wh40k-event-tracker');
            expect(await snap(page, 'faction-relations-cards', { selector: DASHBOARD })).not.toBeNull();

            await card.locator('[data-wh40k-hook="evt-faction-standing-select"]').selectOption('hostile');
            await expect
                .poll(async () =>
                    page.evaluate((key) => {
                        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global has no browser-side types
                        const g = globalThis as unknown as { game: { wh40k: { EventTracker: { getFactionStandings: () => Record<string, string> } } } };
                        return g.game.wh40k.EventTracker.getFactionStandings()[key] ?? '';
                    }, journal.uuid),
                )
                .toBe('hostile');
            await expect(card.locator('[data-wh40k-hook="evt-faction-standing"]')).toHaveText('Hostile');
            expect(await snap(page, 'faction-standing-set', { selector: `${DASHBOARD} [data-faction-key="${journal.uuid}"]` })).not.toBeNull();
        } finally {
            await resetTracker(page, journal.uuid);
            if (sheetId !== '') await closeWindow(page, sheetId);
            await deleteDocuments(page, { actors: [commissar.id, trooper.id] });
            await deleteJournal(page, journal.id);
        }
    });
});
