import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * The character header's origin options come from the shared `ready` index (#749).
 * Opening the first character sheet of the session used to refetch the index of
 * every Item pack of the line, asking for `system.step`. Now the `ready` read
 * already carries that field for the origin packs, so the sheet asks the server
 * for no origin-path index.
 */

interface Reading {
    actorId: string;
    sheetId: string;
    stepRequests: number;
}

test('opening a character sheet asks for no origin-path index (#749)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const reading = await page.evaluate(async (): Promise<Reading> => {
        interface Database {
            get: (cls: object, request: { index?: boolean; indexFields?: string[] }, user: object) => Promise<object[]>;
        }
        interface Sheet {
            id: string;
            rendered: boolean;
            render: (force: boolean) => Promise<object>;
            element: HTMLElement | null;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
        const g = globalThis as unknown as {
            CONFIG: { Item: { documentClass: { database: Database } } };
            Actor: { create: (data: object) => Promise<{ id: string; sheet: Sheet | null } | null> };
        };
        const { pollUntil, scaledMs } = globalThis.wh40kE2E;
        const database = g.CONFIG.Item.documentClass.database;
        const original = database.get.bind(database);
        let stepRequests = 0;
        database.get = async (cls, request, user) => {
            if (request.index === true && (request.indexFields ?? []).includes('system.step')) stepRequests += 1;
            return original(cls, request, user);
        };
        try {
            const actor = await g.Actor.create({ name: 'Origin Options Probe', type: 'dh2-character', system: { gameSystem: 'dh2' } });
            const sheet = actor?.sheet;
            if (actor === null || sheet == null) throw new Error('no actor sheet');
            await sheet.render(true);
            await pollUntil(() => sheet.rendered && sheet.element !== null, scaledMs(30_000));
            return { actorId: actor.id, sheetId: sheet.id, stepRequests };
        } finally {
            database.get = original;
        }
    });

    try {
        expect(reading.stepRequests, 'the sheet made no origin-path index request').toBe(0);
        await snap(page, 'origin-options-index-sheet-header', { selector: `#${reading.sheetId}`, closeWindows: true, keepWindow: reading.sheetId });
    } finally {
        await page.evaluate(async (id: string) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime globals are injected by the licensed app; no shipped types
            await (globalThis as unknown as { game: { actors: { get: (i: string) => { delete: () => Promise<object> } | undefined } } }).game.actors
                .get(id)
                ?.delete();
        }, reading.actorId);
    }
});
