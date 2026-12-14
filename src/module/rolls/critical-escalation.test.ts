import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyCriticalEffect, type CriticalDamageRecord } from '../rules/critical-damage.ts';
import { type EscalationLookup, escalationCard, parseEscalationRequest } from './critical-escalation.ts';

/** A button's dataset, as the card renders it. */
function dataset(values: Record<string, string>): DOMStringMap {
    return { ...values };
}

const EFFECT = 'The limb is mangled.';
const RECORD: CriticalDamageRecord = {
    damageType: 'Rending',
    bodyPart: 'Leg',
    severity: 4,
    effect: EFFECT,
    riders: classifyCriticalEffect(EFFECT),
    tests: [],
    movement: null,
};

describe('raising a Critical Effect for a body plan (#791)', () => {
    beforeEach(() => {
        vi.stubGlobal('game', { i18n: { localize: (key: string) => key, format: (key: string) => key } });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('reads the button', () => {
        const request = parseEscalationRequest(dataset({ actorUuid: 'Actor.worm', damageType: 'Rending', location: 'leftLeg', severity: '3', label: 'Tail' }));
        expect(request).toEqual({ actorUuid: 'Actor.worm', damageType: 'Rending', location: 'leftLeg', severity: 3, label: 'Tail' });
    });

    it('refuses an incomplete button, and one already at the top severity', () => {
        expect(parseEscalationRequest(dataset({ location: 'leftLeg', severity: '3' }))).toBeNull();
        expect(parseEscalationRequest(dataset({ actorUuid: 'Actor.worm', location: 'leftLeg', severity: 'x' }))).toBeNull();
        expect(parseEscalationRequest(dataset({ actorUuid: 'Actor.worm', location: 'leftLeg', severity: '10' }))).toBeNull();
    });

    it('reads the same table one severity up, on the creature’s line', async () => {
        const lookup = vi.fn<EscalationLookup>().mockResolvedValue(RECORD);
        const card = await escalationCard(
            { actorUuid: 'Actor.worm', damageType: 'Rending', location: 'leftLeg', severity: 3, label: 'Tail' },
            { name: 'Sump Worm', gameSystem: 'bc' },
            lookup,
        );
        expect(lookup).toHaveBeenCalledWith('Rending', 'leftLeg', 4, 'bc');
        expect(card).toEqual({
            actorName: 'Sump Worm',
            actorUuid: 'Actor.worm',
            damageType: 'Rending',
            location: 'leftLeg',
            label: 'Tail',
            table: 'WH40K.BodyPart.Leg',
            severity: 4,
            effect: 'The limb is mangled.',
        });
    });

    it('posts nothing when the table has no row there', async () => {
        const request = { actorUuid: 'Actor.worm', damageType: 'Rending', location: 'leftLeg', severity: 3, label: 'Tail' };
        const actor = { name: 'Sump Worm', gameSystem: 'dh2' };
        expect(await escalationCard(request, actor, vi.fn<EscalationLookup>().mockResolvedValue(null))).toBeNull();
        expect(await escalationCard(request, actor, vi.fn<EscalationLookup>().mockResolvedValue({ ...RECORD, effect: '' }))).toBeNull();
    });
});
