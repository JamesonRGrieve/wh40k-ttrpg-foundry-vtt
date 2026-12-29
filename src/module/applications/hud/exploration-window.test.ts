import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type ExplorationWindow from './exploration-window.ts';

/** One positional hook argument: a document / change payload, a user id, or an absent value. */
type HookArg = object | string | null;
type Registered = (...args: never[]) => void;

const scene = { id: 'scene' };
const rounds = vi.hoisted(() => ({ active: false }));
const canvasApi = vi.hoisted(() => ({
    explorationView: vi.fn(() => ({ active: rounds.active, round: 3, suspended: false, sceneName: 'Undertunnels', rows: [] })),
    setExplorationActive: vi.fn(async () => Promise.resolve()),
    tickExplorationRound: vi.fn(async () => Promise.resolve()),
    viewedExplorationScene: vi.fn(),
}));
vi.mock('../../canvas/exploration-movement-canvas.ts', () => ({ ...canvasApi, EXPLORATION_FLAG: 'exploration', SPENT_FLAG: 'explorationSpent' }));

/** A window that records its renders and closes. */
class FakeWindow {
    rendered = false;
    static renders = 0;
    static closes = 0;
    async render(): Promise<this> {
        FakeWindow.renders += 1;
        this.rendered = true;
        return Promise.resolve(this);
    }
    async close(): Promise<this> {
        FakeWindow.closes += 1;
        this.rendered = false;
        return Promise.resolve(this);
    }
    async _prepareContext(): Promise<object> {
        return Promise.resolve({});
    }
}

const user = { id: 'gm', isGM: true };
let handlers = new Map<string, Registered[]>();

/** Invoke every handler registered for `event`. */
function fire(event: string, ...args: HookArg[]): void {
    for (const handler of handlers.get(event) ?? []) (handler as (...a: HookArg[]) => void)(...args);
}

const roundsFlag = (state: object): object => ({ flags: { 'wh40k-rpg': { exploration: state } } });

async function load(): Promise<typeof ExplorationWindow> {
    const { registerExplorationWindow } = await import('./exploration-window-hooks.ts');
    registerExplorationWindow();
    return (await import('./exploration-window.ts')).default;
}

beforeEach(() => {
    vi.resetModules();
    handlers = new Map();
    FakeWindow.renders = 0;
    FakeWindow.closes = 0;
    user.isGM = true;
    rounds.active = false;
    canvasApi.viewedExplorationScene.mockReturnValue(scene);
    canvasApi.setExplorationActive.mockClear();
    canvasApi.tickExplorationRound.mockClear();
    vi.stubGlobal('game', { user });
    vi.stubGlobal('foundry', { applications: { api: { ApplicationV2: FakeWindow, HandlebarsApplicationMixin: (base: typeof FakeWindow) => base } } });
    vi.stubGlobal('Hooks', {
        on: (event: string, fn: Registered): number => {
            handlers.set(event, [...(handlers.get(event) ?? []), fn]);
            return 1;
        },
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('exploration round window', () => {
    it('opens for the GM who switches rounds on, and for nobody else', async () => {
        await load();
        fire('updateScene', scene, roundsFlag({ active: true, round: 1 }), {}, 'other-gm');
        expect(FakeWindow.renders).toBe(0);
        fire('updateScene', scene, roundsFlag({ active: true, round: 1 }), {}, 'gm');
        expect(FakeWindow.renders).toBe(1);
    });

    it('ignores rounds switched on for a scene the GM is not viewing', async () => {
        await load();
        fire('updateScene', { id: 'elsewhere' }, roundsFlag({ active: true, round: 1 }), {}, 'gm');
        expect(FakeWindow.renders).toBe(0);
    });

    it('never opens for a player', async () => {
        user.isGM = false;
        const ExplorationWindow = await load();
        ExplorationWindow.show();
        expect(FakeWindow.renders).toBe(0);
    });

    it('follows the round, the spends, the tokens and the combats while it is open', async () => {
        const ExplorationWindow = await load();
        fire('canvasReady');
        expect(FakeWindow.renders, 'a closed window stays closed').toBe(0);
        ExplorationWindow.show();
        fire('updateScene', scene, roundsFlag({ round: 2 }), {}, 'other-gm');
        fire('updateToken', {}, { flags: { 'wh40k-rpg': { explorationSpent: { metres: 2 } } } });
        fire('updateToken', {}, { flags: {} });
        fire('deleteCombat');
        expect(FakeWindow.renders).toBe(4);
    });

    it('stays open on the Escape key and closes on its own close button', async () => {
        const ExplorationWindow = await load();
        const app = new ExplorationWindow();
        await app.close({ closeKey: true });
        expect(FakeWindow.closes).toBe(0);
        await app.close();
        expect(FakeWindow.closes).toBe(1);
    });

    it('Next Round ticks the viewed scene; the switch turns rounds on, then off', async () => {
        const ExplorationWindow = await load();
        const app = new ExplorationWindow();
        const { nextRound, toggleRounds } = ExplorationWindow.DEFAULT_OPTIONS.actions;
        await nextRound.call(app);
        expect(canvasApi.tickExplorationRound).toHaveBeenCalledWith(scene);
        await toggleRounds.call(app);
        expect(canvasApi.setExplorationActive).toHaveBeenLastCalledWith(scene, true);
        rounds.active = true;
        await toggleRounds.call(app);
        expect(canvasApi.setExplorationActive).toHaveBeenLastCalledWith(scene, false);
    });

    it('has nothing to show or change without a scene', async () => {
        canvasApi.viewedExplorationScene.mockReturnValue(null);
        const ExplorationWindow = await load();
        const app = new ExplorationWindow();
        expect(await app._prepareContext({})).toEqual({ hasScene: false });
        await ExplorationWindow.DEFAULT_OPTIONS.actions.nextRound.call(app);
        expect(canvasApi.tickExplorationRound).not.toHaveBeenCalled();
    });
});
