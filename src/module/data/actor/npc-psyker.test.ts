import { afterAll, describe, expect, it } from 'vitest';
import { installFoundryDataStub, SchemaRecord } from '../../testing/foundry-data-stub.ts';

/**
 * An NPC stores every psyker field its Combat tab offers. The panel is the character's,
 * and an NPC kept only the rating: Sustained, Psyker Type and Psy Focus were lost on save.
 */
afterAll(installFoundryDataStub());

const { default: NPCData } = await import('./npc.ts');

describe('NPC psyker state', () => {
    it('stores the rating, sustained powers, psyker type and focus', () => {
        const psy = NPCData.defineSchema()['psy'];
        expect(psy).toBeInstanceOf(SchemaRecord);
        expect(Object.keys((psy as object as SchemaRecord).fields).sort()).toEqual(['class', 'currentRating', 'hasFocus', 'rating', 'sustained']);
    });

    it('a sustained power lowers the current rating, not the stored one', () => {
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's TypeDataModel constructor demands (data, options), which the stubbed base ignores; the instance is populated by hand below
        const npc = new (NPCData as unknown as new () => InstanceType<typeof NPCData>)();
        npc.psy = { rating: 4, sustained: 1, class: 'unbound', hasFocus: true, currentRating: 0 };
        npc._preparePsy();
        expect(npc.psy.currentRating).toBe(3);
        expect(npc.psy.rating).toBe(4);
    });
});
