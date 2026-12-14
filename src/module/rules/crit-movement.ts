/**
 * Critical Damage rows that move the struck creature (#767): "flung 1d5 metres away in a
 * random direction using the Scatter Diagram", "thrown 1d10 metres directly away from the
 * attack", "runs off 2d10 metres in a random direction". The row's pack document carries
 * the movement as data (`effects.<n>.movement`); this module reads it, rolls it and works
 * out where the token goes. The GM confirms the move on the damage card.
 *
 * Pure: the caller rolls the distance dice, and the scene geometry comes in as numbers.
 */
import { scatterOffset } from './area-template.ts';
import { rollScatterDirection, type ScatterDirection, type ScatterRng } from './scatter.ts';

/** How a row moves the creature: straight away from the attack, or along a scatter roll. */
export const CRIT_MOVEMENT_DIRECTIONS = ['away', 'scatter'] as const;
type CritMovementDirection = (typeof CRIT_MOVEMENT_DIRECTIONS)[number];

/** A row's movement, as its pack document authors it. */
export interface CritMovement {
    /** The distance in metres, as dice or a whole number ("1d5", "2d10"). */
    readonly formula: string;
    readonly direction: CritMovementDirection;
}

/** A rolled movement: how far, which way, and the scatter roll for a random direction. */
interface RolledCritMovement {
    readonly metres: number;
    readonly direction: CritMovementDirection;
    /** The scatter diagram roll (1–10) for a random direction; 0 when the move is straight away. */
    readonly scatter: ScatterDirection | 0;
}

function isCritMovementDirection(value: string): value is CritMovementDirection {
    return value === 'away' || value === 'scatter';
}

/** A row's movement from its stored field; null when the row moves nothing. */
export function critMovementFrom(raw: object | null | undefined): CritMovement | null {
    if (raw === null || raw === undefined) return null;
    const formula = 'formula' in raw && typeof raw.formula === 'string' ? raw.formula.trim() : '';
    const direction = 'direction' in raw && typeof raw.direction === 'string' ? raw.direction : '';
    if (formula === '' || !isCritMovementDirection(direction)) return null;
    return { formula, direction };
}

/** The movement once its distance is rolled; a random direction rolls the scatter diagram. */
export function rollCritMovement(movement: CritMovement, metres: number, rng: ScatterRng = Math.random): RolledCritMovement {
    const distance = Number.isFinite(metres) ? Math.max(0, Math.trunc(metres)) : 0;
    return { metres: distance, direction: movement.direction, scatter: movement.direction === 'scatter' ? rollScatterDirection(rng) : 0 };
}

/** The card's button carries a rolled movement in these attributes. */
export interface CritMovementButtonData extends RolledCritMovement {
    readonly targetUuid: string;
    readonly targetName: string;
    /** The attacker, whose position gives the line of the attack; '' when unknown. */
    readonly attackerUuid: string;
}

/** A rolled movement read back from the button's dataset; null when it is incomplete. */
export function readCritMovementButton(dataset: DOMStringMap): CritMovementButtonData | null {
    const targetUuid = dataset['targetUuid'] ?? '';
    const direction = dataset['direction'] ?? '';
    const metres = Number.parseInt(dataset['metres'] ?? '', 10);
    const scatter = Number.parseInt(dataset['scatter'] ?? '0', 10);
    if (targetUuid === '' || !isCritMovementDirection(direction) || !Number.isFinite(metres)) return null;
    const scatterRoll: ScatterDirection | 0 = direction === 'scatter' && scatter >= 1 && scatter <= 10 ? (scatter as ScatterDirection) : 0;
    if (direction === 'scatter' && scatterRoll === 0) return null;
    return { targetUuid, targetName: dataset['targetName'] ?? '', attackerUuid: dataset['attackerUuid'] ?? '', metres, direction, scatter: scatterRoll };
}

/**
 * The bearing of the attack, in scene degrees (0 = east, clockwise): from the attacker to
 * the target. With no attacker on the scene it is taken as coming from the way the target
 * faces, so a creature is thrown backwards.
 */
export function lineOfAttack(target: { x: number; y: number }, attacker: { x: number; y: number } | null, targetFacing: number): number {
    if (attacker !== null && (attacker.x !== target.x || attacker.y !== target.y)) {
        return (Math.atan2(target.y - attacker.y, target.x - attacker.x) * 180) / Math.PI;
    }
    return targetFacing + 180;
}

/**
 * How far the token moves, in scene pixels. Straight away moves along the line of the
 * attack; a scatter moves along the rolled diagram direction, read relative to the line of
 * the attack as for a scattered shot (7 is onward, 1 back towards the attacker).
 */
export function critMovementOffset(rolled: RolledCritMovement, attackBearing: number, grid: { size: number; distance: number }): { x: number; y: number } {
    const pixelsPerMetre = grid.distance > 0 ? grid.size / grid.distance : 0;
    const offset =
        rolled.direction === 'scatter' && rolled.scatter !== 0
            ? scatterOffset(rolled.scatter, rolled.metres, attackBearing)
            : { x: rolled.metres * Math.cos((attackBearing * Math.PI) / 180), y: rolled.metres * Math.sin((attackBearing * Math.PI) / 180) };
    // `+ 0` turns a rounded -0 into 0.
    return { x: Math.round(offset.x * pixelsPerMetre) + 0, y: Math.round(offset.y * pixelsPerMetre) + 0 };
}

/**
 * Where a moved token's centre stops: at its destination, or short of the first wall in the
 * way ("stopping if he hits a solid object"). `wallAt` gives the first point a wall blocks
 * on the path, or null when the path is clear; the token stops `backOff` pixels before it.
 */
export function critMovementStop(
    from: { x: number; y: number },
    to: { x: number; y: number },
    wallAt: { x: number; y: number } | null,
    backOff: number,
): { x: number; y: number } {
    if (wallAt === null) return to;
    const dx = wallAt.x - from.x;
    const dy = wallAt.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length <= backOff) return from;
    const scale = (length - backOff) / length;
    return { x: from.x + dx * scale, y: from.y + dy * scale };
}

/** One numbered point of the scatter diagram the card draws, in pixels from the target at its centre (y down). */
export interface ScatterDiagramPoint {
    readonly n: number;
    readonly x: number;
    readonly y: number;
    /** The bearing from the centre to the point, in degrees clockwise from east: the rolled point's line is drawn at it. */
    readonly angle: number;
    /** How far the point is from the centre, in pixels: the length of the rolled point's line. */
    readonly distance: number;
    readonly rolled: boolean;
}

/**
 * The scatter diagram's ten points, laid out with the attack coming from below: 7 straight
 * on (up), 4 to the right, 1 back towards the attacker, 10 to the left, 30° apart. The
 * rolled point is marked. Empty for a move straight away, which has no diagram.
 */
export function scatterDiagramPoints(rolled: ScatterDirection | 0, radius: number): ScatterDiagramPoint[] {
    if (rolled === 0) return [];
    return Array.from({ length: 10 }, (_, index) => {
        const n = index + 1;
        const radians = ((180 - index * 30) * Math.PI) / 180;
        const round = (value: number): number => Math.round(value * 10) / 10 + 0;
        return {
            n,
            x: round(radius * Math.sin(radians)),
            y: round(-radius * Math.cos(radians)),
            angle: 90 - index * 30,
            distance: radius,
            rolled: n === rolled,
        };
    });
}

/**
 * The Critical Effect's text with the throw's own roll in place of its distance dice. The
 * effect's text carries the distance as an inline roll, which the chat card would roll a
 * second time; the first inline roll of exactly the movement's formula becomes the metres
 * the token is actually thrown, so the text and the Move button agree.
 */
export function settleMovementRoll(text: string, formula: string, metres: number): string {
    const escaped = formula.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (escaped === '') return text;
    return text.replace(new RegExp(`\\[\\[\\s*(?:/r(?:oll)?\\s+)?${escaped}\\s*\\]\\]`), String(metres));
}
