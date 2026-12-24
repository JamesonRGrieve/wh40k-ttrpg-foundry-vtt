import { afterAll, describe, expect, it } from 'vitest';
import type { WH40KBaseActor } from '../../documents/base-actor.ts';
import { installFoundryDataStub } from '../../testing/foundry-data-stub.ts';

let nextId = 0;
const restore = installFoundryDataStub({ utils: { randomID: () => `id-${nextId++}`, mergeObject: Object.assign } });
afterAll(restore);

interface CreatedItem {
    id: string;
    name: string;
    type: string;
    system: object;
}

/**
 * An actor that creates items the way Foundry's server does: it returns them in
 * another order than asked, gives a new ID unless told to keep one, and leaves
 * out an item a hook refused.
 */
function grantTarget(refused: string | null = null): { actor: WH40KBaseActor; created: CreatedItem[] } {
    const created: CreatedItem[] = [];
    const actor = {
        items: created,
        createEmbeddedDocuments: async (
            _type: string,
            data: Array<Omit<CreatedItem, 'id'> & { _id: string }>,
            options?: { keepId?: boolean },
        ): Promise<CreatedItem[]> => {
            const made = data
                .filter((entry) => entry.name !== refused)
                .map(({ _id, name, type, system }, index) => ({ id: options?.keepId === true ? _id : `server-${index}`, name, type, system }))
                .reverse();
            created.push(...made);
            return Promise.resolve(made);
        },
    };
    // eslint-disable-next-line no-restricted-syntax -- test double: the grant reads only `items` and `createEmbeddedDocuments` of the actor document
    return { actor: actor as unknown as WH40KBaseActor, created };
}

const SOURCES = ['Alpha', 'Beta', 'Gamma'].map((name) => ({ uuid: `Item.${name.toLowerCase()}`, name }));

/** An item grant of the three sources, with the document lookup replaced. */
async function threeItemGrant(): Promise<InstanceType<(typeof import('./item-grant.ts'))['default']>> {
    const { default: ItemGrantData } = await import('./item-grant.ts');
    const grant = Object.create(ItemGrantData.prototype) as InstanceType<typeof ItemGrantData>;
    return Object.assign(grant, {
        items: SOURCES.map(({ uuid }) => ({ uuid, optional: false })),
        optional: false,
        applied: {},
        _createGrantFlags: () => ({}),
        _fetchItem: async (uuid: string) => {
            const name = SOURCES.find((source) => source.uuid === uuid)?.name;
            return Promise.resolve({ name, type: 'gear', system: {}, toObject: () => ({ _id: `source-${uuid}`, name, type: 'gear', system: {} }) });
        },
    });
}

/** The name of the item each recorded UUID points at. */
function namesByUuid(applied: object, created: readonly CreatedItem[]): Record<string, string | undefined> {
    return Object.fromEntries(Object.entries(applied).map(([uuid, id]) => [uuid, created.find((item) => item.id === id)?.name]));
}

describe('ItemGrantData', () => {
    it('has a default ItemGrantData symbol exported', async () => {
        const mod = await import('./item-grant.ts');
        expect(mod.default).toBeTruthy();
    });

    it('records each granted item under its own source, whatever order Foundry returns them in', async () => {
        const grant = await threeItemGrant();
        const { actor, created } = grantTarget();
        const result = await grant.apply(actor);
        expect(result.errors).toEqual([]);
        expect(namesByUuid(result.applied, created)).toEqual({ 'Item.alpha': 'Alpha', 'Item.beta': 'Beta', 'Item.gamma': 'Gamma' });
    });

    it('a refused item does not shift the records of the others', async () => {
        const grant = await threeItemGrant();
        const { actor, created } = grantTarget('Beta');
        const result = await grant.apply(actor);
        expect(namesByUuid(result.applied, created)).toEqual({ 'Item.alpha': 'Alpha', 'Item.gamma': 'Gamma' });
    });

    it('restores each item under its own source', async () => {
        const grant = await threeItemGrant();
        const { actor, created } = grantTarget();
        const items = SOURCES.map(({ uuid, name }) => ({ uuid, data: { _id: `old-${name}`, name, type: 'gear', system: {} } }));
        const result = await grant.restore(actor, { items });
        expect(namesByUuid(result.applied, created)).toEqual({ 'Item.alpha': 'Alpha', 'Item.beta': 'Beta', 'Item.gamma': 'Gamma' });
    });
});
