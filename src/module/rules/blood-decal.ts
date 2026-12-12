/**
 * Ground blood decals (#790): pure geometry and the decisions about when a token
 * bleeds onto the ground. The runtime (`canvas/blood-decals.ts`) turns the data
 * built here into a scene Drawing, which stays where it fell when the token moves
 * or dies and which the GM can delete.
 *
 * A token bleeds onto the ground when it takes Critical Damage or gains Blood Loss,
 * and again at each of its turns while Blood Loss lasts.
 */

/** The blood colour an actor that sets none bleeds (`system.bio.bloodColour`'s initial value). */
export const DEFAULT_BLOOD_COLOUR = '#7a0a0a';

/** The flag key a decal carries under the system's flag scope. */
export const BLOOD_DECAL_FLAG = 'bloodDecal';

/** The condition id of Blood Loss (the id the Critical Effects riders apply). */
const BLOOD_LOSS_STATUS = 'blood-loss';

/** `CONST.DRAWING_FILL_TYPES.SOLID`, which pure code cannot read off Foundry's globals. */
const SOLID_FILL = 1;

/** How many points the splat's outline has. */
const OUTLINE_POINTS = 32;

/** How strongly Foundry curves the outline between its points (`bezierFactor`, 0–0.5): a soft-edged pool. */
const SMOOTHING = 0.5;

/** A small seeded generator (mulberry32), so a decal's shape is reproducible from its seed. */
function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * The outline of an irregular pool in a box `2 × radius` wide, as Foundry's flat
 * `[x0, y0, x1, y1, …]` polygon points relative to the box. Every point lies
 * within the box; the outline is closed by repeating the first point.
 *
 * The reach from the centre is three waves of random phase (two to five lobes
 * round the edge) plus a little jitter, so the edge bulges and dips smoothly like
 * a spreading pool rather than bursting into spikes.
 */
export function splatPoints(seed: number, radius: number): number[] {
    const random = seededRandom(seed);
    const waves = [2, 3, 5].map((lobes) => ({ lobes, phase: random() * Math.PI * 2, depth: 0.05 + random() * 0.08 }));
    const points: number[] = [];
    for (let i = 0; i < OUTLINE_POINTS; i += 1) {
        const angle = (i / OUTLINE_POINTS) * Math.PI * 2;
        const swell = waves.reduce((sum, wave) => sum + Math.sin(angle * wave.lobes + wave.phase) * wave.depth, 0);
        // At most 0.39 of swell and 0.03 of jitter either side of 0.55: always 0.13–0.97 of the radius.
        const reach = 0.55 + swell + (random() - 0.5) * 0.06;
        points.push(Math.round(radius + Math.cos(angle) * radius * reach), Math.round(radius + Math.sin(angle) * radius * reach));
    }
    points.push(points[0] ?? radius, points[1] ?? radius);
    return points;
}

/** Where and how big a decal falls under a token. */
interface DecalPlacement {
    /** The token's centre, in scene pixels. */
    centerX: number;
    centerY: number;
    /** The token's footprint (its smaller side), in scene pixels. */
    footprint: number;
}

/** The token a decal falls under, as the runtime reads it. */
export interface DecalSource {
    placement: DecalPlacement;
    /** The token's scene level (V14), or null on a scene without levels. */
    level: string | null;
    elevation: number;
    /** The bleeding actor, recorded on the decal. */
    actorUuid: string;
    /** `system.bio.bloodColour`. */
    colour: string;
}

/** The Drawing a decal is created as. */
export interface BloodDecalDrawing {
    shape: { type: 'p'; width: number; height: number; points: number[] };
    bezierFactor: number;
    x: number;
    y: number;
    elevation: number;
    levels: string[];
    fillType: number;
    fillColor: string;
    fillAlpha: number;
    strokeWidth: number;
    strokeColor: string;
    locked: boolean;
    flags: Record<string, Record<string, { actor: string }>>;
}

/** A colour Foundry's ColorField takes: `#rrggbb`. Anything else bleeds the default red. */
export function bloodColour(value: string): string {
    return /^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_BLOOD_COLOUR;
}

/**
 * The Drawing for one decal under `source`: a pool a little wider than the
 * token's footprint, so it shows round the token standing in it, offset from its
 * centre by up to a fifth of the footprint so repeated decals spread the pool
 * instead of stacking.
 */
export function bloodDecalData(source: DecalSource, seed: number, scope: string): BloodDecalDrawing {
    const random = seededRandom(seed ^ 0x9e3779b9);
    const { centerX, centerY, footprint } = source.placement;
    // The outline reaches about 0.55 of the box radius, so a box radius of 1.0–1.3
    // footprints makes a pool about 1.1–1.4 footprints across, wider at its lobes.
    const radius = Math.max(8, Math.round(footprint * (1.0 + random() * 0.3)));
    const offsetX = (random() - 0.5) * footprint * 0.4;
    const offsetY = (random() - 0.5) * footprint * 0.4;
    const colour = bloodColour(source.colour);
    return {
        shape: { type: 'p', width: radius * 2, height: radius * 2, points: splatPoints(seed, radius) },
        bezierFactor: SMOOTHING,
        x: Math.round(centerX + offsetX - radius),
        y: Math.round(centerY + offsetY - radius),
        elevation: source.elevation,
        levels: source.level === null ? [] : [source.level],
        fillType: SOLID_FILL,
        fillColor: colour,
        fillAlpha: 0.8,
        strokeWidth: 0,
        strokeColor: colour,
        locked: false,
        flags: { [scope]: { [BLOOD_DECAL_FLAG]: { actor: source.actorUuid } } },
    };
}

/** True when an update raised the actor's Critical Damage (it took a Critical hit). */
export function criticalDamageRose(before: number | undefined, after: number | undefined): boolean {
    return before !== undefined && after !== undefined && after > before;
}

/** True when a set of statuses includes Blood Loss. */
export function hasBloodLoss(statuses: Iterable<string>): boolean {
    for (const status of statuses) if (status === BLOOD_LOSS_STATUS) return true;
    return false;
}
