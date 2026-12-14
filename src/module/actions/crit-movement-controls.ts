/**
 * The GM's Move button on a damage card whose Critical Effect throws the target (#767):
 * it moves the target's token the rolled distance, straight away from the attacker or
 * along the scatter roll, stopping short of the first wall in its path. Only the GM moves
 * it, once.
 */
import { t } from '../i18n/t.ts';
import { tokenFacingBearing } from '../rules/area-template.ts';
import { critMovementOffset, critMovementStop, lineOfAttack, readCritMovementButton } from '../rules/crit-movement.ts';

/** A scene token, as the move finds and places it. */
interface SceneToken {
    readonly id: string | null;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly rotation: number;
    readonly actor: { readonly uuid: string | null } | null;
    /** The token on the canvas: it tests its moves against the walls of its own level. */
    readonly object: CollisionTester | null;
}

/** Foundry's `Token#checkCollision`, the one wall test that knows the token's level and movement source. */
interface CollisionTester {
    checkCollision(destination: Point, options: { origin: Point; type: 'move'; mode: 'closest' }): unknown;
}

/** A point on the scene, in pixels. */
interface Point {
    x: number;
    y: number;
}

/** The token of the actor with `uuid` among the scene's tokens. */
function sceneTokenOf(tokens: Iterable<SceneToken>, uuid: string): SceneToken | null {
    if (uuid === '') return null;
    for (const token of tokens) {
        if (token.actor?.uuid === uuid && token.id !== null) return token;
    }
    return null;
}

/** A token's centre on a grid of `size` pixels. */
export function tokenCentre(token: Pick<SceneToken, 'x' | 'y' | 'width' | 'height'>, size: number): Point {
    return { x: token.x + (token.width * size) / 2, y: token.y + (token.height * size) / 2 };
}

/**
 * The first point a move-blocking wall stops on the path, or null when it is clear. The
 * token's own collision test is used: walls belong to a scene level, and a bare polygon
 * test with no level and no movement source finds none of them.
 */
function firstWallOn(token: SceneToken, from: Point, to: Point): Point | null {
    if (token.object === null) return null;
    const hit = token.object.checkCollision(to, { origin: from, type: 'move', mode: 'closest' });
    if (typeof hit !== 'object' || hit === null || !('x' in hit) || !('y' in hit)) return null;
    return typeof hit.x === 'number' && typeof hit.y === 'number' ? { x: hit.x, y: hit.y } : null;
}

/**
 * The card's Move button: move the thrown target's token as its Critical Effect says. The
 * line of the attack runs from the attacker's token; with none on the scene, the target is
 * thrown backwards from the way it faces.
 */
export async function critMovementFromCard(button: HTMLButtonElement): Promise<void> {
    if (!game.user.isGM) {
        ui.notifications.warn(t('WH40K.CriticalDamage.Movement.GMOnly'));
        return;
    }
    const data = readCritMovementButton(button.dataset);
    const scene = canvas.scene;
    if (data === null || scene === null) return;
    const target = sceneTokenOf(scene.tokens, data.targetUuid);
    if (target?.id == null) {
        ui.notifications.warn(t('WH40K.CriticalDamage.Movement.NoToken', { name: data.targetName }));
        return;
    }
    const size = scene.grid.size;
    const from = tokenCentre(target, size);
    const attacker = sceneTokenOf(scene.tokens, data.attackerUuid);
    const bearing = lineOfAttack(from, attacker === null ? null : tokenCentre(attacker, size), tokenFacingBearing(target.rotation));
    const offset = critMovementOffset(data, bearing, scene.grid);
    const to = { x: from.x + offset.x, y: from.y + offset.y };
    const wall = firstWallOn(target, from, to);
    const stop = critMovementStop(from, to, wall, size / 2);
    await scene.updateEmbeddedDocuments('Token', [
        { _id: target.id, x: Math.round(stop.x - (target.width * size) / 2), y: Math.round(stop.y - (target.height * size) / 2) },
    ]);
    // One move per Critical Effect: the card's button is spent.
    button.toggleAttribute('disabled', true);
    const key = wall === null ? 'WH40K.CriticalDamage.Movement.Done' : 'WH40K.CriticalDamage.Movement.Blocked';
    ui.notifications.info(t(key, { name: data.targetName, metres: String(data.metres) }));
}
