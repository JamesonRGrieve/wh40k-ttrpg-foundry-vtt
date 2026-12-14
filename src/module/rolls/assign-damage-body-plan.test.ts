import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BODY_LOCATIONS, type BodyLocationId } from '../data/shared/body-locations.ts';
import type { BodyPlan } from '../rules/body-plan.ts';
import type * as CriticalDamageModule from '../rules/critical-damage.ts';
import { installApplicationV2Stub } from '../testing/app-v2-stub.ts';
import type { ActorLike } from './assign-damage-data.ts';

/**
 * A creature's homebrew body plan on the damage path (#791). A hit on a location the
 * creature lacks lands on its Body, with the Body's armour and Critical Effects table;
 * a renamed location keeps its own armour and table, and the card asks the GM to rule.
 */

/** The locations whose Critical Effects table was read, in order. */
const lookups = vi.hoisted((): string[] => []);
vi.mock('../rules/critical-damage.ts', async (importOriginal) => {
    const original = await importOriginal<typeof CriticalDamageModule>();
    return {
        ...original,
        getCriticalDamageRecord: async (_type: string, location: string, value: number): Promise<CriticalDamageModule.CriticalDamageRecord> => {
            lookups.push(location);
            const effect = 'Effect text.';
            return Promise.resolve({
                damageType: 'Impact',
                bodyPart: location === 'body' ? 'Body' : 'Leg',
                severity: value,
                effect,
                riders: original.classifyCriticalEffect(effect),
                tests: [],
                movement: null,
            });
        },
    };
});

// The damage path's import chain builds dialog classes on `foundry.applications.api` at load.
installApplicationV2Stub();
const { AssignDamageData } = await import('./assign-damage-data.ts');
const { Hit } = await import('./damage-data.ts');

/** A body plan: every location standard unless `over` names it. */
function plan(over: Partial<Record<BodyLocationId, { label?: string; absent?: boolean }>>, enabled = true): BodyPlan {
    const locations = Object.fromEntries(
        BODY_LOCATIONS.map((id) => [id, { label: over[id]?.label ?? '', absent: over[id]?.absent ?? false }]),
    ) as BodyPlan['locations'];
    return { enabled, locations };
}

/** An NPC with per-location armour (Body 4, legs 1), Toughness Bonus 3 and the given plan. */
function creature(bodyPlan: BodyPlan | undefined, wounds = 12): ActorLike {
    return {
        system: {
            armour: { mode: 'locations', total: 0, authored: true, locations: { head: 1, body: 4, leftArm: 2, rightArm: 2, leftLeg: 1, rightLeg: 1 } },
            characteristics: { toughness: { bonus: 3 } },
            wounds: { value: wounds, max: 12, critical: 0 },
            fatigue: { value: 0, max: 7 },
            gameSystem: 'dh2',
            ...(bodyPlan === undefined ? {} : { bodyPlan }),
        },
        hasTalent: () => false,
        update: vi.fn<ActorLike['update']>().mockResolvedValue(undefined),
        createEmbeddedDocuments: vi.fn<ActorLike['createEmbeddedDocuments']>().mockResolvedValue(undefined),
    };
}

/** Resolve a hit of `damage` at `location`. */
async function strike(target: ActorLike, location: string, damage: number): Promise<InstanceType<typeof AssignDamageData>> {
    const hit = new Hit();
    Object.assign(hit, { location, totalDamage: damage, totalPenetration: 0, totalFatigue: 0 });
    const assign = new AssignDamageData(target, hit);
    assign.update();
    await assign.finalize();
    return assign;
}

describe('a creature’s body plan on the damage path (#791)', () => {
    beforeEach(() => {
        lookups.length = 0;
        vi.stubGlobal('game', {
            i18n: { localize: (key: string) => key, format: (key: string) => key, has: () => false },
            wh40k: { log: () => undefined },
            user: { id: 'gm' },
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([
        ['no plan', undefined],
        ['a plan switched off', plan({ rightLeg: { absent: true } }, false)],
    ])('keeps the six locations with %s', async (_case, bodyPlan) => {
        const assign = await strike(creature(bodyPlan), 'rightLeg', 10);
        expect(assign.bodyPlan).toBeNull();
        expect(assign.struckLocation).toBe('rightLeg');
        // Leg AP 1 + TB 3.
        expect(assign.damageTaken).toBe(6);
    });

    it('lands a hit on a location the creature lacks on its Body, with the Body’s armour', async () => {
        const assign = await strike(creature(plan({ rightLeg: { absent: true }, leftLeg: { absent: true } })), 'rightLeg', 10);
        expect(assign.bodyPlan).toEqual({ location: 'body', foldedFrom: 'rightLeg', label: null, critRuling: false });
        expect(assign.struckLocation).toBe('body');
        // Body AP 4 + TB 3.
        expect(assign.damageTaken).toBe(3);
    });

    it('reads a Critical Effect on the Body’s table for a hit moved there', async () => {
        const assign = await strike(creature(plan({ rightLeg: { absent: true } }), 0), 'rightLeg', 9);
        expect(assign.criticalDamageTaken).toBe(2);
        expect(lookups).toEqual(['body']);
        expect(assign.criticalRecord?.bodyPart).toBe('Body');
    });

    it('keeps a renamed location’s own armour and table, and asks the GM to rule', async () => {
        const assign = await strike(creature(plan({ leftLeg: { label: 'Tail' } }), 0), 'leftLeg', 6);
        expect(assign.bodyPlan).toEqual({ location: 'leftLeg', foldedFrom: null, label: 'Tail', critRuling: true });
        expect(assign.criticalDamageTaken).toBe(2);
        expect(lookups).toEqual(['leftLeg']);
    });
});
