import { describe, expect, it } from 'vitest';
import { BODY_LOCATIONS, type BodyLocationId } from '../data/shared/body-locations.ts';
import { activeBodyPlan, type BodyPlan, bodyPlanHit, bodyPlanLabel, bodyPlanLacks } from './body-plan.ts';

/** A body plan: every location standard unless `over` names it. */
function plan(over: Partial<Record<BodyLocationId, { label?: string; absent?: boolean }>> = {}, enabled = true): BodyPlan {
    const locations = Object.fromEntries(
        BODY_LOCATIONS.map((id) => [id, { label: over[id]?.label ?? '', absent: over[id]?.absent ?? false }]),
    ) as BodyPlan['locations'];
    return { enabled, locations };
}

describe('creature body plans (#791)', () => {
    it('is in force only when switched on', () => {
        expect(activeBodyPlan(undefined)).toBeNull();
        expect(activeBodyPlan(plan({}, false))).toBeNull();
        const on = plan();
        expect(activeBodyPlan(on)).toBe(on);
    });

    it('leaves a hit alone with no plan: RAW keeps the six locations', () => {
        expect(bodyPlanHit(null, 'rightLeg')).toEqual({ location: 'rightLeg', foldedFrom: null, label: null, critRuling: false });
    });

    it('moves a hit on a location the creature lacks to the Body', () => {
        const worm = plan({ rightArm: { absent: true }, leftArm: { absent: true } });
        expect(bodyPlanHit(worm, 'rightArm')).toEqual({ location: 'body', foldedFrom: 'rightArm', label: null, critRuling: false });
        expect(bodyPlanLacks(worm, 'leftArm')).toBe(true);
        expect(bodyPlanLacks(worm, 'head')).toBe(false);
    });

    it('never lacks the Body, which takes the moved hits', () => {
        expect(bodyPlanLacks(plan({ body: { absent: true } }), 'body')).toBe(false);
    });

    it('names a renamed location and asks the GM to rule on its Critical Effect', () => {
        const serpent = plan({ leftLeg: { label: '  Tail  ' } });
        expect(bodyPlanLabel(serpent, 'leftLeg')).toBe('Tail');
        expect(bodyPlanHit(serpent, 'leftLeg')).toEqual({ location: 'leftLeg', foldedFrom: null, label: 'Tail', critRuling: true });
    });

    it('keeps the standard name, and no ruling, for a blank label', () => {
        const serpent = plan({ leftLeg: { label: '   ' } });
        expect(bodyPlanLabel(serpent, 'leftLeg')).toBeNull();
        expect(bodyPlanHit(serpent, 'leftLeg').critRuling).toBe(false);
    });

    it('carries the Body’s own name onto a moved hit, which then needs the ruling too', () => {
        const worm = plan({ rightLeg: { absent: true }, body: { label: 'Segmented trunk' } });
        expect(bodyPlanHit(worm, 'rightLeg')).toEqual({ location: 'body', foldedFrom: 'rightLeg', label: 'Segmented trunk', critRuling: true });
    });
});
