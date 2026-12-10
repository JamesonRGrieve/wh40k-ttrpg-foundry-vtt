import { describe, expect, it } from 'vitest';
import { starPoints } from './status-visual-canvas.ts';

/** Pairs a flat [x0, y0, x1, y1, …] list into points. */
function pairs(flat: number[]): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    for (let i = 0; i < flat.length; i += 2) out.push([flat[i] ?? 0, flat[i + 1] ?? 0]);
    return out;
}

describe('starPoints (#775: the Stunned visual draws stars, not plus signs)', () => {
    const size = 10;
    const points = pairs(starPoints(50, 40, size));
    const radii = points.map(([x, y]) => Math.hypot(x - 50, y - 40));

    it('is a five-pointed star: ten vertices alternating tip and notch', () => {
        expect(points).toHaveLength(10);
        const tips = radii.filter((_r, i) => i % 2 === 0);
        const notches = radii.filter((_r, i) => i % 2 === 1);
        for (const r of tips) expect(r).toBeCloseTo(size);
        expect(Math.max(...notches)).toBeLessThan(size * 0.6);
    });

    it('points its first tip straight up', () => {
        const [x, y] = points[0] ?? [0, 0];
        expect(x).toBeCloseTo(50);
        expect(y).toBeCloseTo(30);
    });

    it('spaces the five tips evenly around the centre', () => {
        const tipAngles = points.filter((_p, i) => i % 2 === 0).map(([x, y]) => Math.atan2(y - 40, x - 50));
        for (let i = 1; i < tipAngles.length; i++) {
            const step = ((tipAngles[i] ?? 0) - (tipAngles[i - 1] ?? 0) + 2 * Math.PI) % (2 * Math.PI);
            expect(step).toBeCloseTo((2 * Math.PI) / 5);
        }
    });
});
