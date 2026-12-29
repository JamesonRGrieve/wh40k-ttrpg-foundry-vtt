import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type ExplorationWindow from './exploration-window.ts';

/** One positional hook argument: a document / change payload, a user id, or an absent value. */
type HookArg = object | string | null;
type Registered = (...args: never[]) => void;

const scene = { id: 'scene' };
const rounds = vi.hoisted(() => ({ active: false }));
const canvasApi = vi.hoisted(() => ({
    movementStyleChanged: (changed: { movementAction?: string }): boolean => changed.movementAction !== undefined,
    explorationView: vi.fn(() => ({ active: rounds.active, round: 3, suspended: false, sceneName: 'Undertunnels', speeds: [], timers: [], rows: [] })),
    setExplorationActive: vi.fn(async () => Promise.resolve()),
    setExplorationOptions: vi.fn(async () => Promise.resolve()),
    tickExplorationRound: vi.fn(async () => Promise.resolve()),
    viewedExplorationScene: vi.fn(),
}));
const timerApi = vi.hoisted(() => ({ explorationSecondsLeft: vi.fn((): number | null => null), startExplorationTimers: vi.fn() }));
vi.mock('../../canvas/exploration-timer.ts', () => timerApi);
vi.mock('../../canvas/exploration-movement-canvas.ts', () => ({
    ...canvasApi,
    EXPLORATION_FLAG: 'exploration',
    QUEUE_FLAG: 'explorationQueue',
    SPENT_FLAG: 'explorationSpent',
}));

/** A window that records its renders and closes. */
class FakeWindow {
    rendered = false;
    element = document.createElement('div');
    static renders = 0;
    static closes = 0;
    /** The element of the window rendered last. */
    static shown: HTMLElement | null = null;
    async render(): Promise<this> {
        FakeWindow.renders += 1;
        this.rendered = true;
        FakeWindow.shown = this.element;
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
    canvasApi.setExplorationOptions.mockClear();
    canvasApi.tickExplorationRound.mockClear();
    timerApi.explorationSecondsLeft.mockReturnValue(null);
    timerApi.startExplorationTimers.mockClear();
    vi.stubGlobal('game', { user, i18n: { localize: (key: string) => key, format: (key: string, data: object) => `${key} ${JSON.stringify(data)}` } });
    vi.stubGlobal('foundry', { applications: { api: { ApplicationV2: FakeWindow, HandlebarsApplicationMixin: (base: typeof FakeWindow) => base } } });
    const on = (event: string, fn: Registered): number => {
        handlers.set(event, [...(handlers.get(event) ?? []), fn]);
        return 1;
    };
    vi.stubGlobal('Hooks', { on, once: on });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('exploration round window', () => {
    it('opens from its one toolbar button, which starts nothing', async () => {
        await load();
        const wh40k: { tools: { explorationWindow?: { button: boolean; onChange: () => void } } } = { tools: {} };
        fire('getSceneControlButtons', { wh40k });
        expect(Object.keys(wh40k.tools)).toEqual(['explorationWindow']);
        expect(wh40k.tools.explorationWindow?.button).toBe(true);
        wh40k.tools.explorationWindow?.onChange();
        expect(FakeWindow.renders).toBe(1);
        expect(canvasApi.setExplorationActive).not.toHaveBeenCalled();
        expect(canvasApi.tickExplorationRound).not.toHaveBeenCalled();
    });

    it('gives a player no toolbar button', async () => {
        user.isGM = false;
        await load();
        const wh40k = { tools: {} };
        fire('getSceneControlButtons', { wh40k });
        expect(wh40k.tools).toEqual({});
    });

    it('ignores rounds changing on a scene the GM is not viewing', async () => {
        const ExplorationWindow = await load();
        ExplorationWindow.show();
        fire('updateScene', { id: 'elsewhere' }, roundsFlag({ active: true, round: 1 }));
        expect(FakeWindow.renders).toBe(1);
    });

    it('never opens for a player', async () => {
        user.isGM = false;
        const ExplorationWindow = await load();
        ExplorationWindow.show();
        expect(FakeWindow.renders).toBe(0);
    });

    it('follows the round, the spends, the movement styles, the tokens and the combats while it is open', async () => {
        const ExplorationWindow = await load();
        fire('canvasReady');
        expect(FakeWindow.renders, 'a closed window stays closed').toBe(0);
        ExplorationWindow.show();
        fire('updateScene', scene, roundsFlag({ round: 2 }));
        fire('updateToken', {}, { flags: { 'wh40k-rpg': { explorationSpent: { metres: 2 } } } });
        fire('updateToken', {}, { flags: { 'wh40k-rpg': { explorationQueue: null } } });
        fire('updateToken', {}, { movementAction: 'run' });
        fire('updateToken', {}, { flags: {} });
        fire('deleteCombat');
        expect(FakeWindow.renders).toBe(6);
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

    it('a speed or timer button sets it on the viewed scene', async () => {
        const ExplorationWindow = await load();
        const button = document.createElement('button');
        button.dataset['value'] = '0.5';
        await ExplorationWindow.DEFAULT_OPTIONS.actions.setSpeed.call(new ExplorationWindow(), new Event('click'), button);
        expect(canvasApi.setExplorationOptions).toHaveBeenLastCalledWith(scene, { speed: 0.5 });
        button.dataset['value'] = '30';
        await ExplorationWindow.DEFAULT_OPTIONS.actions.setTimer.call(new ExplorationWindow(), new Event('click'), button);
        expect(canvasApi.setExplorationOptions).toHaveBeenLastCalledWith(scene, { timer: 30 });
    });

    it('counts the timer from ready, and shows the seconds left without rendering again', async () => {
        const ExplorationWindow = await load();
        fire('ready');
        expect(timerApi.startExplorationTimers).toHaveBeenCalledTimes(1);
        ExplorationWindow.showCountdown();
        ExplorationWindow.show();
        const line = document.createElement('p');
        line.setAttribute('data-exploration-countdown', '');
        FakeWindow.shown?.append(line);
        ExplorationWindow.showCountdown();
        expect(line.textContent).toBe('');
        timerApi.explorationSecondsLeft.mockReturnValue(7);
        ExplorationWindow.showCountdown();
        expect(line.textContent).toBe('WH40K.Exploration.Window.Countdown {"seconds":"7"}');
        expect(FakeWindow.renders).toBe(1);
    });

    it('has nothing to show or change without a scene', async () => {
        canvasApi.viewedExplorationScene.mockReturnValue(null);
        const ExplorationWindow = await load();
        const app = new ExplorationWindow();
        expect(await app._prepareContext({})).toEqual({ hasScene: false });
        await ExplorationWindow.DEFAULT_OPTIONS.actions.nextRound.call(app);
        await ExplorationWindow.DEFAULT_OPTIONS.actions.setSpeed.call(app, new Event('click'), document.createElement('button'));
        await ExplorationWindow.DEFAULT_OPTIONS.actions.setTimer.call(app, new Event('click'), document.createElement('button'));
        expect(canvasApi.tickExplorationRound).not.toHaveBeenCalled();
        expect(canvasApi.setExplorationOptions).not.toHaveBeenCalled();
    });
});
