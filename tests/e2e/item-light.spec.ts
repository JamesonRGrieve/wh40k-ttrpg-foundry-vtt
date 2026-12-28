import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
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
    canvas: { ready: boolean };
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
            await globalThis.wh40kE2E.waitFor(() => g.canvas.ready, 'the drawn canvas', globalThis.wh40kE2E.scaledMs(15_000));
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

/** Each pack lamp's light, in metres, by the profile its bearer lights. */
const PACK_LAMPS = [
    { uuid: compendiumUuid({ line: 'dh1', category: 'gear' }, 'a77871c508a03b12'), type: 'dh1-npc', profile: 0, light: { dim: 6, bright: 3, angle: 360 } },
    {
        uuid: compendiumUuid({ line: 'dh2', category: 'misc', homebrew: true }, 'RqDX25fekprtRytr'),
        type: 'dh2-npc',
        profile: 0,
        light: { dim: 24, bright: 12, angle: 60 },
    },
    {
        uuid: compendiumUuid({ line: 'dh2', category: 'misc', homebrew: true }, 'WeldTorchHbDh201'),
        type: 'dh2-npc',
        profile: 0,
        light: { dim: 3, bright: 1.5, angle: 360 },
    },
    { uuid: compendiumUuid({ line: 'dw', category: 'gear' }, 'g1h2i3j4k5l6m7n8'), type: 'dw-npc', profile: 0, light: { dim: 6, bright: 3, angle: 360 } },
];

/** The homebrew lamps, whose entries print no light: the values the operator chose. */
const HOMEBREW_LAMPS = [
    { uuid: 'Compendium.wh40k-rpg.hb-generic-items-gear.Item.Y7Su3hFdF3ZOISs9', type: 'dh2-npc', profile: 0, light: { dim: 6, bright: 3, angle: 360 } },
    { uuid: 'Compendium.wh40k-rpg.hb-generic-items-gear-gw-mild.Item.LMyXIe6I7QGhSppp', type: 'dh2-npc', profile: 0, light: { dim: 6, bright: 3, angle: 360 } },
    { uuid: 'Compendium.wh40k-rpg.hb-generic-items-gear-gw-mild.Item.gK5zMQpVv9AI4LdT', type: 'dh2-npc', profile: 0, light: { dim: 12, bright: 6, angle: 60 } },
    {
        uuid: 'Compendium.wh40k-rpg.hb-generic-items-consumables.Item.7x22GAfMzAB4kcfa',
        type: 'dh2-npc',
        profile: 0,
        light: { dim: 3, bright: 1.5, angle: 360 },
    },
];

/** Place a bearer for each lamp, lit, and check its token's light against the entry's. */
async function checkPackLamps(page: Page, packLamps: typeof PACK_LAMPS, label: string): Promise<void> {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');
    const result = await page.evaluate(async (lamps): Promise<{ sceneId: string; actorIds: string[]; lights: ProbeLight[] }> => {
        interface LampData {
            system: { state?: object };
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as {
            Actor: { create: (data: object) => Promise<ProbeActor> };
            Scene: {
                create: (data: object) => Promise<ProbeScene & { createEmbeddedDocuments: (type: string, data: object[]) => Promise<ProbeToken[]> }>;
            };
            fromUuid: (uuid: string) => Promise<{ toObject: () => LampData } | null>;
            canvas: { ready: boolean; pan: (view: { x: number; y: number; scale: number }) => void };
        };
        const scene = await g.Scene.create({
            name: 'Pack Lamp Probe',
            width: 2400,
            height: 1200,
            grid: { size: 50, distance: 1, units: 'm' },
            environment: { darknessLevel: 1 },
        });
        await scene.view();
        await globalThis.wh40kE2E.waitFor(() => g.canvas.ready, 'the drawn canvas', globalThis.wh40kE2E.scaledMs(15_000));
        const actorIds: string[] = [];
        const lights: ProbeLight[] = [];
        for (const [index, lamp] of lamps.entries()) {
            const source = await g.fromUuid(lamp.uuid);
            if (source === null) throw new Error(`${lamp.uuid} is missing from the compendium`);
            const data = source.toObject();
            data.system.state = { ...data.system.state, equipped: true, activated: true, lightProfile: lamp.profile };
            const actor = await g.Actor.create({ name: `Lamp Bearer ${index}`, type: lamp.type, items: [data] });
            actorIds.push(actor.id);
            const placed = await actor.getTokenDocument({ x: 300 + index * 550, y: 600 }, { parent: scene });
            const token = (await scene.createEmbeddedDocuments('Token', [placed.toObject()])).at(0);
            if (token === undefined) throw new Error('token placement failed');
            lights.push({ dim: token.light.dim, bright: token.light.bright, angle: token.light.angle });
        }
        // Show all four bearers and their light in the capture.
        g.canvas.pan({ x: 1125, y: 1000, scale: 0.5 });
        return { sceneId: scene.id, actorIds, lights };
    }, packLamps);
    try {
        expect(result.lights).toEqual(packLamps.map((lamp) => lamp.light));
        await snap(page, label, { selector: '#board', closeWindows: true });
    } finally {
        await page.evaluate(async ({ sceneId, actorIds }) => {
            interface Deletable {
                delete: () => Promise<object>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as {
                game: { scenes: { get: (id: string) => Deletable | undefined }; actors: { get: (id: string) => Deletable | undefined } };
            };
            await g.game.scenes.get(sceneId)?.delete();
            for (const id of actorIds) await g.game.actors.get(id)?.delete();
        }, result);
    }
}

test('the lamps in the packs light their bearers as far as their entries say (#784)', async ({ page }) => {
    await checkPackLamps(page, PACK_LAMPS, 'item-light-pack-lamps');
});

test('the homebrew lanterns, hand torch and snap-lights light their bearers', async ({ page }) => {
    await checkPackLamps(page, HOMEBREW_LAMPS, 'item-light-homebrew-lamps');
});
