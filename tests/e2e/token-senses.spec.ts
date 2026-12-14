import type { Page } from '@playwright/test';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * Token senses read their ranges in metres (#582, #784).
 *
 * An item declares what it lets its bearer perceive in `modifiers.senses`, with
 * each range in metres as the books print them. The spec gives a character two
 * bearers: a cybernetic with 40 m darkvision (the optical mechadendrite's
 * infrared sensors) and a piece of gear with a shorter 10 m darkvision and a
 * 15 m sense. It places the character's token on a 5 ft-grid scene and on a
 * metre-grid scene and checks the token takes the widest darkvision and the
 * sense, each converted to that scene's units.
 */

const OPTICAL = [{ kind: 'vision', mode: 'darkvision', range: 40, rangeSource: '' }];
const GOGGLES = [
    { kind: 'vision', mode: 'darkvision', range: 10, rangeSource: '' },
    { kind: 'detection', mode: 'senseAll', range: 15, rangeSource: '' },
];
/** Feet per metre, as `metresToSceneUnits` converts. */
const FT = 3.28084;

interface ProbeSenses {
    visionMode: string;
    range: number | null;
    senseAll: number | null;
}
interface ProbeToken {
    id: string;
    sight: { visionMode: string; range: number | null };
    detectionModes: Record<string, { range: number | null } | undefined>;
    sheet: { id: string; render: (options: { force: boolean }) => Promise<object>; changeTab: (tab: string, group: string) => void } | null;
}
interface ProbeScene {
    id: string;
    tokens: { get: (id: string) => ProbeToken | undefined };
    view: () => Promise<void>;
    delete: () => Promise<object>;
}
interface ProbeActor {
    id: string;
    createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>>;
    getTokenDocument: (data: object, options: object) => Promise<{ toObject: () => object }>;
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
    feet: { sceneId: string; tokenId: string };
    metres: { sceneId: string; tokenId: string };
}

async function tokenSenses(page: Page, at: { sceneId: string; tokenId: string }): Promise<ProbeSenses | null> {
    return page.evaluate(({ sceneId, tokenId }: { sceneId: string; tokenId: string }): ProbeSenses | null => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const token = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId);
        if (token === undefined) return null;
        const senseAll = token.detectionModes['senseAll'];
        return { visionMode: token.sight.visionMode, range: token.sight.range, senseAll: senseAll?.range ?? null };
    }, at);
}

function rounded(senses: ProbeSenses | null): ProbeSenses | null {
    if (senses === null) return null;
    const tenth = (value: number | null): number | null => (value === null ? null : Math.round(value * 10) / 10);
    return { visionMode: senses.visionMode, range: tenth(senses.range), senseAll: tenth(senses.senseAll) };
}

test('a token’s senses take their metre ranges in the scene’s units (#784)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const placed = await page.evaluate(
        async ({ optical, goggles }: { optical: object[]; goggles: object[] }): Promise<Placed> => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as ProbeGlobal;
            const actor = await g.Actor.create({ name: 'Sense Bearer Probe', type: 'dh2-character', prototypeToken: { actorLink: true } });
            if (actor === undefined) throw new Error('actor create failed');
            await actor.createEmbeddedDocuments('Item', [
                { name: 'Optical Sensor Probe', type: 'cybernetic', system: { modifiers: { senses: optical } } },
                { name: 'Sensor Goggles Probe', type: 'gear', system: { modifiers: { senses: goggles } } },
            ]);
            const place = async (name: string, units: string, distance: number): Promise<{ sceneId: string; tokenId: string }> => {
                const scene = await g.Scene.create({ name, width: 1000, height: 1000, grid: { size: 50, distance, units } });
                const data = await actor.getTokenDocument({ x: 450, y: 450, actorLink: true }, { parent: scene });
                const token = await g.TokenDocument.implementation.create(data.toObject(), { parent: scene });
                if (token === undefined) throw new Error(`token placement failed on ${name}`);
                return { sceneId: scene.id, tokenId: token.id };
            };
            const feet = await place('Token Senses Probe (ft)', 'ft', 5);
            const metres = await place('Token Senses Probe (m)', 'm', 1);
            await g.game.scenes.get(feet.sceneId)?.view();
            return { actorId: actor.id, feet, metres };
        },
        { optical: OPTICAL, goggles: GOGGLES },
    );

    expect(rounded(await tokenSenses(page, placed.feet)), 'on a feet scene the widest darkvision and the sense are in feet').toEqual({
        visionMode: 'darkvision',
        range: Math.round(40 * FT * 10) / 10,
        senseAll: Math.round(15 * FT * 10) / 10,
    });
    expect(rounded(await tokenSenses(page, placed.metres)), 'on a metre scene they stay in metres').toEqual({
        visionMode: 'darkvision',
        range: 40,
        senseAll: 15,
    });

    // The token's own Vision tab shows the converted range.
    const appId = await page.evaluate(async ({ sceneId, tokenId }: { sceneId: string; tokenId: string }): Promise<string> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const sheet = (globalThis as unknown as ProbeGlobal).game.scenes.get(sceneId)?.tokens.get(tokenId)?.sheet;
        if (sheet === null || sheet === undefined) return '';
        await sheet.render({ force: true });
        sheet.changeTab('vision', 'sheet');
        return sheet.id;
    }, placed.feet);
    expect(appId, 'the token has a configuration sheet').not.toBe('');
    const range = page.locator(`#${appId} [name="sight.range"]`);
    await expect(range, 'the Vision tab shows the sight range').toBeVisible({ timeout: scaledMs(30_000) });
    expect(Number(await range.inputValue())).toBeCloseTo(40 * FT, 1);
    await snap(page, 'token-senses-vision-tab-feet', { selector: `#${appId}`, closeWindows: true, keepWindow: appId });

    await page.evaluate(async ({ actorId, feet, metres }: Placed) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        await g.game.scenes.get(feet.sceneId)?.delete();
        await g.game.scenes.get(metres.sceneId)?.delete();
        await g.game.actors.get(actorId)?.delete();
    }, placed);
});
