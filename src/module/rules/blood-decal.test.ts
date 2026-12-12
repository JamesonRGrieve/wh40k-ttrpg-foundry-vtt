import { describe, expect, it } from 'vitest';
import {
    BLOOD_DECAL_FLAG,
    bloodColour,
    bloodDecalData,
    criticalDamageRose,
    DEFAULT_BLOOD_COLOUR,
    type DecalSource,
    hasBloodLoss,
    splatPoints,
} from './blood-decal.ts';

/** A one-square token (100 px grid) centred at (550, 350). */
const SOURCE: DecalSource = {
    placement: { centerX: 550, centerY: 350, footprint: 100 },
    level: 'groundLevel00001',
    elevation: 0,
    actorUuid: 'Actor.serpent000000001',
    colour: '#2f6b1a',
};

/** Pairs of a flat `[x0, y0, x1, y1, …]` point list. */
function pairs(points: number[]): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (let i = 0; i + 1 < points.length; i += 2) out.push([points[i] ?? 0, points[i + 1] ?? 0]);
    return out;
}

describe('splatPoints (#790)', () => {
    it('outlines a closed splat inside its box', () => {
        const points = splatPoints(42, 30);
        const outline = pairs(points);
        expect(outline).toHaveLength(19);
        expect(outline.at(-1)).toEqual(outline.at(0));
        for (const [x, y] of outline) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(60);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(60);
        }
    });

    it('is the same shape for the same seed, and another for another', () => {
        expect(splatPoints(7, 30)).toEqual(splatPoints(7, 30));
        expect(splatPoints(7, 30)).not.toEqual(splatPoints(8, 30));
    });

    it('is irregular: lobes reach further than the dips between them', () => {
        const outline = pairs(splatPoints(3, 50));
        const reach = outline.slice(0, -1).map(([x, y]) => Math.hypot(x - 50, y - 50));
        const lobes = reach.filter((_, i) => i % 2 === 0);
        const dips = reach.filter((_, i) => i % 2 === 1);
        expect(Math.min(...lobes)).toBeGreaterThan(Math.max(...dips));
    });
});

describe('bloodDecalData (#790)', () => {
    const decal = bloodDecalData(SOURCE, 11, 'wh40k-rpg');

    it('is a solid, unstroked polygon in the actor’s blood colour', () => {
        expect(decal).toMatchObject({ shape: { type: 'p' }, fillType: 1, fillColor: '#2f6b1a', strokeWidth: 0, fillAlpha: 0.8, locked: false });
        expect(decal.shape.width).toBe(decal.shape.height);
    });

    it('falls under the token: on its level and elevation, within its footprint', () => {
        expect(decal.levels).toEqual(['groundLevel00001']);
        expect(decal.elevation).toBe(0);
        const radius = decal.shape.width / 2;
        expect(radius).toBeGreaterThanOrEqual(22);
        expect(radius).toBeLessThanOrEqual(32);
        // The decal's centre is within a quarter footprint of the token's centre.
        expect(Math.abs(decal.x + radius - 550)).toBeLessThanOrEqual(25);
        expect(Math.abs(decal.y + radius - 350)).toBeLessThanOrEqual(25);
    });

    it('records the bleeding actor under the system flag', () => {
        expect(decal.flags).toEqual({ 'wh40k-rpg': { [BLOOD_DECAL_FLAG]: { actor: 'Actor.serpent000000001' } } });
    });

    it('sits on every level on a scene without levels', () => {
        expect(bloodDecalData({ ...SOURCE, level: null }, 11, 'wh40k-rpg').levels).toEqual([]);
    });

    it('spreads repeated decals instead of stacking them', () => {
        const spots = new Set([1, 2, 3, 4, 5].map((seed) => `${bloodDecalData(SOURCE, seed, 'wh40k-rpg').x},${bloodDecalData(SOURCE, seed, 'wh40k-rpg').y}`));
        expect(spots.size).toBeGreaterThan(1);
    });

    it('never shrinks below a visible splat under a tiny token', () => {
        const tiny = bloodDecalData({ ...SOURCE, placement: { centerX: 0, centerY: 0, footprint: 10 } }, 5, 'wh40k-rpg');
        expect(tiny.shape.width).toBeGreaterThanOrEqual(16);
    });
});

describe('bloodColour (#790)', () => {
    it('keeps a hex colour', () => {
        expect(bloodColour('#2F6B1A')).toBe('#2F6B1A');
    });

    it.each(['', 'green', '#fff', '#12345g'])('bleeds red for %j', (value) => {
        expect(bloodColour(value)).toBe(DEFAULT_BLOOD_COLOUR);
    });
});

describe('the triggers (#790)', () => {
    it('bleeds when Critical Damage rises, not when it falls, holds or is unknown', () => {
        expect(criticalDamageRose(0, 3)).toBe(true);
        expect(criticalDamageRose(3, 1)).toBe(false);
        expect(criticalDamageRose(2, 2)).toBe(false);
        expect(criticalDamageRose(undefined, 2)).toBe(false);
    });

    it('recognises Blood Loss among a token’s statuses', () => {
        expect(hasBloodLoss(new Set(['prone', 'blood-loss']))).toBe(true);
        expect(hasBloodLoss(['stunned'])).toBe(false);
    });
});
