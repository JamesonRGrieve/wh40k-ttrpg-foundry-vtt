import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MechanismScene, MechanismTile, MechanismWall } from './scene-mechanisms-canvas.ts';

const emitted: object[] = [];
vi.mock('../utils/system-socket.ts', () => ({
    emitSystemSocket: (payload: object) => emitted.push(payload),
    onSystemSocket: () => undefined,
}));

const {
    applyCogitatorCommand,
    applyCogitatorPass,
    applyDoorPass,
    cogitatorSealed,
    cogitatorMechanismOf,
    onMechanismDoorClick,
    requestMechanism,
    handleMechanismRequest,
    terminalsInReach,
} = await import('./scene-mechanisms-canvas.ts');

/**
 * Scene mechanisms on the canvas: the GM-side writes a door pass and a cogitator command
 * make, checked against the flags the map author wrote, and the player's relay.
 */

const DS = { CLOSED: 0, OPEN: 1, LOCKED: 2 };
const DOOR = { NONE: 0, DOOR: 1 };

function getProperty(object: object, path: string): unknown {
    let value: unknown = object;
    for (const part of path.split('.')) {
        if (typeof value !== 'object' || value === null) return undefined;
        value = (value as Record<string, unknown>)[part];
    }
    return value;
}

interface Update {
    name: string;
    updates: object[];
}

function collection<T extends { id: string }>(docs: T[]): MechanismScene['walls'] & Iterable<T> {
    return Object.assign([...docs], { get: (id: string) => docs.find((doc) => doc.id === id) }) as unknown as MechanismScene['walls'] & Iterable<T>;
}

function makeScene(): { scene: MechanismScene; writes: Update[] } {
    const writes: Update[] = [];
    const walls: MechanismWall[] = [
        {
            id: 'gate',
            door: DOOR.DOOR,
            ds: DS.LOCKED,
            flags: {
                'wh40k-rpg': {
                    tag: 'crypt-gate',
                    door: {
                        condition: 'damaged',
                        lock: 'jammed',
                        methods: [
                            { test: 'skill', key: 'techUse', modifier: -10, result: 'unlock' },
                            { test: 'characteristic', key: 'strength', modifier: -20, result: 'open' },
                        ],
                    },
                },
            },
        },
        { id: 'vault', door: DOOR.DOOR, ds: DS.LOCKED, flags: { 'wh40k-rpg': { tag: 'crypt-gate', door: { lock: 'sealed' } } } },
        { id: 'plain', door: DOOR.DOOR, ds: DS.LOCKED, flags: {} },
        { id: 'wall', door: DOOR.NONE, ds: DS.CLOSED, flags: { 'wh40k-rpg': { tag: 'crypt-gate' } } },
    ];
    const tiles: MechanismTile[] = [
        {
            id: 'terminal',
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            flags: {
                'wh40k-rpg': {
                    cogitator: {
                        title: 'Ossuary Cogitator',
                        lock: 'locked',
                        methods: [{ test: 'skill', key: 'techUse', modifier: -20, result: 'unlock' }],
                        menu: [
                            { label: 'Open gate', action: 'door', target: 'crypt-gate', state: 'open' },
                            { label: 'Records', action: 'records', records: ['Item.a'] },
                            {
                                label: 'Maintenance',
                                action: 'menu',
                                menu: [
                                    { label: 'Lumens off', action: 'light', target: 'lumens', state: 'off' },
                                    { label: 'Wake', action: 'region', target: 'wake', state: 'on' },
                                ],
                            },
                        ],
                    },
                },
            },
        },
        { id: 'open-terminal', x: 0, y: 0, width: 100, height: 100, flags: { 'wh40k-rpg': { cogitator: { menu: [{ label: 'Gate', action: 'door', target: 'crypt-gate', state: 'closed' }] } } } },
    ];
    const lights = [
        { id: 'l1', hidden: false, flags: { 'wh40k-rpg': { tag: 'lumens' } } },
        { id: 'l2', hidden: false, flags: {} },
    ];
    const regions = [
        {
            id: 'r1',
            flags: { 'wh40k-rpg': { tag: 'wake' } },
            behaviors: [
                { id: 'b1', disabled: true },
                { id: 'b2', disabled: true },
            ],
            updateEmbeddedDocuments: async (name: string, updates: object[]): Promise<void> => {
                writes.push({ name, updates });
                return Promise.resolve();
            },
        },
    ];
    const scene = {
        id: 'scene',
        walls: collection(walls),
        tiles: collection(tiles),
        lights: collection(lights),
        regions: collection(regions),
        updateEmbeddedDocuments: async (name: string, updates: object[]): Promise<void> => {
            writes.push({ name, updates });
            return Promise.resolve();
        },
    } as unknown as MechanismScene;
    return { scene, writes };
}

/** Mark the sealed terminal as passed, as a GM's write of its flag would. */
function unseal(target: MechanismScene): void {
    const tile = target.tiles.get('terminal') as unknown as { flags: { 'wh40k-rpg': Record<string, unknown> } };
    tile.flags['wh40k-rpg']['cogitatorUnsealed'] = true;
}

let scene: MechanismScene;
let writes: Update[];
const notified: string[] = [];

beforeEach(() => {
    ({ scene, writes } = makeScene());
    emitted.length = 0;
    notified.length = 0;
    vi.stubGlobal('CONST', { WALL_DOOR_STATES: DS, WALL_DOOR_TYPES: DOOR });
    vi.stubGlobal('foundry', { utils: { getProperty } });
    vi.stubGlobal('game', {
        i18n: { localize: (key: string) => key, format: (key: string) => key, has: () => true },
        user: { isGM: false, character: null },
        users: { activeGM: { isSelf: false } },
        scenes: { get: (id: string) => (id === 'scene' ? scene : undefined) },
    });
    vi.stubGlobal('ui', { notifications: { warn: (m: string) => notified.push(m), info: (m: string) => notified.push(m) } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('applyDoorPass', () => {
    it('unlocks the door to closed on an unlock method', async () => {
        await expect(applyDoorPass(scene, 'gate', 0)).resolves.toBe(true);
        expect(writes).toEqual([{ name: 'Wall', updates: [{ _id: 'gate', ds: DS.CLOSED }] }]);
    });

    it('forces the door open on an open method', async () => {
        await applyDoorPass(scene, 'gate', 1);
        expect(writes).toEqual([{ name: 'Wall', updates: [{ _id: 'gate', ds: DS.OPEN }] }]);
    });

    it('refuses a method the door does not offer, a sealed door and a door without a mechanism', async () => {
        await expect(applyDoorPass(scene, 'gate', 7)).resolves.toBe(false);
        await expect(applyDoorPass(scene, 'vault', 0)).resolves.toBe(false);
        await expect(applyDoorPass(scene, 'plain', 0)).resolves.toBe(false);
        await expect(applyDoorPass(scene, 'missing', 0)).resolves.toBe(false);
        expect(writes).toEqual([]);
    });
});

describe('cogitator seal', () => {
    it('is sealed until a pass sets the unsealed flag', async () => {
        const tile = scene.tiles.get('terminal') as MechanismTile;
        const cogitator = cogitatorMechanismOf(tile);
        if (cogitator === null) throw new Error('the terminal carries a cogitator');
        expect(cogitatorSealed(tile, cogitator)).toBe(true);
        await expect(applyCogitatorPass(scene, 'terminal', 0)).resolves.toBe(true);
        expect(writes).toEqual([{ name: 'Tile', updates: [{ _id: 'terminal', 'flags.wh40k-rpg.cogitatorUnsealed': true }] }]);
    });

    it('refuses a pass on a method the terminal does not offer', async () => {
        await expect(applyCogitatorPass(scene, 'terminal', 3)).resolves.toBe(false);
        await expect(applyCogitatorPass(scene, 'open-terminal', 0)).resolves.toBe(false);
    });

    it('refuses commands while sealed', async () => {
        await expect(applyCogitatorCommand(scene, 'terminal', [0])).resolves.toBe(false);
        expect(writes).toEqual([]);
    });
});

describe('applyCogitatorCommand', () => {
    it('sets every tagged door, skipping a tagged plain wall', async () => {
        await expect(applyCogitatorCommand(scene, 'open-terminal', [0])).resolves.toBe(true);
        expect(writes).toEqual([
            {
                name: 'Wall',
                updates: [
                    { _id: 'gate', ds: DS.CLOSED },
                    { _id: 'vault', ds: DS.CLOSED },
                ],
            },
        ]);
    });

    it('runs a submenu entry once the terminal is unsealed', async () => {
        unseal(scene);
        await applyCogitatorCommand(scene, 'terminal', [2, 0]);
        await applyCogitatorCommand(scene, 'terminal', [2, 1]);
        expect(writes).toEqual([
            { name: 'AmbientLight', updates: [{ _id: 'l1', hidden: true }] },
            {
                name: 'RegionBehavior',
                updates: [
                    { _id: 'b1', disabled: false },
                    { _id: 'b2', disabled: false },
                ],
            },
        ]);
    });

    it('does nothing for a records entry, a submenu or a path off the menu', async () => {
        unseal(scene);
        await expect(applyCogitatorCommand(scene, 'terminal', [1])).resolves.toBe(false);
        await expect(applyCogitatorCommand(scene, 'terminal', [2])).resolves.toBe(false);
        await expect(applyCogitatorCommand(scene, 'terminal', [9])).resolves.toBe(false);
        expect(writes).toEqual([]);
    });
});

describe('requestMechanism', () => {
    it('relays a player request to the GM', async () => {
        await expect(requestMechanism({ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 })).resolves.toBe(true);
        expect(emitted).toEqual([{ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 }]);
        expect(writes).toEqual([]);
    });

    it('warns and sends nothing with no GM connected', async () => {
        (game as unknown as { users: { activeGM: null } }).users.activeGM = null;
        await expect(requestMechanism({ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 })).resolves.toBe(false);
        expect(emitted).toEqual([]);
        expect(notified).toEqual(['WH40K.Mechanism.NoGM']);
    });

    it('makes the change directly as a GM', async () => {
        (game as unknown as { user: { isGM: boolean } }).user.isGM = true;
        await requestMechanism({ type: 'mechanismCogitatorCommand', sceneId: 'scene', tileId: 'open-terminal', path: [0] });
        expect(emitted).toEqual([]);
        expect(writes).toHaveLength(1);
    });

    it('drops a request for a scene that is gone', async () => {
        await expect(handleMechanismRequest({ type: 'mechanismDoorPass', sceneId: 'other', wallId: 'gate', method: 0 })).resolves.toBe(false);
    });
});

describe('terminalsInReach', () => {
    const tokenAt = (x: number, y: number): Parameters<typeof terminalsInReach>[0] => ({
        x,
        y,
        width: 1,
        height: 1,
        parent: { id: 'scene', tiles: scene.tiles, grid: { size: 100 } },
    });

    it('lists each terminal the token stands within reach of, with its title', () => {
        expect(terminalsInReach(tokenAt(100, 0))).toEqual([
            { tileId: 'terminal', title: 'Ossuary Cogitator' },
            { tileId: 'open-terminal', title: '' },
        ]);
    });

    it('lists none beyond reach or off a scene', () => {
        expect(terminalsInReach(tokenAt(300, 0))).toEqual([]);
        expect(terminalsInReach({ ...tokenAt(100, 0), parent: null })).toEqual([]);
    });
});

describe('onMechanismDoorClick', () => {
    it('leaves a door without a mechanism, or not locked, to Foundry', () => {
        expect(onMechanismDoorClick(scene.walls.get('plain') as MechanismWall, 'scene')).toBe(false);
        expect(onMechanismDoorClick({ ...(scene.walls.get('gate') as MechanismWall), ds: DS.CLOSED }, 'scene')).toBe(false);
    });

    it('handles a sealed door by saying so', () => {
        expect(onMechanismDoorClick(scene.walls.get('vault') as MechanismWall, 'scene')).toBe(true);
        expect(notified).toEqual(['WH40K.Mechanism.DoorSealed']);
    });
});
