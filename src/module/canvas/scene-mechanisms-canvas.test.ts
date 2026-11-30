import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import type { MechanismScene, MechanismTile, MechanismWall } from './scene-mechanisms-canvas.ts';

const emitted: object[] = [];
vi.mock('../utils/system-socket.ts', () => ({
    emitSystemSocket: (payload: object) => emitted.push(payload),
    onSystemSocket: () => undefined,
}));
// The roll classes need Foundry's application classes at import; these tests make no roll.
vi.mock('../rolls/mechanism-test-action-data.ts', () => ({
    MECHANISM_TEST_BUCKET: 'mechanism',
    MechanismTestActionData: class {},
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

/** A dotted-path read over plain flag objects, standing in for foundry.utils.getProperty. */
function readPath(source: object, path: string): FlagValue {
    let value: FlagValue = source;
    for (const part of path.split('.')) {
        if (typeof value !== 'object' || value === null || !(part in value)) return undefined;
        value = (value as { readonly [key: string]: FlagValue })[part];
    }
    return value;
}

interface Update {
    name: string;
    updates: object[];
}

/** A collection of placeables, as a Scene's embedded collections read. */
function collection<T extends { readonly id: string }>(docs: T[]): { get: (id: string) => T | undefined; [Symbol.iterator]: () => Iterator<T> } {
    return { get: (id: string) => docs.find((doc) => doc.id === id), [Symbol.iterator]: () => docs[Symbol.iterator]() };
}

/** A fake scene, the writes it records and the sealed terminal's system flags (to unseal it). */
interface Fixture {
    scene: MechanismScene;
    log: Update[];
    terminalFlags: { [key: string]: FlagValue };
}

function makeFixture(): Fixture {
    const log: Update[] = [];
    const record = async (name: string, updates: object[]): Promise<readonly object[]> => {
        log.push({ name, updates });
        return Promise.resolve([]);
    };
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
    const terminalFlags: { [key: string]: FlagValue } = {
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
    };
    const openMenu = [{ label: 'Gate', action: 'door', target: 'crypt-gate', state: 'closed' }];
    const tiles: MechanismTile[] = [
        { id: 'terminal', x: 0, y: 0, width: 100, height: 100, flags: { 'wh40k-rpg': terminalFlags } },
        { id: 'open-terminal', x: 0, y: 0, width: 100, height: 100, flags: { 'wh40k-rpg': { cogitator: { menu: openMenu } } } },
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
            updateEmbeddedDocuments: record,
        },
    ];
    const scene: MechanismScene = {
        id: 'scene',
        walls: collection(walls),
        tiles: collection(tiles),
        lights: collection(lights),
        regions: collection(regions),
        updateEmbeddedDocuments: record,
    };
    return { scene, log, terminalFlags };
}

/** The stubbed `game`, kept so a test can change who the user is and whether a GM is on. */
interface GameStub {
    i18n: { localize: (key: string) => string; format: (key: string) => string; has: () => boolean };
    user: { isGM: boolean; character: null };
    users: { activeGM: { isSelf: boolean } | null };
    scenes: { get: (id: string) => MechanismScene | undefined };
}

let fixture: Fixture;
let gameStub: GameStub;
const notified: string[] = [];

beforeEach(() => {
    fixture = makeFixture();
    emitted.length = 0;
    notified.length = 0;
    gameStub = {
        i18n: { localize: (key: string) => key, format: (key: string) => key, has: () => true },
        user: { isGM: false, character: null },
        users: { activeGM: { isSelf: false } },
        scenes: { get: (id: string) => (id === 'scene' ? fixture.scene : undefined) },
    };
    vi.stubGlobal('CONST', { WALL_DOOR_STATES: DS, WALL_DOOR_TYPES: DOOR });
    vi.stubGlobal('foundry', { utils: { getProperty: readPath } });
    vi.stubGlobal('game', gameStub);
    vi.stubGlobal('ui', { notifications: { warn: (m: string) => notified.push(m), info: (m: string) => notified.push(m) } });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('applyDoorPass', () => {
    it('unlocks the door to closed on an unlock method', async () => {
        await expect(applyDoorPass(fixture.scene, 'gate', 0)).resolves.toBe(true);
        expect(fixture.log).toEqual([{ name: 'Wall', updates: [{ _id: 'gate', ds: DS.CLOSED }] }]);
    });

    it('forces the door open on an open method', async () => {
        await applyDoorPass(fixture.scene, 'gate', 1);
        expect(fixture.log).toEqual([{ name: 'Wall', updates: [{ _id: 'gate', ds: DS.OPEN }] }]);
    });

    it('refuses a method the door does not offer, a sealed door and a door without a mechanism', async () => {
        await expect(applyDoorPass(fixture.scene, 'gate', 7)).resolves.toBe(false);
        await expect(applyDoorPass(fixture.scene, 'vault', 0)).resolves.toBe(false);
        await expect(applyDoorPass(fixture.scene, 'plain', 0)).resolves.toBe(false);
        await expect(applyDoorPass(fixture.scene, 'missing', 0)).resolves.toBe(false);
        expect(fixture.log).toEqual([]);
    });
});

describe('cogitator seal', () => {
    it('is sealed until a pass sets the unsealed flag', async () => {
        const tile = fixture.scene.tiles.get('terminal') as MechanismTile;
        const cogitator = cogitatorMechanismOf(tile);
        expect(cogitator).not.toBeNull();
        expect(cogitator !== null && cogitatorSealed(tile, cogitator)).toBe(true);
        await expect(applyCogitatorPass(fixture.scene, 'terminal', 0)).resolves.toBe(true);
        expect(fixture.log).toEqual([{ name: 'Tile', updates: [{ '_id': 'terminal', 'flags.wh40k-rpg.cogitatorUnsealed': true }] }]);
    });

    it('refuses a pass on a method the terminal does not offer', async () => {
        await expect(applyCogitatorPass(fixture.scene, 'terminal', 3)).resolves.toBe(false);
        await expect(applyCogitatorPass(fixture.scene, 'open-terminal', 0)).resolves.toBe(false);
    });

    it('refuses commands while sealed', async () => {
        await expect(applyCogitatorCommand(fixture.scene, 'terminal', [0])).resolves.toBe(false);
        expect(fixture.log).toEqual([]);
    });
});

describe('applyCogitatorCommand', () => {
    it('sets every tagged door, skipping a tagged plain wall', async () => {
        await expect(applyCogitatorCommand(fixture.scene, 'open-terminal', [0])).resolves.toBe(true);
        expect(fixture.log).toEqual([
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
        fixture.terminalFlags['cogitatorUnsealed'] = true;
        await applyCogitatorCommand(fixture.scene, 'terminal', [2, 0]);
        await applyCogitatorCommand(fixture.scene, 'terminal', [2, 1]);
        expect(fixture.log).toEqual([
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
        fixture.terminalFlags['cogitatorUnsealed'] = true;
        await expect(applyCogitatorCommand(fixture.scene, 'terminal', [1])).resolves.toBe(false);
        await expect(applyCogitatorCommand(fixture.scene, 'terminal', [2])).resolves.toBe(false);
        await expect(applyCogitatorCommand(fixture.scene, 'terminal', [9])).resolves.toBe(false);
        expect(fixture.log).toEqual([]);
    });
});

describe('requestMechanism', () => {
    it('relays a player request to the GM', async () => {
        await expect(requestMechanism({ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 })).resolves.toBe(true);
        expect(emitted).toEqual([{ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 }]);
        expect(fixture.log).toEqual([]);
    });

    it('warns and sends nothing with no GM connected', async () => {
        gameStub.users.activeGM = null;
        await expect(requestMechanism({ type: 'mechanismDoorPass', sceneId: 'scene', wallId: 'gate', method: 0 })).resolves.toBe(false);
        expect(emitted).toEqual([]);
        expect(notified).toEqual(['WH40K.Mechanism.NoGM']);
    });

    it('makes the change directly as a GM', async () => {
        gameStub.user.isGM = true;
        await requestMechanism({ type: 'mechanismCogitatorCommand', sceneId: 'scene', tileId: 'open-terminal', path: [0] });
        expect(emitted).toEqual([]);
        expect(fixture.log).toHaveLength(1);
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
        parent: { id: 'scene', tiles: fixture.scene.tiles, grid: { size: 100 } },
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
        expect(onMechanismDoorClick(fixture.scene.walls.get('plain') as MechanismWall, 'scene')).toBe(false);
        expect(onMechanismDoorClick({ ...(fixture.scene.walls.get('gate') as MechanismWall), ds: DS.CLOSED }, 'scene')).toBe(false);
    });

    it('handles a sealed door by saying so', () => {
        expect(onMechanismDoorClick(fixture.scene.walls.get('vault') as MechanismWall, 'scene')).toBe(true);
        expect(notified).toEqual(['WH40K.Mechanism.DoorSealed']);
    });
});
