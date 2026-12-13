import type { Page } from '@playwright/test';
import { canvasClip } from './lib/canvas-capture';
import { joinOrSkip } from './lib/join';
import { snap } from './lib/screenshot';
import { expect, test } from './lib/test';

/**
 * Fatigue on the token (#773). A DH2 character's token shows one Fatigued icon per
 * level of Fatigue, and the icons and the number stay in step both ways: raising
 * the number to 3 puts three icons on the token, removing one icon by hand drops
 * the number to 2, and setting the number to 0 clears them.
 */

interface ProbeEffect {
    id: string;
    statuses: Set<string>;
}
interface ProbeActor {
    id: string;
    system: { fatigue: { value: number } };
    effects: { contents: ProbeEffect[] };
    update: (data: object) => Promise<object>;
    deleteEmbeddedDocuments: (type: string, ids: string[]) => Promise<object[]>;
    getTokenDocument: (data: object) => Promise<{ toObject: () => object }>;
    delete: () => Promise<object>;
}
interface ProbeScene {
    id: string;
    view: () => Promise<void>;
    createEmbeddedDocuments: (type: string, data: object[]) => Promise<Array<{ id: string }>>;
    delete: () => Promise<object>;
}
interface ProbeGlobal {
    Actor: { create: (data: object) => Promise<ProbeActor | null> };
    Scene: { create: (data: object) => Promise<ProbeScene> };
    game: { actors: { get: (id: string) => ProbeActor | undefined }; scenes: { get: (id: string) => ProbeScene | undefined } };
    canvas: {
        ready: boolean;
        scene: { id: string } | null;
        tokens?: { placeables: Array<{ id: string }> };
        animatePan: (o: { x: number; y: number; scale: number; duration: number }) => Promise<void>;
    };
}

/** An ActiveEffect as the delete-hook probe reads it. */
interface HookProbeEffect {
    parent?: { system?: { fatigue?: { value?: number } }; effects?: { size: number } } | null;
    statuses?: Set<string>;
}
/** One delete-hook call, as the probe records it. */
interface HookProbeRow {
    activeGmIsSelf: boolean | null;
    hasParent: boolean;
    statuses: string[];
    level: number | null;
    effects: number | null;
    options: string[];
}
/** One call of the actor's update, and how it settled. */
interface HookProbeUpdate {
    data: string;
    options: string[];
    outcome: string;
}
/** Everything the probe records while an icon is removed by hand. */
interface HookProbeLog {
    deletes: HookProbeRow[];
    updates: HookProbeUpdate[];
    updateHooks: Array<{ changed: string; options: string[] }>;
    rejections: string[];
}
/** What a rejected promise carries, as far as the probe prints it. */
type RejectionReason = Error | string | null;
interface HookProbeActor {
    update: (data: object, options?: object) => Promise<object | undefined>;
}
interface HookProbeGlobal {
    Hooks: {
        on: {
            (event: 'deleteActiveEffect', fn: (effect: HookProbeEffect, options: object) => void): number;
            (event: 'updateActor', fn: (doc: object, changed: object, options: object) => void): number;
        };
        off: (event: string, id: number) => void;
    };
    game: { users: { activeGM: { isSelf: boolean } | null }; actors: { get: (id: string) => HookProbeActor | undefined } };
    addEventListener: (type: 'unhandledrejection', fn: (event: { reason: RejectionReason }) => void) => void;
    wh40kFatigueProbe?: HookProbeLog;
}

/** The token's centre in canvas pixels: placed at (300, 300) on the default 100 px grid. */
const TOKEN_CENTRE = { x: 350, y: 350 };

/** Snap the token and its status icons, framed off the live canvas (a canvas has no application window to capture). */
async function snapToken(page: Page, label: string): Promise<void> {
    const clip = await canvasClip(page, [TOKEN_CENTRE], 100);
    expect(clip, `${label}: the token is on screen`).not.toBeNull();
    if (clip !== null) await snap(page, label, { clip });
}

interface FatigueState {
    level: number;
    icons: string[];
}

test('the token shows one Fatigued icon per level, kept in step with the number (#773)', async ({ page }) => {
    await joinOrSkip(page, 'no Gamemaster user available in this test world');

    const ids = await page.evaluate(async (): Promise<{ actorId: string; sceneId: string }> => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        const { pollUntil, scaledMs } = globalThis.wh40kE2E;
        const actor = await g.Actor.create({
            name: 'Fatigue Icon Probe',
            type: 'dh2-character',
            system: { gameSystem: 'dh2' },
            prototypeToken: { actorLink: true },
        });
        if (actor === null) throw new Error('Actor.create returned null');
        const scene = await g.Scene.create({ name: 'Fatigue Icon Probe', width: 800, height: 800 });
        const data = await actor.getTokenDocument({ x: 300, y: 300 });
        const token = (await scene.createEmbeddedDocuments('Token', [data.toObject()])).at(0);
        if (token === undefined) throw new Error('token placement failed');
        await scene.view();
        await pollUntil(
            () => g.canvas.ready && g.canvas.scene?.id === scene.id && (g.canvas.tokens?.placeables.some((t) => t.id === token.id) ?? false),
            scaledMs(60_000),
        );
        await g.canvas.animatePan({ x: 350, y: 350, scale: 2, duration: 0 });
        return { actorId: actor.id, sceneId: scene.id };
    });

    const state = async (): Promise<FatigueState> =>
        page.evaluate((id: string): FatigueState => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            const actor = (globalThis as unknown as ProbeGlobal).game.actors.get(id);
            const icons = actor?.effects.contents.filter((effect) => effect.statuses.has('fatigued')).map((effect) => effect.id) ?? [];
            return { level: actor?.system.fatigue.value ?? -1, icons };
        }, ids.actorId);

    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.update({ 'system.fatigue.value': 3 });
    }, ids.actorId);
    await expect.poll(async () => (await state()).icons.length, { message: 'three levels put three icons on the token' }).toBe(3);
    await snapToken(page, 'fatigue-token-icons-three');

    // What the sync's own delete hook sees, so a failure below says why the number held.
    // It also records the actor's update calls (with their outcome), the updateActor hook and
    // any unhandled rejection: the sync's write is not awaited, so its failure would be silent.
    const hookId = await page.evaluate((actorId: string): number => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as HookProbeGlobal;
        const log: HookProbeLog = { deletes: [], updates: [], updateHooks: [], rejections: [] };
        g.wh40kFatigueProbe = log;
        const actor = g.game.actors.get(actorId);
        if (actor !== undefined) {
            const original = actor.update.bind(actor);
            actor.update = async (data: object, options?: object): Promise<object | undefined> => {
                const row: HookProbeUpdate = { data: JSON.stringify(data), options: Object.keys(options ?? {}), outcome: 'pending' };
                log.updates.push(row);
                try {
                    const result = await original(data, options);
                    row.outcome = result === undefined ? 'resolved undefined' : 'resolved';
                    return result;
                } catch (error) {
                    row.outcome = `rejected: ${String(error)}`;
                    throw error;
                }
            };
        }
        g.addEventListener('unhandledrejection', (event: { reason: RejectionReason }) => log.rejections.push(String(event.reason)));
        g.Hooks.on('updateActor', (_doc: object, changed: object, options: object) => {
            log.updateHooks.push({ changed: JSON.stringify(changed), options: Object.keys(options) });
        });
        return g.Hooks.on('deleteActiveEffect', (effect: HookProbeEffect, options: object) => {
            log.deletes.push({
                activeGmIsSelf: g.game.users.activeGM?.isSelf ?? null,
                hasParent: effect.parent !== null && effect.parent !== undefined,
                statuses: [...(effect.statuses ?? [])],
                level: effect.parent?.system?.fatigue?.value ?? null,
                effects: effect.parent?.effects?.size ?? null,
                options: Object.keys(options),
            });
        });
    }, ids.actorId);
    const removed = (await state()).icons.at(-1) ?? '';
    await page.evaluate(
        async ({ id, effectId }: { id: string; effectId: string }) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
            await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.deleteEmbeddedDocuments('ActiveEffect', [effectId]);
        },
        { id: ids.actorId, effectId: removed },
    );
    const lowered = await expect
        .poll(async () => (await state()).level)
        .toBe(2)
        .then(() => true)
        .catch(() => false);
    const probe = await page.evaluate((id: number): HookProbeLog | null => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as HookProbeGlobal;
        g.Hooks.off('deleteActiveEffect', id);
        return g.wh40kFatigueProbe ?? null;
    }, hookId);
    expect(lowered, `removing an icon by hand lowers the number; the delete hook saw ${JSON.stringify(probe)}, level now ${(await state()).level}`).toBe(true);
    expect((await state()).icons).toHaveLength(2);
    await snapToken(page, 'fatigue-token-icons-two');

    await page.evaluate(async (id: string) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        await (globalThis as unknown as ProbeGlobal).game.actors.get(id)?.update({ 'system.fatigue.value': 0 });
    }, ids.actorId);
    await expect.poll(async () => (await state()).icons.length, { message: 'no fatigue clears the icons' }).toBe(0);
    await snapToken(page, 'fatigue-token-icons-none');

    await page.evaluate(async ({ actorId, sceneId }: { actorId: string; sceneId: string }) => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: untyped Foundry browser-side globals
        const g = globalThis as unknown as ProbeGlobal;
        await g.game.scenes.get(sceneId)?.delete();
        await g.game.actors.get(actorId)?.delete();
    }, ids);
});
