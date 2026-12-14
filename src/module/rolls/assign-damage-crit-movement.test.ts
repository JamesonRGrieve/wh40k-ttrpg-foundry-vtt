import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installApplicationV2Stub } from '../testing/app-v2-stub.ts';
import type { ActorLike } from './assign-damage-data.ts';

/**
 * A Critical Effect that throws the target (#767): the damage path rolls the distance,
 * and for a random direction the scatter diagram, and builds the card's thrown block with
 * the GM's Move button data.
 */

// The damage path's import chain builds dialog classes on `foundry.applications.api` at load.
installApplicationV2Stub();
const { AssignDamageData } = await import('./assign-damage-data.ts');
const { Hit } = await import('./damage-data.ts');

/** A target with no wounds left, so every hit is Critical damage. */
function target(): ActorLike {
    return {
        uuid: 'Actor.target',
        name: 'Thrown Target',
        system: {
            armour: { mode: 'locations', total: 0, authored: true, locations: { head: 0, body: 0, leftArm: 0, rightArm: 0, leftLeg: 0, rightLeg: 0 } },
            characteristics: { toughness: { bonus: 1 } },
            wounds: { value: 0, max: 10, critical: 0 },
            fatigue: { value: 0, max: 7 },
            gameSystem: 'dh2',
        },
        hasTalent: () => false,
        update: vi.fn<ActorLike['update']>().mockResolvedValue(undefined),
        createEmbeddedDocuments: vi.fn<ActorLike['createEmbeddedDocuments']>().mockResolvedValue(undefined),
    };
}

/** An Assign Damage for a hit from the attacker, its distance roll fixed at `metres`. */
function assignment(metres: number): InstanceType<typeof AssignDamageData> {
    const hit = new Hit();
    Object.assign(hit, { location: 'body', totalDamage: 4, totalPenetration: 0, totalFatigue: 0, attackerUuid: 'Actor.attacker' });
    const assign = new AssignDamageData(target(), hit);
    assign.movementDistance = async (): Promise<number> => Promise.resolve(metres);
    return assign;
}

describe('a Critical Effect that throws the target (#767)', () => {
    const formats: Array<[string, Record<string, string>]> = [];

    beforeEach(() => {
        formats.length = 0;
        vi.stubGlobal('game', {
            i18n: {
                localize: (key: string) => key,
                format: (key: string, data: Record<string, string>) => {
                    formats.push([key, data]);
                    return key;
                },
                has: () => false,
            },
            wh40k: { log: () => undefined },
            user: { id: 'gm' },
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('states a throw straight away from the attack, with no diagram', async () => {
        const view = await assignment(3).rollCriticalMovement({ formula: '1d5', direction: 'away' });
        expect(view).toMatchObject({
            metres: 3,
            direction: 'away',
            scatter: 0,
            targetUuid: 'Actor.target',
            targetName: 'Thrown Target',
            attackerUuid: 'Actor.attacker',
        });
        expect(view.diagram).toEqual([]);
        expect(formats).toContainEqual(['WH40K.CriticalDamage.Movement.Away', { name: 'Thrown Target', metres: '3' }]);
    });

    it('rolls the scatter diagram for a random direction and marks it on the diagram', async () => {
        const view = await assignment(4).rollCriticalMovement({ formula: '2d10', direction: 'scatter' });
        expect(view.direction).toBe('scatter');
        expect(view.scatter).toBeGreaterThanOrEqual(1);
        expect(view.scatter).toBeLessThanOrEqual(10);
        expect(view.diagram).toHaveLength(10);
        expect(view.diagram.filter((point) => point.rolled).map((point) => point.n)).toEqual([view.scatter]);
        expect(formats).toContainEqual(['WH40K.CriticalDamage.Movement.Scatter', { name: 'Thrown Target', metres: '4', direction: String(view.scatter) }]);
    });

    it("puts the rolled distance in the effect's text in place of its dice, so the card does not roll it twice", async () => {
        const assign = assignment(4);
        assign.criticalEffect = '<p>The explosion flings the target backwards [[1d5]] metres.</p>';
        await assign.rollCriticalMovement({ formula: '1d5', direction: 'away' });
        expect(assign.criticalEffect).toBe('<p>The explosion flings the target backwards 4 metres.</p>');
    });

    it('takes an unknown attacker as none', async () => {
        const hit = new Hit();
        const assign = new AssignDamageData(target(), hit);
        assign.movementDistance = async (): Promise<number> => Promise.resolve(2);
        expect((await assign.rollCriticalMovement({ formula: '1d5', direction: 'away' })).attackerUuid).toBe('');
    });
});
