import type { Page } from '@playwright/test';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { packHoldingId } from './lib/pack-lookup';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Tier B for world migration v6: stored art paths this release no longer serves are
 * repaired on the SERVER. The compendium join hides a retired path in the client's copy, so
 * every check here asks the server for the record instead of reading the live document.
 *
 * The probe world holds one retired path of each kind the live audit found: an actor's
 * items, a world item, an unlinked token's own item, and a saved equipment pick of the
 * origin builder. The world is put back to version 5 and reloaded.
 */

const PREFIX = 'e2e-retired-art';
const SHOTGUN_ID = 'h1I2j3K4l5M6n7O8';
const WITHDRAWN = 'systems/wh40k-rpg/icons/items/guns/gun_12_b.PNG';
const MOVED = 'systems/wh40k-rpg/images/items/dh2/autogun.webp';
const MOVED_NOW = 'systems/wh40k-rpg/packs/images/items/dh2/autogun.webp';

interface StoredItem {
    name: string;
    img: string | null;
}
interface StoredActor {
    items: StoredItem[];
    flags: { 'wh40k-rpg'?: { originPathBuilderState?: object } };
}
interface ProbeDocument {
    id: string;
    name: string;
    delete: () => Promise<object>;
}
interface ProbeSheet {
    id: string;
    render: (options: { force: boolean }) => Promise<object>;
    changeTab: (tab: string, group: string) => void;
}
interface ProbeActor extends ProbeDocument {
    sheet: ProbeSheet;
    setFlag: (scope: string, key: string, value: object) => Promise<object>;
}
interface ProbeClass<T, S> {
    create: (data: object) => Promise<T>;
    implementation: { database: { get: (cls: object, operation: { query: object }) => Promise<Array<{ _source: S } | undefined>> } };
}
interface ProbeGlobal {
    fromUuid: (uuid: string) => Promise<{ img: string } | null>;
    Actor: ProbeClass<ProbeActor, StoredActor>;
    Item: ProbeClass<ProbeDocument, StoredItem>;
    Scene: ProbeClass<ProbeDocument, { tokens: Array<{ delta: { items: StoredItem[] } } | undefined> }>;
    game: {
        actors: { get: (id: string) => ProbeActor | undefined; filter: (fn: (d: ProbeDocument) => boolean) => ProbeDocument[] };
        items: { filter: (fn: (d: ProbeDocument) => boolean) => ProbeDocument[] };
        scenes: { filter: (fn: (d: ProbeDocument) => boolean) => ProbeDocument[] };
        settings: { get: (scope: string, key: string) => number; set: (scope: string, key: string, value: number) => Promise<number> };
    };
}

interface Placed {
    actorId: string;
    itemId: string;
    sceneId: string;
    sourceArt: string;
}

/** Every probe path as the server stores it now. */
interface Stored {
    withdrawn: string | null | undefined;
    moved: string | null | undefined;
    worldItem: string | null | undefined;
    tokenItem: string | null | undefined;
    pick: string;
    version: number;
}

async function cleanup(page: Page): Promise<void> {
    await page.evaluate(async (prefix) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const mine = (d: ProbeDocument): boolean => d.name.startsWith(prefix);
        for (const doc of [...g.game.scenes.filter(mine), ...g.game.actors.filter(mine), ...g.game.items.filter(mine)]) await doc.delete();
    }, PREFIX);
}

async function place(page: Page, uuid: string): Promise<Placed> {
    return page.evaluate(
        async (a): Promise<Placed> => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as ProbeGlobal;
            const source = await g.fromUuid(a.uuid);
            if (source === null) throw new Error(`no compendium item ${a.uuid}`);
            const gun = (name: string, img: string): object => ({ name, type: 'weapon', img, _stats: { compendiumSource: a.uuid } });
            const actor = await g.Actor.create({
                name: `${a.prefix} actor`,
                type: 'dh2-character',
                items: [gun('Withdrawn Art Gun', a.withdrawn), gun('Moved Art Gun', a.moved)],
            });
            await actor.setFlag('wh40k-rpg', 'originPathBuilderState', { equipmentSelections: { [a.uuid]: { uuid: a.uuid, img: a.withdrawn } } });
            const item = await g.Item.create({ ...gun(`${a.prefix} item`, a.withdrawn) });
            const scene = await g.Scene.create({
                name: `${a.prefix} scene`,
                width: 800,
                height: 800,
                tokens: [
                    {
                        name: 'Probe',
                        x: 100,
                        y: 100,
                        actorId: actor.id,
                        actorLink: false,
                        delta: { items: [{ _id: 'retiredArtProbe1', ...gun('Token Gun', a.withdrawn) }] },
                    },
                ],
            });
            return { actorId: actor.id, itemId: item.id, sceneId: scene.id, sourceArt: source.img };
        },
        { uuid, prefix: PREFIX, withdrawn: WITHDRAWN, moved: MOVED },
    );
}

async function stored(page: Page, placed: Placed): Promise<Stored> {
    return page.evaluate(async (a): Promise<Stored> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const [actor] = await g.Actor.implementation.database.get(g.Actor.implementation, { query: { _id: a.actorId } });
        const [item] = await g.Item.implementation.database.get(g.Item.implementation, { query: { _id: a.itemId } });
        const [scene] = await g.Scene.implementation.database.get(g.Scene.implementation, { query: { _id: a.sceneId } });
        const named = (name: string): string | null | undefined => actor?._source.items.find((i) => i.name === name)?.img;
        return {
            withdrawn: named('Withdrawn Art Gun'),
            moved: named('Moved Art Gun'),
            worldItem: item?._source.img,
            tokenItem: scene?._source.tokens[0]?.delta.items.find((i) => i.name === 'Token Gun')?.img,
            pick: JSON.stringify(actor?._source.flags['wh40k-rpg']?.originPathBuilderState ?? null),
            version: g.game.settings.get('wh40k-rpg', 'world-version'),
        };
    }, placed);
}

test('stored art paths an earlier release served are repaired on the server (world migration v6)', async ({ page }) => {
    await joinOrSkip(page);
    await cleanup(page);
    const uuid = `Compendium.wh40k-rpg.${packHoldingId({ line: 'dh2', category: 'weapons' }, SHOTGUN_ID)}.Item.${SHOTGUN_ID}`;
    const placed = await place(page, uuid);

    const before = await stored(page, placed);
    expect(before, 'the server stores the retired paths').toMatchObject({ withdrawn: WITHDRAWN, moved: MOVED, worldItem: WITHDRAWN, tokenItem: WITHDRAWN });
    expect(before.pick).toContain(WITHDRAWN);

    await page.evaluate(async () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.settings.set('wh40k-rpg', 'world-version', 5);
    });
    await page.reload();
    await joinOrSkip(page);

    const after = await stored(page, placed);
    expect(after, 'the server stores art this release serves').toMatchObject({
        withdrawn: placed.sourceArt,
        moved: MOVED_NOW,
        worldItem: placed.sourceArt,
        tokenItem: placed.sourceArt,
        version: 6,
    });
    expect(after.pick, 'the saved equipment pick is repaired in place').toContain(placed.sourceArt);
    expect(after.pick).not.toContain(WITHDRAWN);
    expect((await page.request.get(new URL(MOVED_NOW, page.url()).href)).ok(), 'the moved art is served').toBe(true);

    const sheetId = await page.evaluate(async (id): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const sheet = (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.sheet;
        if (sheet === undefined) throw new Error('the probe actor has no sheet');
        await sheet.render({ force: true });
        // The inventory lists every carried item with its art; the combat tab shows only weapons in hand.
        sheet.changeTab('equipment', 'primary');
        return sheet.id;
    }, placed.actorId);
    await clearScreenOverlays(page, sheetId);
    // The sheet draws each gun with its compendium item's art (the in-memory join), which this release serves; no withdrawn path is left.
    await expect(page.locator(`#${sheetId} img[src$="${placed.sourceArt}"]`).first()).toBeVisible();
    await expect(page.locator(`#${sheetId} img[src$="${WITHDRAWN}"]`)).toHaveCount(0);
    await snap(page, 'retired-art-repaired-sheet', { selector: `#${sheetId}`, closeWindows: true, keepWindow: sheetId });

    await cleanup(page);
    recordCoverage('migration.flow', 'retired-art-repaired');
});
