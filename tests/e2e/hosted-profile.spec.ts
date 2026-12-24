import type { Page } from '@playwright/test';
import { canvasClip } from './lib/canvas-capture';
import { recordCoverage } from './lib/coverage-tracker';
import { joinOrSkip } from './lib/join';
import { compendiumUuid } from './lib/pack-lookup';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';

/**
 * A corpse-crawler enters a body and leaves it (#763), from the pack documents: the GM
 * targets a corpse's token and presses the button on the crawler's Animate Corpse trait.
 * It takes the corpse's size, Strength, weapons and footprint as an Elite, keeps its Acid
 * Spray, and gets its own profile back, healed, when it leaves.
 */

const CRAWLER = compendiumUuid({ line: 'dh2', category: 'actors-bestiary' }, 'CFPEyLfUMDBUVCd2', 'Actor');

interface View {
    size: number;
    strength: number;
    tier: string;
    wounds: number;
    weapons: string[];
    traits: string[];
    width: number;
}
interface Placed {
    sceneId: string;
    actorIds: string[];
    tokenId: string;
}

/** The crawler's token as the world holds it. Its weapons leave out the strike every creature is granted (Unarmed), which no profile swaps. */
async function view(page: Page, placed: Placed): Promise<View> {
    return page.evaluate(({ sceneId, tokenId }): View => {
        interface TokenLike {
            width: number;
            actor: {
                system: { size: number; tier: string; wounds: { value: number }; characteristics: { strength: { total: number } } };
                items: { contents: Array<{ name: string; type: string; system: { grantedByDefault?: boolean } }> };
            };
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as {
            game: { scenes: { get: (id: string) => { tokens: { get: (id: string) => TokenLike | undefined } } | undefined } };
        };
        const token = g.game.scenes.get(sceneId)?.tokens.get(tokenId);
        if (token === undefined) throw new Error('the crawler token is gone');
        const named = (type: string): string[] =>
            token.actor.items.contents
                .filter((item) => item.type === type && item.system.grantedByDefault !== true)
                .map((item) => item.name)
                .sort((a, b) => a.localeCompare(b));
        const { system } = token.actor;
        return {
            size: system.size,
            strength: system.characteristics.strength.total,
            tier: system.tier,
            wounds: system.wounds.value,
            weapons: named('weapon'),
            traits: named('trait'),
            width: token.width,
        };
    }, placed);
}

test('a corpse-crawler fights as the body it enters, and as itself when it leaves (#763)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');
    const placed = await page.evaluate(async (crawlerUuid): Promise<Placed> => {
        interface ActorLike {
            id: string;
            getTokenDocument: (data: object, options: object) => Promise<{ toObject: () => object }>;
        }
        interface SceneLike {
            id: string;
            view: () => Promise<void>;
            createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string; actorId: string }>>;
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as {
            Actor: { create: (data: object) => Promise<ActorLike | undefined> };
            Scene: { create: (data: object) => Promise<SceneLike> };
            fromUuid: (uuid: string) => Promise<{ toObject: () => object } | null>;
            canvas: { ready: boolean; tokens: { get: (id: string) => { setTarget: (on: boolean, options: object) => void } | undefined } };
        };
        const source = await g.fromUuid(crawlerUuid);
        if (source === null) throw new Error('the corpse-crawler is missing from the compendium');
        const crawler = await g.Actor.create(source.toObject());
        const corpse = await g.Actor.create({
            name: 'Dead Guard Probe',
            type: 'dh2-npc',
            system: { gameSystem: 'dh2', size: 4, characteristics: { strength: { base: 42 }, toughness: { base: 38 }, agility: { base: 30 } } },
            items: [{ name: 'Rifle Probe', type: 'weapon', system: { class: 'basic' } }],
        });
        if (crawler === undefined || corpse === undefined) throw new Error('actor create failed');
        const scene = await g.Scene.create({ name: 'Hosted Profile Probe', width: 1000, height: 1000, grid: { size: 100, distance: 1, units: 'm' } });
        await scene.view();
        const at = async (actor: ActorLike, x: number): Promise<object> =>
            (await actor.getTokenDocument({ x, y: 400, actorLink: false }, { parent: scene })).toObject();
        const placedTokens = await scene.createEmbeddedDocuments('Token', [await at(crawler, 300), await at(corpse, 600)]);
        // Foundry returns created documents in any order: find each token by its actor.
        const crawlerToken = placedTokens.find((token) => token.actorId === crawler.id);
        const corpseToken = placedTokens.find((token) => token.actorId === corpse.id);
        if (crawlerToken === undefined || corpseToken === undefined) throw new Error('token placement failed');
        await globalThis.wh40kE2E.waitFor(
            () => g.canvas.ready && g.canvas.tokens.get(corpseToken.id) !== undefined,
            'the corpse on the drawn canvas',
            globalThis.wh40kE2E.scaledMs(15_000),
        );
        g.canvas.tokens.get(corpseToken.id)?.setTarget(true, { releaseOthers: true });
        return { sceneId: scene.id, actorIds: [crawler.id, corpse.id], tokenId: crawlerToken.id };
    }, CRAWLER);

    try {
        const own = await view(page, placed);
        expect(own, 'the crawler as printed').toMatchObject({ size: 2, tier: 'troop', width: 0.75, weapons: ['Acid Spray', 'Fangs'] });

        const appId = await page.evaluate(async ({ sceneId, tokenId }: Placed): Promise<string> => {
            interface SheetLike {
                id: string;
                render: (options: { force: boolean }) => Promise<object>;
                changeTab: (tab: string, group: string) => void;
            }
            interface HurtActor {
                sheet: SheetLike;
                update: (data: object) => Promise<object>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as {
                game: { scenes: { get: (id: string) => { tokens: { get: (id: string) => { actor: HurtActor } | undefined } } | undefined } };
            };
            const actor = g.game.scenes.get(sceneId)?.tokens.get(tokenId)?.actor;
            if (actor === undefined) throw new Error('the crawler token is gone');
            await actor.update({ system: { wounds: { value: 3 } } });
            await actor.sheet.render({ force: true });
            actor.sheet.changeTab('skills', 'primary');
            return actor.sheet.id;
        }, placed);
        const button = page.locator(`[id="${appId}"] [data-action="toggleHosting"]`);
        await expect(button, 'only the Animate Corpse trait has the button').toHaveCount(1, { timeout: scaledMs(30_000) });

        await button.click();
        await expect.poll(async () => (await view(page, placed)).width, { message: 'the token takes the body’s footprint', timeout: scaledMs(30_000) }).toBe(1);
        expect(await view(page, placed), 'in the body').toMatchObject({
            size: 4,
            strength: 42,
            tier: 'elite',
            wounds: 3,
            weapons: ['Acid Spray', 'Rifle Probe'],
            traits: ['Animate Corpse'],
        });
        await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: scaledMs(30_000) });
        recordCoverage('hosted-profile.flow', 'enters-the-body');
        await snap(page, 'hosted-profile-in-body', { selector: `[id="${appId}"]`, closeWindows: true, keepWindow: appId });

        await button.click();
        await expect.poll(async () => (await view(page, placed)).width, { message: 'the token is its own size again', timeout: scaledMs(30_000) }).toBe(0.75);
        expect(await view(page, placed), 'itself again, healed').toEqual(own);
        recordCoverage('hosted-profile.flow', 'leaves-as-itself');
        const points = [
            { x: 300, y: 400 },
            { x: 700, y: 500 },
        ];
        const clip = await canvasClip(page, points, 100);
        if (clip !== null) await snap(page, 'hosted-profile-left', { clip, closeWindows: true });
    } finally {
        await page.evaluate(async ({ sceneId, actorIds }: Placed) => {
            interface Deletable {
                delete: () => Promise<object>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const g = globalThis as unknown as {
                game: { scenes: { get: (id: string) => Deletable | undefined }; actors: { get: (id: string) => Deletable | undefined } };
            };
            await g.game.scenes.get(sceneId)?.delete();
            for (const id of actorIds) await g.game.actors.get(id)?.delete();
        }, placed);
    }
});
