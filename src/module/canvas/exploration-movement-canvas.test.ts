import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExplorationSpend, ExplorationState } from '../rules/exploration-movement.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import {
    type ExplorationMovement,
    type ExplorationScene,
    type ExplorationToken,
    explorationView,
    movementStyleChanged,
    onExplorationSceneUpdate,
    onExplorationTokenHUD,
    onMoveToken,
    onPreMoveToken,
    setExplorationActive,
    setExplorationOptions,
    tickExplorationRound,
} from './exploration-movement-canvas.ts';

/**
 * Exploration rounds on the canvas: a player's move past the allowance is refused
 * before it happens, a metered move records its spend, GM moves, teleports, level
 * changes and combat pass untouched, and the GM's switch and tick write the scene.
 */

/** A dotted-path read over plain flag objects, standing in for foundry.utils.getProperty. */
function readPath(source: object, path: string): FlagValue {
    let value: FlagValue = source;
    for (const part of path.split('.')) {
        if (typeof value !== 'object' || value === null || !(part in value)) return undefined;
        value = (value as { readonly [key: string]: FlagValue })[part];
    }
    return value;
}

/** A scene whose exploration flag a test sets, recording what the GM controls write. */
interface FakeScene extends ExplorationScene {
    flags: { 'wh40k-rpg': { exploration?: ExplorationState } };
    tokens: ExplorationToken[];
    writes: ExplorationState[];
}

function makeScene(state?: ExplorationState): FakeScene {
    const scene: FakeScene = {
        id: 'scene',
        name: 'Undertunnels',
        tokens: [],
        flags: { 'wh40k-rpg': state === undefined ? {} : { exploration: state } },
        writes: [],
        setFlag: async (_scope: string, _key: string, value: ExplorationState) => {
            scene.writes.push(value);
            scene.flags['wh40k-rpg'].exploration = value;
            return Promise.resolve(scene);
        },
    };
    return scene;
}

/** A token on the scene with a 6 m Full Move, recording the spends written to it. */
interface FakeToken extends ExplorationToken {
    flags: { 'wh40k-rpg': { explorationSpent?: ExplorationSpend; movementAction?: string } };
    movementAction?: string | null;
    spends: ExplorationSpend[];
}

let tokenCount = 0;
function makeToken(scene: FakeScene, options: { playerOwned?: boolean; full?: number; spent?: ExplorationSpend } = {}): FakeToken {
    tokenCount += 1;
    const token: FakeToken = {
        id: `token-${tokenCount}`,
        name: 'Ibnad',
        parent: scene,
        actor: { hasPlayerOwner: options.playerOwned ?? true, system: { movement: { full: options.full ?? 6 } } },
        flags: { 'wh40k-rpg': options.spent === undefined ? {} : { explorationSpent: options.spent } },
        spends: [],
        setFlag: async (_scope: string, _key: string, value: ExplorationSpend) => {
            token.spends.push(value);
            token.flags['wh40k-rpg'].explorationSpent = value;
            return Promise.resolve(token);
        },
    };
    return token;
}

function move(metres: number, options: { action?: string; fromLevel?: string; toLevel?: string } = {}): ExplorationMovement {
    return {
        id: 'move',
        origin: { x: 0, y: 0, level: options.fromLevel ?? 'L0' },
        destination: { x: 100, y: 0, level: options.toLevel ?? 'L0' },
        passed: { distance: metres, cost: metres, waypoints: [{ action: options.action ?? 'walk' }] },
    };
}

interface GameStub {
    i18n: { localize: (key: string) => string; format: (key: string, data?: object) => string; has: () => boolean };
    user: { isGM: boolean };
    combats: Array<{ started: boolean; scene: { id: string | null } | null }>;
}

let gameStub: GameStub;
const warned: string[] = [];
const mover = { isSelf: true };

beforeEach(() => {
    warned.length = 0;
    gameStub = {
        i18n: { localize: (key: string) => key, format: (key: string) => key, has: () => true },
        user: { isGM: false },
        combats: [],
    };
    vi.stubGlobal('foundry', { utils: { getProperty: readPath } });
    vi.stubGlobal('game', gameStub);
    vi.stubGlobal('ui', { notifications: { warn: (m: string) => warned.push(m), info: () => undefined } });
    vi.stubGlobal('CONFIG', { Token: { movement: { actions: { walk: { teleport: false }, displace: { teleport: true }, blink: { teleport: true } } } } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('onPreMoveToken', () => {
    it('allows a move within the allowance', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }));
        expect(onPreMoveToken(token, move(4))).toBe(true);
        expect(warned).toEqual([]);
    });

    it('refuses a move past what is left this round, with a notice', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }), { spent: { round: 1, metres: 4 } });
        expect(onPreMoveToken(token, move(3))).toBe(false);
        expect(warned).toEqual(['WH40K.Exploration.Refused']);
    });

    it('reads a spend from an earlier round as none', () => {
        const token = makeToken(makeScene({ active: true, round: 2, speed: 1, timer: 0 }), { spent: { round: 1, metres: 6 } });
        expect(onPreMoveToken(token, move(6))).toBe(true);
    });

    it('lets every move through while rounds are off', () => {
        const token = makeToken(makeScene({ active: false, round: 1, speed: 1, timer: 0 }), { spent: { round: 1, metres: 6 } });
        expect(onPreMoveToken(token, move(50))).toBe(true);
        expect(onPreMoveToken(makeToken(makeScene()), move(50))).toBe(true);
    });

    it('leaves the GM, teleports, level changes and unowned tokens unmetered', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const spent = { round: 1, metres: 6 };
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3, { action: 'displace' }))).toBe(true);
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3, { toLevel: 'L-1' }))).toBe(true);
        expect(onPreMoveToken(makeToken(scene, { spent, playerOwned: false }), move(3))).toBe(true);
        gameStub.user.isGM = true;
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3))).toBe(true);
    });

    it('steps aside for a started combat on the scene or a scene-less one', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const spent = { round: 1, metres: 6 };
        gameStub.combats = [{ started: false, scene: { id: 'scene' } }];
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3))).toBe(false);
        gameStub.combats = [{ started: true, scene: { id: 'elsewhere' } }];
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3))).toBe(false);
        gameStub.combats = [{ started: true, scene: { id: 'scene' } }];
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3))).toBe(true);
        gameStub.combats = [{ started: true, scene: null }];
        expect(onPreMoveToken(makeToken(scene, { spent }), move(3))).toBe(true);
    });

    it('treats the step a stair region takes inside itself as part of the level change', () => {
        const stair = { behaviors: [{ type: 'changeLevel', disabled: false }] };
        const token: FakeToken = {
            ...makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }), { spent: { round: 1, metres: 6 } }),
            regions: [stair],
            testInsideRegion: () => true,
        };
        expect(onPreMoveToken(token, move(1))).toBe(true);
        const disabled: FakeToken = { ...token, regions: [{ behaviors: [{ type: 'changeLevel', disabled: true }] }] };
        expect(onPreMoveToken(disabled, move(1))).toBe(false);
    });

    it('allows on an error rather than freezing the token', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }));
        vi.stubGlobal('game', {});
        expect(onPreMoveToken(token, move(99))).toBe(true);
    });
});

describe('onMoveToken', () => {
    it('records a metered move on the token once it lands', () => {
        const token = makeToken(makeScene({ active: true, round: 3, speed: 1, timer: 0 }), { spent: { round: 3, metres: 1 } });
        expect(onPreMoveToken(token, move(2))).toBe(true);
        expect(token.spends).toEqual([]);
        onMoveToken(token, mover);
        expect(token.spends).toEqual([{ round: 3, metres: 3 }]);
        onMoveToken(token, mover);
        expect(token.spends).toHaveLength(1);
    });

    it('meters a second move made before the first lands', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }));
        expect(onPreMoveToken(token, move(4))).toBe(true);
        expect(onPreMoveToken(token, move(3))).toBe(false);
        expect(onPreMoveToken(token, move(2))).toBe(true);
    });

    it('records nothing for another user’s move or an unmetered one', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }));
        expect(onPreMoveToken(token, move(2, { action: 'blink' }))).toBe(true);
        onMoveToken(token, mover);
        expect(onPreMoveToken(token, move(2))).toBe(true);
        onMoveToken(token, { isSelf: false });
        expect(token.spends).toEqual([]);
    });
});

describe('the GM controls', () => {
    it('switching on starts a fresh round; switching off keeps it', async () => {
        const scene = makeScene({ active: false, round: 2, speed: 1, timer: 0 });
        await setExplorationActive(scene, true);
        await setExplorationActive(scene, true);
        await setExplorationActive(scene, false);
        expect(scene.writes).toEqual([
            { active: true, round: 3, speed: 1, timer: 0 },
            { active: false, round: 3, speed: 1, timer: 0 },
        ]);
    });

    it('a tick advances an active scene’s round and leaves an inactive one alone', async () => {
        const active = makeScene({ active: true, round: 3, speed: 1, timer: 0 });
        await tickExplorationRound(active);
        expect(active.writes).toEqual([{ active: true, round: 4, speed: 1, timer: 0 }]);
        const inactive = makeScene();
        await tickExplorationRound(inactive);
        expect(inactive.writes).toEqual([]);
    });
});

describe('the movement style', () => {
    /** A token with every rate, and the style picked on its HUD. */
    const styled = (scene: FakeScene, style?: string): FakeToken => {
        const token = makeToken(scene);
        if (style !== undefined) token.flags['wh40k-rpg'].movementAction = style;
        return { ...token, actor: { hasPlayerOwner: true, system: { movement: { half: 3, full: 6, charge: 9, run: 18 } } } };
    };

    it.each([
        ['half', 3],
        ['full', 6],
        ['charge', 9],
        ['run', 18],
        [undefined, 6],
        ['disengage', 6],
    ] as const)('%s on the token allows %s m a round and no further', (style, metres) => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        expect(onPreMoveToken(styled(scene, style), move(metres))).toBe(true);
        expect(onPreMoveToken(styled(scene, style), move(metres + 1))).toBe(false);
    });

    it('is multiplied by the speed limit, and shown in the window', () => {
        const scene = makeScene({ active: true, round: 1, speed: 2, timer: 0 });
        scene.tokens.push(styled(scene, 'run'));
        expect(explorationView(scene).rows[0]).toMatchObject({ remaining: '36', allowance: '36' });
    });

    it('follows the action of the move, then Foundry’s own picker, over the HUD’s', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        expect(onPreMoveToken(styled(scene, 'half'), move(18, { action: 'run' }))).toBe(true);
        expect(onPreMoveToken({ ...styled(scene, 'half'), movementAction: 'run' }, move(18))).toBe(true);
        expect(onPreMoveToken({ ...styled(scene, 'half'), movementAction: 'walk' }, move(6))).toBe(false);
    });

    it('keeps what was moved when the style changes in the round', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const token = styled(scene, 'run');
        expect(onPreMoveToken(token, move(10))).toBe(true);
        token.flags['wh40k-rpg'].movementAction = 'half';
        expect(onPreMoveToken(token, move(1))).toBe(false);
        token.flags['wh40k-rpg'].movementAction = 'run';
        expect(onPreMoveToken(token, move(8))).toBe(true);
    });

    it('is seen to change when a token update picks or clears it', () => {
        expect(movementStyleChanged({ flags: { 'wh40k-rpg': { movementAction: 'run' } } })).toBe(true);
        expect(movementStyleChanged({ flags: { 'wh40k-rpg': { '-=movementAction': null } } })).toBe(true);
        expect(movementStyleChanged({ movementAction: 'half' })).toBe(true);
        expect(movementStyleChanged({ flags: { 'wh40k-rpg': { explorationSpent: null } } })).toBe(false);
        expect(movementStyleChanged({})).toBe(false);
    });
});

describe('the speed limit', () => {
    it.each([
        [0.5, 3],
        [1, 6],
        [2, 12],
        [3, 18],
        [4, 24],
    ] as const)('at %sx a 6 m Full Move goes %s m a round and no further', (speed, metres) => {
        const scene = makeScene({ active: true, round: 1, speed, timer: 0 });
        expect(onPreMoveToken(makeToken(scene), move(metres))).toBe(true);
        expect(onPreMoveToken(makeToken(scene), move(metres + 1))).toBe(false);
    });

    it('is written beside the round, on or off, and only when it changes', async () => {
        const scene = makeScene({ active: true, round: 3, speed: 1, timer: 0 });
        await setExplorationOptions(scene, { speed: 2 });
        await setExplorationOptions(scene, { speed: 2 });
        await tickExplorationRound(scene);
        const off = makeScene();
        await setExplorationOptions(off, { speed: 0.5 });
        expect(scene.writes).toEqual([
            { active: true, round: 3, speed: 2, timer: 0 },
            { active: true, round: 4, speed: 2, timer: 0 },
        ]);
        expect(off.writes).toEqual([{ active: false, round: 0, speed: 0.5, timer: 0 }]);
    });

    it('counts what was already moved this round, a move still landing included; a new round forgets it', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const token = makeToken(scene);
        expect(onPreMoveToken(token, move(4))).toBe(true);
        onExplorationSceneUpdate(scene, { flags: { 'wh40k-rpg': { exploration: { speed: 1 } } } });
        expect(onPreMoveToken(token, move(3))).toBe(false);
        onExplorationSceneUpdate(scene, { flags: { 'wh40k-rpg': { exploration: { round: 2 } } } });
        expect(onPreMoveToken(token, move(3))).toBe(true);
    });

    it('announces a new limit only while rounds are on', () => {
        const told: string[] = [];
        const scene = makeScene({ active: true, round: 1, speed: 3, timer: 0 });
        const change = { flags: { 'wh40k-rpg': { exploration: { speed: 3 } } } };
        vi.stubGlobal('canvas', { scene });
        vi.stubGlobal('ui', { notifications: { info: (m: string) => told.push(m) } });
        onExplorationSceneUpdate(scene, change);
        onExplorationSceneUpdate(scene, { flags: {} });
        scene.flags['wh40k-rpg'].exploration = { active: false, round: 1, speed: 3, timer: 0 };
        onExplorationSceneUpdate(scene, change);
        expect(told).toEqual(['WH40K.Exploration.SpeedChanged']);
    });

    it('announces the timer, but not each round it starts', () => {
        const told: string[] = [];
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const change = (exploration: object): void => {
            onExplorationSceneUpdate(scene, { flags: { 'wh40k-rpg': { exploration } } });
        };
        vi.stubGlobal('canvas', { scene });
        vi.stubGlobal('ui', { notifications: { info: (m: string) => told.push(m) } });
        change({ round: 1 });
        change({ timer: 0 });
        scene.flags['wh40k-rpg'].exploration = { active: true, round: 2, speed: 1, timer: 10 };
        change({ timer: 10 });
        change({ round: 2 });
        change({ active: true, round: 2 });
        scene.flags['wh40k-rpg'].exploration = { active: false, round: 2, speed: 1, timer: 10 };
        change({ active: false });
        expect(told).toEqual([
            'WH40K.Exploration.RoundStarted',
            'WH40K.Exploration.TimerOff',
            'WH40K.Exploration.TimerOn',
            'WH40K.Exploration.RoundStarted',
            'WH40K.Exploration.Ended',
        ]);
    });
});

describe('explorationView', () => {
    it('lists the player characters with what each has left this round, in name order', () => {
        const scene = makeScene({ active: true, round: 2, speed: 1, timer: 0 });
        const spent = { ...makeToken(scene, { spent: { round: 2, metres: 6 } }), name: 'Magnus' };
        const fresh = { ...makeToken(scene, { full: 7.5, spent: { round: 1, metres: 4 } }), name: 'Gus' };
        scene.tokens.push(spent, fresh, makeToken(scene, { playerOwned: false }), makeToken(scene, { full: 0 }));
        expect(explorationView(scene)).toEqual({
            sceneName: 'Undertunnels',
            active: true,
            round: 2,
            speeds: [0.5, 1, 2, 3, 4].map((value) => ({ value, isActive: value === 1 })),
            timers: [0, 5, 10, 15, 30, 60].map((value) => ({ value, isActive: value === 0 })),
            suspended: false,
            rows: [
                { id: fresh.id, name: 'Gus', remaining: '7.5', allowance: '7.5', isSpent: false },
                { id: spent.id, name: 'Magnus', remaining: '0', allowance: '6', isSpent: true },
            ],
        });
    });

    it('lists a character with several tokens once, by the token that has moved most', () => {
        const scene = makeScene({ active: true, round: 1, speed: 1, timer: 0 });
        const copy = (id: string, type: string, metres: number, actorLink: boolean): ExplorationToken => ({
            ...makeToken(scene, { spent: { round: 1, metres } }),
            actorLink,
            actor: { id, type, hasPlayerOwner: true, system: { movement: { full: 6 } } },
        });
        // The copy in play is unlinked, the ones left on other levels are linked.
        scene.tokens.push(copy('ibnad', 'dh2-character', 0, true), copy('ibnad', 'dh2-character', 4, false), copy('ibnad', 'dh2-character', 1, true));
        expect(explorationView(scene).rows).toEqual([{ id: scene.tokens[1]?.id, name: 'Ibnad', remaining: '2', allowance: '6', isSpent: false }]);

        // Unlinked tokens of one NPC are separate creatures; linked ones are the same one.
        scene.tokens.splice(0, 3, copy('servitor', 'dh2-npc', 0, false), copy('servitor', 'dh2-npc', 0, false));
        expect(explorationView(scene).rows).toHaveLength(2);
        scene.tokens.splice(0, 2, copy('servitor', 'dh2-npc', 0, true), copy('servitor', 'dh2-npc', 0, true));
        expect(explorationView(scene).rows).toHaveLength(1);
    });

    it('lists nobody while rounds are off, and says when a combat governs movement', () => {
        const scene = makeScene({ active: false, round: 2, speed: 1, timer: 0 });
        scene.tokens.push(makeToken(scene));
        expect(explorationView(scene)).toMatchObject({ active: false, rows: [], suspended: false });
        gameStub.combats = [{ started: true, scene: { id: 'scene' } }];
        expect(explorationView(scene).suspended).toBe(true);
    });
});

describe('onExplorationTokenHUD', () => {
    function hudFor(token: FakeToken): HTMLElement {
        const root = document.createElement('div');
        onExplorationTokenHUD({ object: { document: token } }, root);
        return root;
    }

    it('shows the metres left this round', () => {
        const root = hudFor(makeToken(makeScene({ active: true, round: 2, speed: 1, timer: 0 }), { spent: { round: 2, metres: 2 } }));
        const readout = root.querySelector<HTMLElement>('[data-wh40k-hook="exploration-remaining"]');
        expect(readout?.textContent).toBe('WH40K.Exploration.Remaining');
        expect(readout?.classList.contains('wh40k-rpg')).toBe(true);
    });

    it('shows nothing while rounds are off, in combat, or for an unowned token', () => {
        expect(hudFor(makeToken(makeScene())).childElementCount).toBe(0);
        expect(hudFor(makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }), { playerOwned: false })).childElementCount).toBe(0);
        gameStub.combats = [{ started: true, scene: null }];
        expect(hudFor(makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }))).childElementCount).toBe(0);
    });

    it('replaces its readout on a re-render rather than stacking', () => {
        const token = makeToken(makeScene({ active: true, round: 1, speed: 1, timer: 0 }));
        const root = hudFor(token);
        onExplorationTokenHUD({ object: { document: token } }, root);
        expect(root.querySelectorAll('[data-wh40k-hook="exploration-remaining"]')).toHaveLength(1);
    });
});
