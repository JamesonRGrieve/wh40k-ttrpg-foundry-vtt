import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExplorationState } from '../rules/exploration-movement.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import type { ExplorationScene } from './exploration-movement-canvas.ts';
import type * as TimerModule from './exploration-timer.ts';

/** The exploration round timer: when it starts a round by itself, and when it holds. */

interface TimedScene extends ExplorationScene {
    flags: { 'wh40k-rpg': { exploration: ExplorationState } };
    writes: ExplorationState[];
}

function makeScene(state: ExplorationState): TimedScene {
    const scene: TimedScene = {
        id: 'scene',
        name: 'Undertunnels',
        tokens: [],
        flags: { 'wh40k-rpg': { exploration: state } },
        writes: [],
        setFlag: async (_scope: string, _key: string, value: ExplorationState) => {
            scene.writes.push(value);
            scene.flags['wh40k-rpg'].exploration = value;
            return Promise.resolve(scene);
        },
    };
    return scene;
}

const timed: ExplorationState = { active: true, round: 1, speed: 1, timer: 10 };

const gameStub = {
    paused: false,
    user: { isGM: true },
    users: Object.assign([{ active: true, viewedScene: 'scene' }], { activeGM: { isSelf: true } }),
    combats: [] as Array<{ started: boolean; scene: { id: string } | null }>,
    scenes: [] as TimedScene[],
};

let timer: typeof TimerModule;

beforeEach(async () => {
    vi.resetModules();
    gameStub.paused = false;
    gameStub.user.isGM = true;
    gameStub.users.splice(0, gameStub.users.length, { active: true, viewedScene: 'scene' });
    gameStub.users.activeGM.isSelf = true;
    gameStub.combats = [];
    vi.stubGlobal('game', gameStub);
    vi.stubGlobal('foundry', {
        utils: {
            getProperty: (source: { 'wh40k-rpg'?: { readonly [key: string]: FlagValue } }, path: string): FlagValue =>
                source['wh40k-rpg']?.[path.split('.')[1] ?? ''],
        },
    });
    timer = await import('./exploration-timer.ts');
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

/** Put `scene` in play and count it from 0 to each of `seconds`. */
function countTo(scene: TimedScene, ...seconds: number[]): void {
    gameStub.scenes = [scene];
    for (const second of seconds) timer.countExplorationTimers(second * 1000);
}

describe('the exploration round timer', () => {
    it('starts the next round when the seconds run out, then counts that round', () => {
        const scene = makeScene(timed);
        countTo(scene, 0, 4);
        expect(timer.explorationSecondsLeft(scene)).toBe(6);
        countTo(scene, 9.9);
        expect(scene.writes).toEqual([]);
        countTo(scene, 10);
        expect(scene.writes).toEqual([{ ...timed, round: 2 }]);
        expect(timer.explorationSecondsLeft(scene)).toBe(10);
        countTo(scene, 11, 20.9);
        expect(scene.writes).toHaveLength(1);
        countTo(scene, 21);
        expect(scene.writes).toHaveLength(2);
    });

    it('counts afresh when the GM starts a round by hand', () => {
        const scene = makeScene(timed);
        countTo(scene, 0, 8);
        scene.flags['wh40k-rpg'].exploration = { ...timed, round: 2 };
        expect(timer.explorationSecondsLeft(scene)).toBe(10);
        countTo(scene, 9, 15);
        expect(timer.explorationSecondsLeft(scene)).toBe(4);
        expect(scene.writes).toEqual([]);
    });

    it('holds while the game is paused, a combat runs on the scene, or nobody views it', () => {
        const scene = makeScene(timed);
        countTo(scene, 0, 2);
        gameStub.paused = true;
        countTo(scene, 30);
        gameStub.paused = false;
        gameStub.combats = [{ started: true, scene: { id: 'scene' } }];
        countTo(scene, 60);
        gameStub.combats = [];
        gameStub.users.splice(0, 1, { active: false, viewedScene: 'scene' });
        countTo(scene, 90);
        expect(timer.explorationSecondsLeft(scene)).toBe(8);
        expect(scene.writes).toEqual([]);
        gameStub.users.splice(0, 1, { active: true, viewedScene: 'scene' });
        countTo(scene, 98);
        expect(scene.writes).toHaveLength(1);
    });

    it('leaves starting the round to the active GM', () => {
        gameStub.users.activeGM.isSelf = false;
        const scene = makeScene(timed);
        countTo(scene, 0, 12);
        expect(scene.writes).toEqual([]);
        expect(timer.explorationSecondsLeft(scene)).toBe(0);
    });

    it('does nothing with the timer or the rounds off', () => {
        const scene = makeScene({ ...timed, timer: 0 });
        countTo(scene, 0, 500);
        expect(timer.explorationSecondsLeft(scene)).toBeNull();
        const off = makeScene({ ...timed, active: false });
        countTo(off, 501, 1000);
        expect(timer.explorationSecondsLeft(off)).toBeNull();
        expect([...scene.writes, ...off.writes]).toEqual([]);
    });

    it('runs on a GM’s client only', () => {
        vi.useFakeTimers();
        const counted = vi.fn();
        gameStub.scenes = [];
        gameStub.user.isGM = false;
        timer.startExplorationTimers(counted);
        vi.advanceTimersByTime(1000);
        expect(counted).not.toHaveBeenCalled();
        gameStub.user.isGM = true;
        timer.startExplorationTimers(counted);
        vi.advanceTimersByTime(1000);
        expect(counted).toHaveBeenCalledTimes(4);
        vi.clearAllTimers();
    });
});
