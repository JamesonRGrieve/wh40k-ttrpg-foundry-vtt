import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { packHoldingId } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Token-only compendium tokens (#586) stay editable (#779, #780).
 *
 * Foundry's server resolves a token's base actor against world actors only, so for
 * a token backed by a compendium actor it has no base collection: an edit to an
 * item the token's delta does not own throws there. A token placed before its
 * compendium actor gained an item (a pack rebuild) shows that item through the
 * base, and could not edit it. The active GM now copies every such item into the
 * delta at ready. The spec places a Corpse-Crawler token whose delta lacks one of
 * the creature's items, reloads, and checks the item was adopted, can be edited and
 * deleted, and that the token's footprint change sticks across a reload.
 */

const CRAWLER_ID = 'CFPEyLfUMDBUVCd2';

interface ProbeItem {
    id: string;
    name: string;
}
interface ProbeSyntheticActor {
    items: { get: (id: string) => ProbeItem | undefined; contents: ProbeItem[] };
    updateEmbeddedDocuments: (type: string, data: object[]) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: string, ids: string[]) => Promise<object[]>;
    sheet: {
        id: string;
        render: (options: { force: boolean }) => Promise<object>;
        changeTab: (tab: string, group: string) => void;
        close: () => Promise<void>;
    } | null;
}
interface ProbeToken {
    id: string;
    width: number;
    height: number;
    delta: { _source: { items: Array<{ _id: string; name?: string; _tombstone?: boolean }> } } | null;
    actor: ProbeSyntheticActor | null;
    update: (data: object) => Promise<object | undefined>;
}
interface ProbeScene {
    id: string;
    tokens: { get: (id: string) => ProbeToken | undefined };
    view: () => Promise<void>;
    delete: () => Promise<object>;
}
interface ProbeCompendiumActor {
    id: string;
    getTokenDocument: (data: object, options: object) => Promise<{ toObject: () => object }>;
    toObject: () => { type: string; items: Array<{ _id: string }>; effects: object[] };
}
interface ProbeGlobal {
    fromUuid: (uuid: string) => Promise<ProbeCompendiumActor | null>;
    Scene: { create: (data: object) => Promise<ProbeScene> };
    TokenDocument: { implementation: { create: (data: object, options: object) => Promise<{ id: string } | undefined> } };
    game: { scenes: { get: (id: string) => ProbeScene | undefined } };
}

interface Placed {
    sceneId: string;
    tokenId: string;
    omittedId: string;
}

/** The token's delta source as the client holds it. */
interface DeltaState {
    owned: string[];
    tombstoned: string[];
    names: Record<string, string>;
    width: number;
    height: number;
}

async function deltaState(page: Page, placed: Placed): Promise<DeltaState | null> {
    return page.evaluate(({ sceneId, tokenId }: Placed): DeltaState | null => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const token = g.game.scenes.get(sceneId)?.tokens.get(tokenId);
        const items = token?.delta?._source.items;
        if (token === undefined || items === undefined) return null;
        return {
            owned: items.filter((entry) => entry._tombstone !== true).map((entry) => entry._id),
            tombstoned: items.filter((entry) => entry._tombstone === true).map((entry) => entry._id),
            names: Object.fromEntries(items.map((entry) => [entry._id, entry.name ?? ''])),
            width: token.width,
            height: token.height,
        };
    }, placed);
}

/** Reload the GM client and wait for the world to be ready again. */
async function reloadReady(page: Page): Promise<void> {
    await page.reload();
    // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side `game` global
    await page.waitForFunction(() => (globalThis as unknown as { game?: { ready?: boolean } }).game?.ready === true, undefined, { timeout: scaledMs(120_000) });
}

test('a token-only token adopts the compendium items its delta lacks, and stays editable (#779, #780)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');
    const uuid = `Compendium.wh40k-rpg.${packHoldingId({ line: 'dh2', category: 'actors' }, CRAWLER_ID)}.Actor.${CRAWLER_ID}`;

    // Place the Corpse-Crawler as a token-only token whose delta lacks its first item,
    // as a token placed before the compendium actor gained that item would.
    const placed = await page.evaluate(async (actorUuid: string): Promise<Placed> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const actor = await g.fromUuid(actorUuid);
        if (actor === null) throw new Error(`no compendium actor ${actorUuid}`);
        const source = actor.toObject();
        if (source.items.length === 0) throw new Error('the Corpse-Crawler carries no items');
        const [omitted, ...kept] = source.items;
        const scene = await g.Scene.create({ name: 'Token-only Delta Probe', width: 800, height: 800 });
        const data = await actor.getTokenDocument(
            {
                x: 300,
                y: 300,
                width: 0.75,
                height: 0.75,
                actorLink: false,
                flags: { 'wh40k-rpg': { compendiumActor: actorUuid } },
                delta: { type: source.type, items: kept, effects: source.effects },
            },
            { parent: scene },
        );
        const token = await g.TokenDocument.implementation.create(data.toObject(), { parent: scene });
        if (token === undefined) throw new Error('token placement failed');
        await scene.view();
        return { sceneId: scene.id, tokenId: token.id, omittedId: omitted._id };
    }, uuid);

    const before = await deltaState(page, placed);
    expect(before?.owned, 'the placed delta lacks the omitted item').not.toContain(placed.omittedId);

    // At ready the active GM copies the missing item into the delta, under its own id.
    await reloadReady(page);
    await expect
        .poll(async () => (await deltaState(page, placed))?.owned ?? [], { message: 'the delta adopts the item it lacked', timeout: scaledMs(60_000) })
        .toContain(placed.omittedId);
    expect((await deltaState(page, placed))?.owned, 'the delta keeps the items it held').toEqual(expect.arrayContaining(before?.owned ?? ['no delta']));

    // Editing the adopted item now succeeds and persists across a reload (#779).
    const edit = await page.evaluate(async ({ sceneId, tokenId, omittedId }: Placed): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const actor = g.game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor;
        if (actor === null || actor === undefined) return 'no synthetic actor';
        try {
            await actor.updateEmbeddedDocuments('Item', [{ _id: omittedId, name: 'Adopted Probe Item' }]);
            return 'ok';
        } catch (error) {
            return `rejected: ${String(error)}`;
        }
    }, placed);
    expect(edit, 'the adopted item can be edited').toBe('ok');

    // The footprint change sticks (#780).
    await page.evaluate(async ({ sceneId, tokenId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId)?.update({ width: 1, height: 1 });
    }, placed);

    await reloadReady(page);
    const after = await deltaState(page, placed);
    expect(after?.names[placed.omittedId], 'the edit reached the server').toBe('Adopted Probe Item');
    expect({ width: after?.width, height: after?.height }, 'the footprint change reached the server').toEqual({ width: 1, height: 1 });

    // The token's sheet lists the edited item.
    const appId = await page.evaluate(async ({ sceneId, tokenId }: Placed): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const sheet = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor?.sheet;
        if (sheet === null || sheet === undefined) return '';
        await sheet.render({ force: true });
        sheet.changeTab('skills', 'primary');
        return sheet.id;
    }, placed);
    expect(appId, 'the token has a sheet').not.toBe('');
    // The omitted item is the creature's talent, listed in the Skills tab's talent panel: the shot scrolls it into view.
    const adopted = page.locator(`#${appId} .tab[data-tab="skills"]`).getByText('Adopted Probe Item');
    await adopted.scrollIntoViewIfNeeded({ timeout: scaledMs(30_000) });
    await expect(adopted).toBeVisible({ timeout: scaledMs(30_000) });
    await snap(page, 'token-only-delta-adopted-item-sheet', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });

    // Deleting the item from the token removes it there, and the delete survives a reload.
    const removal = await page.evaluate(async ({ sceneId, tokenId, omittedId }: Placed): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const actor = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor;
        if (actor === null || actor === undefined) return 'no synthetic actor';
        await actor.sheet?.close();
        try {
            await actor.deleteEmbeddedDocuments('Item', [omittedId]);
            return 'ok';
        } catch (error) {
            return `rejected: ${String(error)}`;
        }
    }, placed);
    expect(removal, 'the item can be deleted').toBe('ok');
    await reloadReady(page);
    const deleted = await page.evaluate(({ sceneId, tokenId, omittedId }: Placed): boolean | null => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const actor = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor;
        return actor === null || actor === undefined ? null : actor.items.get(omittedId) === undefined;
    }, placed);
    expect(deleted, 'the deleted item stays gone after a reload').toBe(true);

    await page.evaluate(async ({ sceneId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.delete();
    }, placed);
});

interface EmptyPlaced {
    sceneId: string;
    tokenIds: string[];
    itemIds: string[];
}

/** The item ids each placed token's delta owns, as the server sent them to this client. */
async function ownedByToken(page: Page, { sceneId, tokenIds }: EmptyPlaced): Promise<string[][]> {
    return Promise.all(
        tokenIds.map(async (tokenId) => {
            const state = await deltaState(page, { sceneId, tokenId, omittedId: '' });
            return [...(state?.owned ?? [])].sort();
        }),
    );
}

test('token-only tokens stored with no delta, or an empty one, keep the items they adopt (#779)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');
    const uuid = `Compendium.wh40k-rpg.${packHoldingId({ line: 'dh2', category: 'actors' }, CRAWLER_ID)}.Actor.${CRAWLER_ID}`;

    // Several tokens of one creature on one scene, as a map export places them: half
    // store no delta at all, half an empty one.
    const placed = await page.evaluate(async (actorUuid: string): Promise<EmptyPlaced> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const actor = await g.fromUuid(actorUuid);
        if (actor === null) throw new Error(`no compendium actor ${actorUuid}`);
        const scene = await g.Scene.create({ name: 'Token-only Empty Delta Probe', width: 1200, height: 800 });
        const tokenIds: string[] = [];
        for (const [index, delta] of [null, null, {}, {}].entries()) {
            // eslint-disable-next-line no-await-in-loop -- sequential: one token at a time keeps their order
            const data = await actor.getTokenDocument(
                { x: 100 + index * 200, y: 300, actorLink: false, flags: { 'wh40k-rpg': { compendiumActor: actorUuid } } },
                { parent: scene },
            );
            // eslint-disable-next-line no-await-in-loop -- sequential: see above
            const token = await g.TokenDocument.implementation.create({ ...data.toObject(), delta }, { parent: scene });
            if (token === undefined) throw new Error('token placement failed');
            tokenIds.push(token.id);
        }
        await scene.view();
        return { sceneId: scene.id, tokenIds, itemIds: actor.toObject().items.map((item) => item._id) };
    }, uuid);
    const all = [...placed.itemIds].sort();
    const everyToken = placed.tokenIds.map(() => all);
    expect(await ownedByToken(page, placed), 'the placed deltas own nothing').toEqual(placed.tokenIds.map(() => []));

    // The first load adopts every item; the second proves the server stored them.
    await reloadReady(page);
    await expect.poll(async () => ownedByToken(page, placed), { message: 'every token adopts its items', timeout: scaledMs(60_000) }).toEqual(everyToken);
    await reloadReady(page);
    expect(await ownedByToken(page, placed), 'the server stored the adopted items').toEqual(everyToken);

    // Each token's copy can be edited, and the edit reaches the server.
    const edits = await page.evaluate(async ({ sceneId, tokenIds, itemIds }: EmptyPlaced): Promise<string[]> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const scene = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId);
        const results: string[] = [];
        for (const [index, tokenId] of tokenIds.entries()) {
            try {
                // eslint-disable-next-line no-await-in-loop -- sequential: one token's edit at a time
                await scene?.tokens.get(tokenId)?.actor?.updateEmbeddedDocuments('Item', [{ _id: itemIds[0], name: `Edited Probe ${index}` }]);
                results.push('ok');
            } catch (error) {
                results.push(`rejected: ${String(error)}`);
            }
        }
        return results;
    }, placed);
    expect(edits, 'every token can be edited').toEqual(placed.tokenIds.map(() => 'ok'));
    await reloadReady(page);
    const names = await Promise.all(
        placed.tokenIds.map(async (tokenId) => (await deltaState(page, { sceneId: placed.sceneId, tokenId, omittedId: '' }))?.names[placed.itemIds[0] ?? '']),
    );
    expect(names, 'every edit reached the server').toEqual(placed.tokenIds.map((_, index) => `Edited Probe ${index}`));

    await page.evaluate(async (sceneId: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.delete();
    }, placed.sceneId);
});
