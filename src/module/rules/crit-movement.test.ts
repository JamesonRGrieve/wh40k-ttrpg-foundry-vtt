import { describe, expect, it } from 'vitest';
import {
    critMovementFrom,
    critMovementOffset,
    critMovementStop,
    lineOfAttack,
    readCritMovementButton,
    rollCritMovement,
    scatterDiagramPoints,
    settleMovementRoll,
} from './crit-movement.ts';

/** A grid of 100 px squares, 1 m each. */
const GRID = { size: 100, distance: 1 };

describe('a Critical Damage row that moves the target (#767)', () => {
    it('reads the stored movement', () => {
        expect(critMovementFrom({ formula: '1d5', direction: 'scatter' })).toEqual({ formula: '1d5', direction: 'scatter' });
        expect(critMovementFrom({ formula: ' 1d10 ', direction: 'away' })).toEqual({ formula: '1d10', direction: 'away' });
    });

    it('reads no movement from a blank, partial or unknown field', () => {
        expect(critMovementFrom(undefined)).toBeNull();
        expect(critMovementFrom(null)).toBeNull();
        expect(critMovementFrom({ formula: '', direction: '' })).toBeNull();
        expect(critMovementFrom({ formula: '1d5', direction: '' })).toBeNull();
        expect(critMovementFrom({ formula: '', direction: 'away' })).toBeNull();
        expect(critMovementFrom({ formula: '1d5', direction: 'sideways' })).toBeNull();
    });

    it('rolls the scatter diagram only for a random direction', () => {
        expect(rollCritMovement({ formula: '1d5', direction: 'away' }, 3, () => 0.5)).toEqual({ metres: 3, direction: 'away', scatter: 0 });
        // A draw of 0.75 is the eighth of ten directions.
        expect(rollCritMovement({ formula: '1d5', direction: 'scatter' }, 4, () => 0.75)).toEqual({ metres: 4, direction: 'scatter', scatter: 8 });
    });

    it('never rolls a negative or fractional distance', () => {
        expect(rollCritMovement({ formula: '1d5', direction: 'away' }, -2).metres).toBe(0);
        expect(rollCritMovement({ formula: '1d5', direction: 'away' }, 2.7).metres).toBe(2);
        expect(rollCritMovement({ formula: '1d5', direction: 'away' }, Number.NaN).metres).toBe(0);
    });
});

describe("the Move button's data (#767)", () => {
    const dataset = { targetUuid: 'Actor.t', targetName: 'Target', attackerUuid: 'Actor.a', metres: '3', direction: 'scatter', scatter: '7' };

    it('reads a rolled movement back', () => {
        expect(readCritMovementButton(dataset)).toEqual({
            targetUuid: 'Actor.t',
            targetName: 'Target',
            attackerUuid: 'Actor.a',
            metres: 3,
            direction: 'scatter',
            scatter: 7,
        });
        expect(readCritMovementButton({ ...dataset, direction: 'away', scatter: '0' })?.scatter).toBe(0);
    });

    it('refuses an incomplete button', () => {
        expect(readCritMovementButton({ ...dataset, targetUuid: '' })).toBeNull();
        expect(readCritMovementButton({ ...dataset, direction: 'up' })).toBeNull();
        expect(readCritMovementButton({ ...dataset, metres: 'x' })).toBeNull();
        expect(readCritMovementButton({ ...dataset, scatter: '0' })).toBeNull();
        expect(readCritMovementButton({ ...dataset, scatter: '11' })).toBeNull();
    });

    it('takes a missing attacker as unknown', () => {
        expect(readCritMovementButton({ targetUuid: 'Actor.t', metres: '2', direction: 'away' })?.attackerUuid).toBe('');
    });
});

describe('where the thrown token goes (#767)', () => {
    it('runs the line of the attack from the attacker to the target', () => {
        expect(lineOfAttack({ x: 500, y: 0 }, { x: 0, y: 0 }, 0)).toBe(0);
        expect(lineOfAttack({ x: 0, y: 500 }, { x: 0, y: 0 }, 0)).toBe(90);
    });

    it('with no attacker, or one on the same spot, takes the attack as coming from where the target faces', () => {
        expect(lineOfAttack({ x: 0, y: 0 }, null, 90)).toBe(270);
        expect(lineOfAttack({ x: 0, y: 0 }, { x: 0, y: 0 }, 0)).toBe(180);
    });

    it('moves straight away along the line of the attack', () => {
        expect(critMovementOffset({ metres: 3, direction: 'away', scatter: 0 }, 0, GRID)).toEqual({ x: 300, y: 0 });
        expect(critMovementOffset({ metres: 2, direction: 'away', scatter: 0 }, 90, GRID)).toEqual({ x: 0, y: 200 });
    });

    it('reads a scatter roll against the line of the attack: 7 onward, 1 back, 4 to the right, 10 to the left', () => {
        expect(critMovementOffset({ metres: 2, direction: 'scatter', scatter: 7 }, 0, GRID)).toEqual({ x: 200, y: 0 });
        expect(critMovementOffset({ metres: 2, direction: 'scatter', scatter: 1 }, 0, GRID)).toEqual({ x: -200, y: 0 });
        expect(critMovementOffset({ metres: 2, direction: 'scatter', scatter: 4 }, 0, GRID)).toEqual({ x: 0, y: 200 });
        expect(critMovementOffset({ metres: 2, direction: 'scatter', scatter: 10 }, 0, GRID)).toEqual({ x: 0, y: -200 });
    });

    it('scales metres to the scene grid', () => {
        expect(critMovementOffset({ metres: 4, direction: 'away', scatter: 0 }, 0, { size: 50, distance: 2 })).toEqual({ x: 100, y: 0 });
        expect(critMovementOffset({ metres: 4, direction: 'away', scatter: 0 }, 0, { size: 50, distance: 0 })).toEqual({ x: 0, y: 0 });
    });

    it('stops short of the first wall in the way', () => {
        const from = { x: 0, y: 0 };
        expect(critMovementStop(from, { x: 300, y: 0 }, null, 50)).toEqual({ x: 300, y: 0 });
        expect(critMovementStop(from, { x: 300, y: 0 }, { x: 200, y: 0 }, 50)).toEqual({ x: 150, y: 0 });
        // A wall closer than the back-off leaves the token where it was.
        expect(critMovementStop(from, { x: 300, y: 0 }, { x: 30, y: 0 }, 50)).toEqual(from);
    });
});

describe("the card's scatter diagram (#767)", () => {
    it('draws no diagram for a move straight away', () => {
        expect(scatterDiagramPoints(0, 30)).toEqual([]);
    });

    it('lays out the ten points with 7 up, 4 right, 1 down and 10 left, marking the roll', () => {
        const points = scatterDiagramPoints(4, 30);
        expect(points).toHaveLength(10);
        const at = (n: number): { x: number; y: number; rolled: boolean } | undefined => points.find((point) => point.n === n);
        expect(at(7)).toMatchObject({ x: 0, y: -30, rolled: false });
        expect(at(4)).toMatchObject({ x: 30, y: 0, rolled: true });
        expect(at(1)).toMatchObject({ x: 0, y: 30, rolled: false });
        expect(at(10)).toMatchObject({ x: -30, y: 0, rolled: false });
        expect(points.filter((point) => point.rolled)).toHaveLength(1);
    });

    it("gives each point the bearing and length of the rolled point's line", () => {
        const points = scatterDiagramPoints(1, 30);
        const at = (n: number): { angle: number; distance: number } | undefined => points.find((point) => point.n === n);
        // East is 0°, clockwise on the screen: 1 is down, 4 is east, 7 up, 10 west.
        expect(at(1)).toMatchObject({ angle: 90, distance: 30 });
        expect(at(4)).toMatchObject({ angle: 0, distance: 30 });
        expect(at(7)).toMatchObject({ angle: -90, distance: 30 });
        expect(at(10)).toMatchObject({ angle: -180, distance: 30 });
    });
});

describe("the effect's text and the throw agree (#767)", () => {
    it('puts the rolled metres in place of the distance dice', () => {
        expect(settleMovementRoll('<p>The explosion flings the target backwards [[1d5]] metres.</p>', '1d5', 4)).toBe(
            '<p>The explosion flings the target backwards 4 metres.</p>',
        );
    });

    it('settles only the first roll of that formula, so other dice in the text still roll', () => {
        expect(settleMovementRoll('Thrown [[1d5]] m, Stunned [[1d5]] rounds, and [[1d10]] more.', '1d5', 2)).toBe(
            'Thrown 2 m, Stunned [[1d5]] rounds, and [[1d10]] more.',
        );
    });

    it('reads a /r roll and spacing, and leaves text without the formula unchanged', () => {
        expect(settleMovementRoll('flung [[ /r 2d10 ]] metres', '2d10', 11)).toBe('flung 11 metres');
        expect(settleMovementRoll('flung [[1d10+5]] metres', '1d10', 3)).toBe('flung [[1d10+5]] metres');
        expect(settleMovementRoll('no dice here', '1d5', 3)).toBe('no dice here');
    });
});
