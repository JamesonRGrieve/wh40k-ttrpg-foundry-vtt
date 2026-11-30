/**
 * @file Scene mechanisms on the canvas: a locked door that takes a test to open, and a
 * cogitator whose menu acts on the scene. The flags and the decisions are in
 * `rules/scene-mechanisms.ts`; this module reads the scene and writes the changes.
 *
 * A player may not update walls, lights, regions or tiles, so every change goes to the
 * active GM over the system socket. The GM re-reads the mechanism from the scene and
 * acts only on what its flags allow (a method the door offers, an entry the terminal's
 * menu holds), so a request can never do more than the map author wired.
 */
import { SYSTEM_ID } from '../constants.ts';
import { formatTestLabel, skillLabel } from '../data/shared/skill-definitions.ts';
import { characteristicLabel } from '../helpers/characteristic-labels.ts';
import { t } from '../i18n/t.ts';
import type { SkillRollOptions } from '../rolls/action-data.ts';
import { MECHANISM_TEST_BUCKET, MechanismTestActionData } from '../rolls/mechanism-test-action-data.ts';
import { promptItemChoice } from '../rolls/skill-use-picker.ts';
import {
    behaviourDisabledAfter,
    type CogitatorMechanism,
    type CogitatorSceneEntry,
    type DoorMechanism,
    type DoorState,
    doorStateAfterPass,
    entryAt,
    type FlagValue,
    lightHiddenAfter,
    type MechanismLock,
    type MechanismMethod,
    offeredMethods,
    parseCogitatorMechanism,
    parseDoorMechanism,
    type PixelRect,
    withinReach,
} from '../rules/scene-mechanisms.ts';
import { emitSystemSocket, onSystemSocket, type SystemSocketMessage } from '../utils/system-socket.ts';

/** The flag naming an object for a cogitator entry. */
export const MECHANISM_TAG_FLAG = 'tag';
/** The flag holding a door's mechanism. */
export const DOOR_MECHANISM_FLAG = 'door';
/** The flag holding a cogitator's mechanism. */
export const COGITATOR_MECHANISM_FLAG = 'cogitator';
/** The flag a cogitator Tile gets once its seal is passed; the authored lock stays as written. */
export const COGITATOR_UNSEALED_FLAG = 'cogitatorUnsealed';

/* -------------------------------------------- */
/*  Scene surface                               */
/* -------------------------------------------- */

/** A placeable document the mechanisms read. */
interface FlaggedDoc {
    readonly id: string;
    readonly flags: object;
}

/** A wall, as a door. */
export interface MechanismWall extends FlaggedDoc {
    readonly door: number;
    readonly ds: number;
}

interface MechanismLight extends FlaggedDoc {
    readonly hidden: boolean;
}

interface MechanismBehaviour {
    readonly id: string;
    readonly disabled: boolean;
}

interface MechanismRegion extends FlaggedDoc {
    readonly behaviors: Iterable<MechanismBehaviour>;
    updateEmbeddedDocuments: (name: 'RegionBehavior', updates: object[]) => Promise<readonly object[] | undefined>;
}

/** A tile, as a cogitator terminal. */
export interface MechanismTile extends FlaggedDoc {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

interface DocCollection<T> extends Iterable<T> {
    get: (id: string) => T | undefined;
}

/** The slice of a Scene the mechanisms read and write. */
export interface MechanismScene {
    readonly id: string;
    readonly walls: DocCollection<MechanismWall>;
    readonly lights: DocCollection<MechanismLight>;
    readonly regions: DocCollection<MechanismRegion>;
    readonly tiles: DocCollection<MechanismTile>;
    updateEmbeddedDocuments: (name: 'Wall' | 'AmbientLight' | 'Tile', updates: object[]) => Promise<readonly object[] | undefined>;
}

/** A system flag's value, as the map author wrote it; the rules module parses it. */
function systemFlag(doc: FlaggedDoc, key: string): FlagValue {
    // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.utils.getProperty returns unknown; a flag holds JSON, which FlagValue covers
    return foundry.utils.getProperty(doc.flags, `${SYSTEM_ID}.${key}`) as FlagValue;
}

/** The door mechanism a wall carries, or null. */
export function doorMechanismOf(wall: FlaggedDoc): DoorMechanism | null {
    return parseDoorMechanism(systemFlag(wall, DOOR_MECHANISM_FLAG));
}

/** The cogitator mechanism a tile carries, or null. */
export function cogitatorMechanismOf(tile: FlaggedDoc): CogitatorMechanism | null {
    return parseCogitatorMechanism(systemFlag(tile, COGITATOR_MECHANISM_FLAG));
}

/** Whether a cogitator still holds its seal: it has a lock and no one has passed it. */
export function cogitatorSealed(tile: FlaggedDoc, cogitator: CogitatorMechanism): boolean {
    return cogitator.lock !== null && systemFlag(tile, COGITATOR_UNSEALED_FLAG) !== true;
}

/** The slice of a token the reach check reads. */
export interface CogitatorHudToken {
    readonly x: number;
    readonly y: number;
    /** Footprint in grid squares. */
    readonly width: number;
    readonly height: number;
    readonly parent: { readonly id: string | null; readonly tiles: Iterable<MechanismTile>; readonly grid: { readonly size: number } } | null;
}

/** A terminal within reach of a token, with the title its button shows. */
export interface ReachableTerminal {
    readonly tileId: string;
    readonly title: string;
}

/** The cogitator terminals on the token's scene that the token is within reach of. */
export function terminalsInReach(token: CogitatorHudToken): ReachableTerminal[] {
    const scene = token.parent;
    if (scene === null) return [];
    const grid = scene.grid.size;
    const footprint: PixelRect = { x: token.x, y: token.y, width: token.width * grid, height: token.height * grid };
    const reachable: ReachableTerminal[] = [];
    for (const tile of scene.tiles) {
        const cogitator = cogitatorMechanismOf(tile);
        if (cogitator !== null && withinReach(footprint, tile, cogitator.reach, grid)) reachable.push({ tileId: tile.id, title: cogitator.title });
    }
    return reachable;
}

function tagged<T extends FlaggedDoc>(docs: Iterable<T>, tag: string): T[] {
    return Array.from(docs).filter((doc) => systemFlag(doc, MECHANISM_TAG_FLAG) === tag);
}

function sceneById(sceneId: string): MechanismScene | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: game.scenes.get returns Foundry's Scene; the mechanisms read the MechanismScene slice of it
    return (game.scenes.get(sceneId) ?? null) as unknown as MechanismScene | null;
}

/** The wall's door state as Foundry stores it. */
function doorStateValue(state: DoorState): number {
    const states = CONST.WALL_DOOR_STATES;
    if (state === 'open') return states.OPEN;
    if (state === 'locked') return states.LOCKED;
    return states.CLOSED;
}

/* -------------------------------------------- */
/*  Changes (run by the GM)                     */
/* -------------------------------------------- */

/** Set every tagged door wall to a state. */
async function setDoors(scene: MechanismScene, tag: string, state: DoorState): Promise<void> {
    const updates = tagged(scene.walls, tag)
        .filter((wall) => wall.door !== CONST.WALL_DOOR_TYPES.NONE)
        .map((wall) => ({ _id: wall.id, ds: doorStateValue(state) }));
    if (updates.length > 0) await scene.updateEmbeddedDocuments('Wall', updates);
}

/** Apply one cogitator entry that acts on the scene. */
export async function applySceneEntry(scene: MechanismScene, entry: CogitatorSceneEntry): Promise<void> {
    if (entry.action === 'door') {
        await setDoors(scene, entry.target, entry.state);
        return;
    }
    if (entry.action === 'light') {
        const updates = tagged(scene.lights, entry.target).map((light) => ({ _id: light.id, hidden: lightHiddenAfter(entry.state, light.hidden) }));
        if (updates.length > 0) await scene.updateEmbeddedDocuments('AmbientLight', updates);
        return;
    }
    for (const region of tagged(scene.regions, entry.target)) {
        const updates = Array.from(region.behaviors).map((behaviour) => ({
            _id: behaviour.id,
            disabled: behaviourDisabledAfter(entry.state, behaviour.disabled),
        }));
        // eslint-disable-next-line no-await-in-loop -- sequential: one update per region
        if (updates.length > 0) await region.updateEmbeddedDocuments('RegionBehavior', updates);
    }
}

/** A player's pass on a door's method: open or unlock it, if the door offers that method. */
export async function applyDoorPass(scene: MechanismScene, wallId: string, methodIndex: number): Promise<boolean> {
    const wall = scene.walls.get(wallId);
    if (wall?.ds !== CONST.WALL_DOOR_STATES.LOCKED) return false;
    const door = doorMechanismOf(wall);
    const method = door === null ? undefined : offeredMethods(door.lock, door.methods).at(methodIndex);
    if (method === undefined) return false;
    await scene.updateEmbeddedDocuments('Wall', [{ _id: wall.id, ds: doorStateValue(doorStateAfterPass(method.result)) }]);
    return true;
}

/** A player's pass on a cogitator's seal: unseal it, if the terminal offers that method. */
export async function applyCogitatorPass(scene: MechanismScene, tileId: string, methodIndex: number): Promise<boolean> {
    const tile = scene.tiles.get(tileId);
    const cogitator = tile === undefined ? null : cogitatorMechanismOf(tile);
    if (tile === undefined || cogitator === null || offeredMethods(cogitator.lock, cogitator.methods).at(methodIndex) === undefined) return false;
    await scene.updateEmbeddedDocuments('Tile', [{ _id: tile.id, [`flags.${SYSTEM_ID}.${COGITATOR_UNSEALED_FLAG}`]: true }]);
    return true;
}

/** A cogitator command: run the scene entry at a menu path, if the terminal is open and holds it. */
export async function applyCogitatorCommand(scene: MechanismScene, tileId: string, path: readonly number[]): Promise<boolean> {
    const tile = scene.tiles.get(tileId);
    const cogitator = tile === undefined ? null : cogitatorMechanismOf(tile);
    if (tile === undefined || cogitator === null || cogitatorSealed(tile, cogitator)) return false;
    const entry = entryAt(cogitator.menu, path);
    if (entry === null || entry.action === 'menu' || entry.action === 'records') return false;
    await applySceneEntry(scene, entry);
    return true;
}

/* -------------------------------------------- */
/*  Relay                                       */
/* -------------------------------------------- */

/** A mechanism change a player asks the GM to make. */
export type MechanismRequest =
    | { readonly type: 'mechanismDoorPass'; readonly sceneId: string; readonly wallId: string; readonly method: number }
    | { readonly type: 'mechanismCogitatorPass'; readonly sceneId: string; readonly tileId: string; readonly method: number }
    | { readonly type: 'mechanismCogitatorCommand'; readonly sceneId: string; readonly tileId: string; readonly path: readonly number[] };

const REQUEST_TYPES: ReadonlySet<string> = new Set(['mechanismDoorPass', 'mechanismCogitatorPass', 'mechanismCogitatorCommand']);

function isMechanismRequest(message: SystemSocketMessage): message is MechanismRequest {
    return REQUEST_TYPES.has(message.type);
}

/** Carry out a request on its scene (the GM's side). */
export async function handleMechanismRequest(request: MechanismRequest): Promise<boolean> {
    const scene = sceneById(request.sceneId);
    if (scene === null) return false;
    if (request.type === 'mechanismDoorPass') return applyDoorPass(scene, request.wallId, request.method);
    if (request.type === 'mechanismCogitatorPass') return applyCogitatorPass(scene, request.tileId, request.method);
    return applyCogitatorCommand(scene, request.tileId, request.path);
}

/**
 * Make a mechanism change: directly as a GM, else through the active GM. False, after a
 * warning, when no GM is connected to make it.
 */
export async function requestMechanism(request: MechanismRequest): Promise<boolean> {
    if (game.user.isGM) return handleMechanismRequest(request);
    if (game.users.activeGM === null) {
        ui.notifications.warn(t('WH40K.Mechanism.NoGM'));
        return false;
    }
    emitSystemSocket(request);
    return true;
}

/** Listen for relayed mechanism requests, as the active GM. */
export function registerMechanismSocket(): void {
    onSystemSocket((message) => {
        if (!isMechanismRequest(message) || game.users.activeGM?.isSelf !== true) return;
        void handleMechanismRequest(message);
    });
}

/* -------------------------------------------- */
/*  Attempts                                    */
/* -------------------------------------------- */

/** A method as a player reads it: "Tech-Use -10: unlock". */
export function methodLabel(method: MechanismMethod): string {
    const tested = method.test === 'skill' ? skillLabel(method.key) : characteristicLabel(method.key);
    return t('WH40K.Mechanism.MethodLabel', { test: formatTestLabel(tested, method.modifier), result: t(`WH40K.Mechanism.Result.${method.result}`) });
}

/** The lock's description: "Locked", "Jammed", "Sealed". */
export function lockLabel(lock: MechanismLock): string {
    return t(`WH40K.Mechanism.Lock.${lock}`);
}

/** An actor that can make a mechanism's test. */
interface MechanismTester {
    rollSkill: (skill: string, speciality: undefined, options: SkillRollOptions) => void;
    rollCharacteristicTest: (
        characteristic: string,
        options: { label: string; instance: MechanismTestActionData; sourcedModifiers: NonNullable<SkillRollOptions['sourcedModifiers']> },
    ) => void;
}

/** Whether an actor has both test entry points (a character or an NPC; a vehicle has no skills). */
function isMechanismTester(actor: object | null): actor is MechanismTester {
    return (
        actor !== null &&
        'rollSkill' in actor &&
        typeof actor.rollSkill === 'function' &&
        'rollCharacteristicTest' in actor &&
        typeof actor.rollCharacteristicTest === 'function'
    );
}

/** Who tries a mechanism: the user's controlled token's actor, else their character. */
function mechanismTester(): MechanismTester | null {
    const actor: object | null = canvas.tokens?.controlled.at(0)?.actor ?? game.user.character;
    return isMechanismTester(actor) ? actor : null;
}

/**
 * Roll a method's test for the user's character, titled after the mechanism, with the
 * method's modifier as a sourced row; `onPass` acts on a pass.
 */
export function attemptMethod(method: MechanismMethod, source: string, onPass: () => Promise<void>, passText: string): boolean {
    const tester = mechanismTester();
    if (tester === null) {
        ui.notifications.warn(t('WH40K.Mechanism.NoTester'));
        return false;
    }
    const label = t('WH40K.Mechanism.TestLabel', { source, method: methodLabel(method) });
    const instance = new MechanismTestActionData(onPass, passText);
    const sourcedModifiers = {
        bucket: MECHANISM_TEST_BUCKET,
        components: [{ key: MECHANISM_TEST_BUCKET, label: t('WH40K.Mechanism.Difficulty'), value: method.modifier, source }],
    };
    if (method.test === 'skill') tester.rollSkill(method.key, undefined, { label, instance, sourcedModifiers });
    else tester.rollCharacteristicTest(method.key, { label, instance, sourcedModifiers });
    return true;
}

/** Offer a player the methods a lock takes and roll the one they pick. */
async function chooseAndAttempt(
    methods: readonly MechanismMethod[],
    title: string,
    hint: string,
    attempt: (method: MechanismMethod, index: number) => void,
): Promise<void> {
    const choices = methods.map((offered, position) => ({ id: String(position), name: methodLabel(offered) }));
    const picked = await promptItemChoice(choices, title, hint);
    if (picked === null) return;
    const pickedIndex = Number(picked.id);
    const pickedMethod = methods.at(pickedIndex);
    if (pickedMethod !== undefined) attempt(pickedMethod, pickedIndex);
}

/**
 * A click on a door: when it is a locked door with a mechanism, offer its methods and
 * return true (the click is handled); otherwise false, and Foundry handles the click.
 */
export function onMechanismDoorClick(wall: MechanismWall, sceneId: string): boolean {
    if (wall.ds !== CONST.WALL_DOOR_STATES.LOCKED) return false;
    const door = doorMechanismOf(wall);
    if (door === null) return false;
    const methods = offeredMethods(door.lock, door.methods);
    const source = t('WH40K.Mechanism.Door');
    const condition = t(`WH40K.Mechanism.Condition.${door.condition}`);
    if (methods.length === 0) {
        ui.notifications.info(t('WH40K.Mechanism.DoorSealed', { condition }));
        return true;
    }
    const hint = t('WH40K.Mechanism.DoorHint', { condition, lock: lockLabel(door.lock) });
    void chooseAndAttempt(methods, source, hint, (method, index) => {
        attemptMethod(
            method,
            source,
            async () => {
                await requestMechanism({ type: 'mechanismDoorPass', sceneId, wallId: wall.id, method: index });
            },
            t(method.result === 'open' ? 'WH40K.Mechanism.DoorForced' : 'WH40K.Mechanism.DoorUnlocked'),
        );
    });
    return true;
}

/** Offer a cogitator's seal methods; a pass unseals the terminal and runs `onUnsealed`. */
export function attemptCogitatorSeal(sceneId: string, tileId: string, cogitator: CogitatorMechanism, onUnsealed: () => void): void {
    const methods = offeredMethods(cogitator.lock, cogitator.methods);
    const source = cogitator.title === '' ? t('WH40K.Cogitator.Title') : cogitator.title;
    const lock = cogitator.lock;
    if (methods.length === 0 || lock === null) {
        ui.notifications.info(t('WH40K.Mechanism.CogitatorSealed'));
        return;
    }
    void chooseAndAttempt(methods, source, t('WH40K.Mechanism.CogitatorHint', { lock: lockLabel(lock) }), (method, index) => {
        attemptMethod(
            method,
            source,
            async () => {
                if (await requestMechanism({ type: 'mechanismCogitatorPass', sceneId, tileId, method: index })) onUnsealed();
            },
            t('WH40K.Mechanism.CogitatorUnsealed'),
        );
    });
}

/* -------------------------------------------- */
/*  Door control                                */
/* -------------------------------------------- */

/**
 * Route a left-click on a door through the mechanisms first. Installs a subclass of the
 * configured door control (Foundry's sanctioned extension point), so a locked door with
 * a mechanism offers its tests and every other door clicks as Foundry has it.
 */
export function registerMechanismDoorControl(): void {
    const Base = CONFIG.Canvas.doorControlClass;
    class MechanismDoorControl extends Base {
        /** The pointer listener ignores the handler's result, so this override returns nothing. */
        protected override _onMouseDown(event: PIXI.FederatedEvent<PointerEvent>): void {
            const wall = this.wall.document;
            // The left button, read off the pointer event (the federated wrapper's type does not carry it).
            // eslint-disable-next-line no-restricted-syntax -- boundary: WallDocument is Foundry's document; the mechanisms read the MechanismWall slice of it
            if (event.nativeEvent.button === 0 && wall.parent !== null && onMechanismDoorClick(wall as unknown as MechanismWall, wall.parent.id ?? '')) {
                event.stopPropagation();
                return;
            }
            void super._onMouseDown(event);
        }
    }
    Object.defineProperty(MechanismDoorControl, 'name', { value: 'MechanismDoorControl' });
    CONFIG.Canvas.doorControlClass = MechanismDoorControl;
}
