import type { Page } from '@playwright/test';
import { canvasClip } from './lib/canvas-capture';
import { joinOrSkip } from './lib/join';
import { clearScreenOverlays, snap } from './lib/screenshot';
import { expect, test } from './lib/test';
import { scaledMs } from './lib/timing';
import { createProbeScene, deleteProbeScene, PROBE_GRID, type ProbeScene, startCombat } from './scene-probe';

/**
 * Tier B — ground blood decals (#790), the GM's view:
 *
 *   1. With the setting off, a Critical hit leaves no blood.
 *   2. With it on, a Critical hit leaves a red stain under the token; a xenos whose
 *      Biography sets ichor-green blood gains Blood Loss and leaves a green one.
 *   3. While it bleeds, each of its combat turns leaves another stain.
 *   4. The stains stay where they fell when the token moves.
 *   5. The GM's "Clear blood" tool in the WH40K toolbar removes them all.
 */

const SETTING = 'blood-decals';
const ICHOR = '#2f6b1a';
const RED = '#7a0a0a';
const HUMAN = { x: 300, y: 300 };
const XENOS = { x: 700, y: 300 };

/** A decal on the viewed scene, as the spec reads it. */
interface Decal {
    id: string;
    x: number;
    y: number;
    fillColor: string;
    actor: string;
}

/** The blood decals on the viewed scene. */
async function decals(page: Page): Promise<Decal[]> {
    return page.evaluate((): Decal[] => {
        interface DrawingDoc {
            id: string;
            x: number;
            y: number;
            fillColor: { css: string } | string;
            flags: { 'wh40k-rpg'?: { bloodDecal?: { actor: string } } };
        }
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global is injected by the licensed app; no shipped types
        const c = (globalThis as unknown as { canvas: { scene: { drawings: { contents: DrawingDoc[] } } | null } }).canvas;
        return (c.scene?.drawings.contents ?? []).flatMap((d) => {
            const flag = d.flags['wh40k-rpg']?.bloodDecal;
            if (flag === undefined) return [];
            const fill = typeof d.fillColor === 'string' ? d.fillColor : d.fillColor.css;
            return [{ id: d.id, x: d.x, y: d.y, fillColor: fill.toLowerCase(), actor: flag.actor }];
        });
    });
}

/** Wait until the viewed scene holds `count` decals; returns them. */
async function waitForDecals(page: Page, count: number): Promise<Decal[]> {
    await expect.poll(async () => (await decals(page)).length, { timeout: scaledMs(15_000) }).toBe(count);
    return decals(page);
}

/** Set the world's blood-decal setting. */
async function setDecalsEnabled(page: Page, on: boolean): Promise<void> {
    await page.evaluate(
        async (args) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game: { settings: { set: (scope: string, key: string, value: boolean) => Promise<boolean> } } };
            await g.game.settings.set('wh40k-rpg', args.key, args.on);
        },
        { key: SETTING, on },
    );
}

/** The world actor's own document calls the spec makes. */
async function onActor(page: Page, actorId: string, call: 'critical' | 'bloodLoss'): Promise<void> {
    await page.evaluate(
        async (args) => {
            interface ActorDoc {
                system: { wounds: { critical: number } };
                update: (data: object) => Promise<object>;
                toggleStatusEffect: (id: string, options: { active: boolean }) => Promise<object>;
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global is injected by the licensed app; no shipped types
            const g = globalThis as unknown as { game: { actors: { get: (id: string) => ActorDoc | undefined } } };
            const actor = g.game.actors.get(args.actorId);
            if (actor === undefined) throw new Error(`no actor ${args.actorId}`);
            if (args.call === 'critical') await actor.update({ 'system.wounds.critical': actor.system.wounds.critical + 2 });
            else await actor.toggleStatusEffect('blood-loss', { active: true });
        },
        { actorId, call },
    );
}

/** Advance the combat one turn. */
async function nextTurn(page: Page, combatId: string): Promise<void> {
    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `game` global is injected by the licensed app; no shipped types
        const g = globalThis as unknown as { game: { combats: { get: (cid: string) => { nextTurn: () => Promise<object> } | undefined } } };
        await g.game.combats.get(id)?.nextTurn();
    }, combatId);
}

/** Move a token on the viewed scene. */
async function moveToken(page: Page, tokenId: string, to: { x: number; y: number }): Promise<void> {
    await page.evaluate(
        async (args) => {
            interface TokenDoc {
                update: (d: object, o: object) => Promise<object>;
            }
            interface MoveGlobals {
                canvas: { scene: { tokens: { get: (id: string) => TokenDoc | undefined } } };
            }
            // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global is injected by the licensed app; no shipped types
            const c = (globalThis as unknown as MoveGlobals).canvas;
            await c.scene.tokens.get(args.tokenId)?.update({ x: args.to.x, y: args.to.y }, { animate: false });
        },
        { tokenId, to },
    );
}

/** Frame both tokens' squares and every decal. */
async function snapGround(page: Page, label: string): Promise<void> {
    const half = PROBE_GRID / 2;
    const points = [
        { x: HUMAN.x + half, y: HUMAN.y + half },
        { x: XENOS.x + half, y: XENOS.y + half },
        { x: HUMAN.x + half, y: HUMAN.y + 300 + half },
    ];
    // Centre the stage on the tokens at full scale, and close the floating widgets
    // (the scene-environment widget sat over the human's square).
    await clearScreenOverlays(page);
    const centre = { x: (HUMAN.x + XENOS.x) / 2 + half, y: HUMAN.y + 150 + half };
    await page.evaluate(async (at) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry runtime `canvas` global is injected by the licensed app; no shipped types
        const c = (globalThis as unknown as { canvas: { animatePan: (o: object) => Promise<boolean> } }).canvas;
        await c.animatePan({ ...at, scale: 1, duration: 0 });
        await globalThis.wh40kE2E.settle(500);
    }, centre);
    const clip = await canvasClip(page, points, 120);
    expect(clip, `${label} frame`).not.toBeNull();
    const shot = await snap(page, label, clip === null ? { closeWindows: true } : { clip, closeWindows: true });
    expect(shot, `snap ${label}`).not.toBeNull();
}

test.describe.serial('ground blood decals (#790)', () => {
    test.setTimeout(scaledMs(240_000));

    test('a bleeding token stains the ground in its blood colour; the stains stay put and the GM clears them', async ({ page }) => {
        await joinOrSkip(page);
        let probe: ProbeScene | null = null;
        try {
            probe = await createProbeScene(page, 'E2E-790 Blood', [
                { name: 'E2E-790 Guardsman', type: 'dh2-npc', system: { gameSystem: 'dh2', wounds: { max: 10, value: 10, critical: 0 } }, ...HUMAN },
                {
                    name: 'E2E-790 Xenos',
                    type: 'dh2-npc',
                    system: { gameSystem: 'dh2', wounds: { max: 10, value: 10, critical: 0 }, bio: { bloodColour: ICHOR } },
                    ...XENOS,
                },
            ]);
            expect(probe.error, 'probe scene').toBeNull();
            const [humanId = '', xenosId = ''] = probe.actorIds;
            const [humanToken = ''] = probe.tokenIds;

            // 1. Setting off: a Critical hit leaves nothing.
            await setDecalsEnabled(page, false);
            await onActor(page, humanId, 'critical');
            await page.evaluate(async () => globalThis.wh40kE2E.settle(1500));
            expect(await decals(page), 'no blood with the setting off').toEqual([]);
            await setDecalsEnabled(page, true);

            // 2. A Critical hit stains the ground red under the human…
            await onActor(page, humanId, 'critical');
            const red = (await waitForDecals(page, 1)).find((d) => d.actor.includes(humanId));
            expect(red?.fillColor, 'default blood').toBe(RED);
            expect(red?.actor, 'decal records its actor').toContain(humanId);
            expect(Math.abs((red?.x ?? 0) - HUMAN.x), 'under the human').toBeLessThan(PROBE_GRID);

            // …and Blood Loss stains it green under the xenos.
            await onActor(page, xenosId, 'bloodLoss');
            const afterLoss = await waitForDecals(page, 2);
            const green = afterLoss.find((d) => d.actor.includes(xenosId));
            expect(green?.fillColor, 'ichor').toBe(ICHOR);
            expect(Math.abs((green?.x ?? 0) - XENOS.x), 'under the xenos').toBeLessThan(PROBE_GRID);

            // 3. Each of its combat turns while it bleeds leaves another stain.
            probe.combatId = await startCombat(page, probe.sceneId, probe.tokenIds);
            expect(probe.combatId, 'combat').not.toBeNull();
            await nextTurn(page, probe.combatId ?? '');
            const afterTurn = await waitForDecals(page, 3);
            expect(
                afterTurn.filter((d) => d.actor.includes(xenosId)),
                'a stain per bleeding turn',
            ).toHaveLength(2);
            await snapGround(page, 'blood-decals-on-ground');

            // 4. The stains stay where they fell when the token moves.
            await moveToken(page, humanToken, { x: HUMAN.x, y: HUMAN.y + 300 });
            await page.evaluate(async () => globalThis.wh40kE2E.settle(800));
            const afterMove = await decals(page);
            const spots = (list: Decal[]): string[] => list.map((d) => `${d.id}@${d.x},${d.y}`).sort((a, b) => a.localeCompare(b));
            expect(spots(afterMove), 'stains did not follow the token').toEqual(spots(afterTurn));
            await snapGround(page, 'blood-decals-after-move');

            // 5. The GM clears them from the WH40K toolbar.
            await page.locator('#scene-controls [data-control="wh40k"]').first().click();
            const clear = page.locator('#scene-controls [data-tool="clearBloodDecals"]').first();
            await expect(clear, 'Clear blood tool').toBeVisible();
            await snap(page, 'blood-decals-clear-tool', { selector: '#scene-controls [data-tool="clearBloodDecals"]' });
            await clear.click();
            await waitForDecals(page, 0);
            await snapGround(page, 'blood-decals-cleared');
        } finally {
            await setDecalsEnabled(page, true);
            if (probe !== null) await deleteProbeScene(page, probe);
        }
    });
});
