import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Gear lights its bearer's token (#784).
 *
 * A lamp authors one light profile per device it covers in `modifiers.light`
 * (radii in metres). The light button on the inventory row steps it off → each
 * profile → off, and every step re-lights the bearer's tokens; a token placed
 * while the lamp is lit starts lit. The spec gives a character a two-profile
 * lamp, places its linked token on a 5 ft-grid scene, presses the row button
 * three times and checks the token's light (in feet) after each press, then that
 * unequipping and dropping the lamp darken the token.
 */

const GLOBE = { name: 'Glow-globe', dim: 12, bright: 6, angle: 360, color: '', animation: '' };
const BEAM = { name: 'Stablight', dim: 24, bright: 12, angle: 60, color: '#fff2d0', animation: '' };
/** Feet per metre, as `metresToSceneUnits` converts. */
const FT = 3.28084;

/** A light's radii rounded to a tenth, for comparison across the metre → feet conversion. */
function rounded(light: ProbeLight | null): ProbeLight | null {
    return light === null ? null : { dim: Math.round(light.dim * 10) / 10, bright: Math.round(light.bright * 10) / 10, angle: light.angle };
}

function expected(dim: number, bright: number, angle: number): ProbeLight {
    return rounded({ dim: dim * FT, bright: bright * FT, angle }) ?? { dim: 0, bright: 0, angle };
}

interface ProbeLight {
    dim: number;
    bright: number;
    angle: number;
}
interface ProbeToken {
    id: string;
    light: ProbeLight;
}
interface ProbeScene {
    id: string;
    tokens: { get: (id: string) => ProbeToken | undefined };
    view: () => Promise<void>;
    delete: () => Promise<object>;
}
interface ProbeActor {
    id: string;
    items: { contents: Array<{ id: string; type: string }> };
    createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>>;
    updateEmbeddedDocuments: (type: string, data: object[]) => Promise<object[]>;
    deleteEmbeddedDocuments: (type: string, ids: string[]) => Promise<object[]>;
    getTokenDocument: (data: object, options: object) => Promise<{ toObject: () => object }>;
    sheet: {
        id: string;
        render: (options: { force: boolean }) => Promise<object>;
        changeTab: (tab: string, group: string) => void;
        close: () => Promise<void>;
    } | null;
    delete: () => Promise<object>;
}
interface ProbeGlobal {
    Actor: { create: (data: object) => Promise<ProbeActor | undefined> };
    Scene: { create: (data: object) => Promise<ProbeScene> };
    TokenDocument: { implementation: { create: (data: object, options: object) => Promise<{ id: string } | undefined> } };
    game: { scenes: { get: (id: string) => ProbeScene | undefined }; actors: { get: (id: string) => ProbeActor | undefined } };
}

interface Placed {
    actorId: string;
    lampId: string;
    sceneId: string;
    tokenId: string;
}

async function tokenLight(page: Page, placed: Placed, tokenId = placed.tokenId): Promise<ProbeLight | null> {
    return page.evaluate(
        ({ sceneId, id }: { sceneId: string; id: string }): ProbeLight | null => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const token = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(id);
            return token === undefined ? null : { dim: token.light.dim, bright: token.light.bright, angle: token.light.angle };
        },
        { sceneId: placed.sceneId, id: tokenId },
    );
}

test('the light button lights the bearer’s token, profile by profile (#784)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const placed = await page.evaluate(
        async ({ globe, beam }: { globe: object; beam: object }): Promise<Placed> => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as ProbeGlobal;
            const actor = await g.Actor.create({ name: 'Lamp Bearer Probe', type: 'dh2-character', prototypeToken: { actorLink: true } });
            if (actor === undefined) throw new Error('actor create failed');
            const created = await actor.createEmbeddedDocuments('Item', [
                { name: 'Glow-Globe/Stablight Probe', type: 'gear', system: { modifiers: { light: [globe, beam] }, state: { activated: false } } },
            ]);
            const lamp = created.at(0);
            if (lamp === undefined) throw new Error('lamp create failed');
            const scene = await g.Scene.create({ name: 'Item Light Probe', width: 1000, height: 1000, grid: { size: 50, distance: 5, units: 'ft' } });
            const data = await actor.getTokenDocument({ x: 450, y: 450, actorLink: true }, { parent: scene });
            const token = await g.TokenDocument.implementation.create(data.toObject(), { parent: scene });
            if (token === undefined) throw new Error('token placement failed');
            await scene.view();
            return { actorId: actor.id, lampId: lamp.id, sceneId: scene.id, tokenId: token.id };
        },
        { globe: GLOBE, beam: BEAM },
    );

    expect(await tokenLight(page, placed), 'an unlit bearer’s token is dark').toMatchObject({ dim: 0, bright: 0 });

    const appId = await page.evaluate(async ({ actorId }: Placed): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const sheet = (globalThis as unknown as ProbeGlobal).game.actors.get(actorId)?.sheet;
        if (sheet === null || sheet === undefined) return '';
        await sheet.render({ force: true });
        sheet.changeTab('equipment', 'primary');
        return sheet.id;
    }, placed);
    expect(appId, 'the bearer has a sheet').not.toBe('');
    const button = page.locator(`#${appId} [data-action="cycleLight"][data-item-id="${placed.lampId}"]`);
    await expect(button, 'the lamp’s row carries the light button').toBeVisible({ timeout: scaledMs(30_000) });

    // Press 1: the first profile, the glow-globe, a 12 m circle.
    await button.click();
    await expect
        .poll(async () => rounded(await tokenLight(page, placed)), { message: 'the glow-globe lights the token', timeout: scaledMs(30_000) })
        .toEqual(expected(12, 6, 360));
    await expect(button).toHaveAttribute('data-light-on', 'true');
    await snap(page, 'item-light-row-lit', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });

    // Press 2: the second profile, the stablight, a 24 m cone.
    await button.click();
    await expect
        .poll(async () => rounded(await tokenLight(page, placed)), { message: 'the stablight replaces the glow-globe', timeout: scaledMs(30_000) })
        .toEqual(expected(24, 12, 60));

    // A token placed while the lamp is lit starts lit.
    const second = await page.evaluate(async ({ actorId, sceneId }: Placed): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const actor = g.game.actors.get(actorId);
        const scene = g.game.scenes.get(sceneId);
        if (actor === undefined || scene === undefined) return '';
        const data = await actor.getTokenDocument({ x: 150, y: 150, actorLink: true }, { parent: scene });
        const token = await g.TokenDocument.implementation.create(data.toObject(), { parent: scene });
        return token?.id ?? '';
    }, placed);
    expect(rounded(await tokenLight(page, placed, second)), 'a newly placed token starts lit').toEqual(expected(24, 12, 60));

    // Close the sheet so the canvas shot shows the lit tokens.
    await page.evaluate(async ({ actorId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(actorId)?.sheet?.close();
    }, placed);
    await snap(page, 'item-light-tokens-lit-canvas', { selector: '#board', closeWindows: true });

    // Press 3: off again; both tokens go dark.
    await page.evaluate(async ({ actorId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const sheet = (globalThis as unknown as ProbeGlobal).game.actors.get(actorId)?.sheet;
        await sheet?.render({ force: true });
        sheet?.changeTab('equipment', 'primary');
    }, placed);
    await button.click();
    await expect
        .poll(async () => tokenLight(page, placed), { message: 'putting the lamp out darkens the token', timeout: scaledMs(30_000) })
        .toMatchObject({ dim: 0, bright: 0 });
    await expect
        .poll(async () => tokenLight(page, placed, second), { message: 'and every other token of the bearer', timeout: scaledMs(30_000) })
        .toMatchObject({ dim: 0, bright: 0 });

    // Lit again, then unequipped: unequipping puts the lamp out.
    await button.click();
    await expect.poll(async () => rounded(await tokenLight(page, placed)), { message: 'relit', timeout: scaledMs(30_000) }).toEqual(expected(12, 6, 360));
    await page.evaluate(async ({ actorId, lampId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const actor = (globalThis as unknown as ProbeGlobal).game.actors.get(actorId);
        await actor?.updateEmbeddedDocuments('Item', [{ '_id': lampId, 'system.state.equipped': false }]);
    }, placed);
    await expect
        .poll(async () => tokenLight(page, placed), { message: 'unequipping puts the lamp out', timeout: scaledMs(30_000) })
        .toMatchObject({ dim: 0, bright: 0 });

    // Lit again, then dropped (deleted from the bearer): the token goes dark.
    await button.click();
    await expect
        .poll(async () => rounded(await tokenLight(page, placed)), { message: 'relit after unequip', timeout: scaledMs(30_000) })
        .toEqual(expected(12, 6, 360));
    await page.evaluate(async ({ actorId, lampId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(actorId)?.deleteEmbeddedDocuments('Item', [lampId]);
    }, placed);
    await expect
        .poll(async () => tokenLight(page, placed), { message: 'dropping the lit lamp darkens the token', timeout: scaledMs(30_000) })
        .toMatchObject({ dim: 0, bright: 0 });

    await page.evaluate(async ({ actorId, sceneId }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        await g.game.actors.get(actorId)?.sheet?.close();
        await g.game.scenes.get(sceneId)?.delete();
        await g.game.actors.get(actorId)?.delete();
    }, placed);
});
