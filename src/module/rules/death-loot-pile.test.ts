import { beforeEach, describe, expect, it, vi } from 'vitest';

const piles: Array<{ items: object[]; look: { name: string; img: string; width: number; height: number } }> = [];
let pilesSucceed = true;
vi.mock('../integrations/item-piles.ts', () => ({
    createCorpsePile: async (
        items: object[],
        _position: object,
        _scene: string | undefined,
        look: { name: string; img: string; width: number; height: number },
    ) => {
        piles.push({ items, look });
        return Promise.resolve(pilesSucceed);
    },
}));

const { convertDeadActorToPile } = await import('./death-loot.ts');

/** A dead creature with a laspistol, a talent, and its flags kept in memory. */
function deadCreature(): Parameters<typeof convertDeadActorToPile>[0] & { flagValues: Map<string, boolean> } {
    const flagValues = new Map<string, boolean>();
    return {
        flagValues,
        name: 'Corpse-Crawler',
        type: 'dh2-npc',
        statuses: new Set(['dead']),
        items: [
            { name: 'Laspistol', type: 'weapon', toObject: () => ({ name: 'Laspistol' }) },
            { name: 'Sound Constitution', type: 'talent', toObject: () => ({ name: 'Sound Constitution' }) },
        ],
        getFlag: (_scope: string, key: string) => flagValues.get(key),
        setFlag: async (_scope: string, key: string, value: boolean) => {
            flagValues.set(key, value);
            return Promise.resolve(value);
        },
    } as Parameters<typeof convertDeadActorToPile>[0] & { flagValues: Map<string, boolean> };
}

describe('a dead creature becomes one loot pile wearing its token', () => {
    beforeEach(() => {
        piles.length = 0;
        pilesSucceed = true;
    });

    it('makes one pile with the token art, name and size, holding only the loot, and hides the body', async () => {
        const hidden: boolean[] = [];
        const token = {
            x: 300,
            y: 400,
            name: 'Corpse-Crawler',
            texture: { src: 'art/crawler.webp' },
            width: 2,
            height: 2,
            update: async (data: { hidden: boolean }) => {
                hidden.push(data.hidden);
                return Promise.resolve(undefined);
            },
        };
        await expect(convertDeadActorToPile(deadCreature(), token, true)).resolves.toBe(true);
        expect(piles).toHaveLength(1);
        expect(piles[0]?.look).toEqual({ name: 'Corpse-Crawler', img: 'art/crawler.webp', width: 2, height: 2 });
        expect(piles[0]?.items).toEqual([{ name: 'Laspistol' }]);
        expect(hidden).toEqual([true]);
    });

    it('releases the body for a later try when Item Piles refuses', async () => {
        pilesSucceed = false;
        const creature = deadCreature();
        await expect(convertDeadActorToPile(creature, { x: 0, y: 0 }, true)).resolves.toBe(false);
        expect(creature.flagValues.get('deathLooted')).toBe(false);
    });
});
