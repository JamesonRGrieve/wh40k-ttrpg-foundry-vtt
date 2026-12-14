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

/** The first point a move-blocking wall stops on the path, or null when it is clear. */
function firstWallOn(from: Point, to: Point): Point | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.Canvas.polygonBackends is Foundry's untyped runtime canvas registry, absent from fvtt-types here.
    const backend = (CONFIG as unknown as { Canvas?: { polygonBackends?: { move?: { testCollision?: (o: Point, d: Point, opts: object) => unknown } } } })
        .Canvas?.polygonBackends?.move;
    if (typeof backend?.testCollision !== 'function') return null;
    const hit = backend.testCollision(from, to, { type: 'move', mode: 'closest' });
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
    if (target === null || target.id === null) {
        ui.notifications.warn(t('WH40K.CriticalDamage.Movement.NoToken', { name: data.targetName }));
        return;
    }
    const size = scene.grid.size;
    const from = tokenCentre(target, size);
    const attacker = sceneTokenOf(scene.tokens, data.attackerUuid);
    const bearing = lineOfAttack(from, attacker === null ? null : tokenCentre(attacker, size), tokenFacingBearing(target.rotation));
    const offset = critMovementOffset(data, bearing, scene.grid);
    const to = { x: from.x + offset.x, y: from.y + offset.y };
    const wall = firstWallOn(from, to);
    const stop = critMovementStop(from, to, wall, size / 2);
    await scene.updateEmbeddedDocuments('Token', [{ _id: target.id, x: Math.round(stop.x - (target.width * size) / 2), y: Math.round(stop.y - (target.height * size) / 2) }]);
    // One move per Critical Effect: the card's button is spent.
    button.toggleAttribute('disabled', true);
    const key = wall === null ? 'WH40K.CriticalDamage.Movement.Done' : 'WH40K.CriticalDamage.Movement.Blocked';
    ui.notifications.info(t(key, { name: data.targetName, metres: String(data.metres) }));
}
