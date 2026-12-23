import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LightProfile } from '../rules/item-light.ts';
import { cycleItemLight, registerItemLightSync } from './item-light-actions.ts';

const GLOBE: LightProfile = { name: 'Globe', dim: 12, bright: 6, angle: 360, color: '', animation: '' };
const BEAM: LightProfile = { name: 'Beam', dim: 20, bright: 10, angle: 60, color: '', animation: '' };

interface LampState {
    activated: boolean;
    lightProfile: number;
    equipped: boolean;
}

interface Lamp {
    system: { modifiers: { light: LightProfile[] }; state: LampState };
    actor: Bearer | null;
    update: ReturnType<typeof vi.fn<(data: { system: { state: Partial<LampState> } }) => Promise<void>>>;
}

interface Bearer {
    isToken: boolean;
    token: { parent: { grid: { units: string } }; update: ReturnType<typeof vi.fn<(data: object) => Promise<void>>> };
    items: Lamp[];
}

/** A lone token holding one lamp. */
function lamp(state: Partial<LampState>, light: LightProfile[] = [GLOBE, BEAM]): Lamp & { actor: Bearer } {
    const bearer: Bearer = { isToken: true, token: { parent: { grid: { units: 'm' } }, update: vi.fn(async () => Promise.resolve()) }, items: [] };
    const item = {
        system: { modifiers: { light }, state: { activated: false, lightProfile: 0, equipped: true, ...state } },
        actor: bearer,
        update: vi.fn(async () => Promise.resolve()),
    };
    bearer.items.push(item);
    return item;
}

// eslint-disable-next-line no-restricted-syntax -- test: structural stand-in for a Foundry Item, which cannot be built under happy-dom
const asItem = (item: Lamp): Item.Implementation => item as unknown as Item.Implementation;

const handlers = new Map<string, (item: Lamp, changed: object) => void>();
let writer = true;

beforeEach(() => {
    writer = true;
    handlers.clear();
    vi.stubGlobal('Hooks', { on: (event: string, fn: (item: Lamp, changed: object) => void) => handlers.set(event, fn).size });
    vi.stubGlobal('game', {
        users: {
            get activeGM() {
                return { isSelf: writer };
            },
        },
    });
    registerItemLightSync();
});

afterEach(() => vi.unstubAllGlobals());

const LIT = { system: { state: { activated: true } } };

describe('cycleItemLight (#784)', () => {
    it('steps a lamp through off, each profile, and off again', async () => {
        const steps: Array<[Partial<LampState>, Partial<LampState>]> = [
            [{ activated: false }, { activated: true, lightProfile: 0 }],
            [
                { activated: true, lightProfile: 0 },
                { activated: true, lightProfile: 1 },
            ],
            [
                { activated: true, lightProfile: 1 },
                { activated: false, lightProfile: 0 },
            ],
        ];
        await Promise.all(
            steps.map(async ([before, after]) => {
                const item = lamp(before);
                await cycleItemLight(asItem(item));
                expect(item.update).toHaveBeenCalledWith({ system: { state: after } });
            }),
        );
    });

    it('takes a stowed lamp in hand as it is lit', async () => {
        const item = lamp({ equipped: false });
        await cycleItemLight(asItem(item));
        expect(item.update).toHaveBeenCalledWith({ system: { state: { activated: true, lightProfile: 0, equipped: true } } });
    });

    it('leaves an item that sheds no light alone', async () => {
        const item = lamp({}, []);
        await cycleItemLight(asItem(item));
        expect(item.update).not.toHaveBeenCalled();
    });
});

describe('registerItemLightSync (#784)', () => {
    it("lights the bearer's token from the lit profile, and darkens it when the lamp goes out", () => {
        const item = lamp({ activated: true, lightProfile: 1 });
        handlers.get('updateItem')?.(item, LIT);
        expect(item.actor.token.update.mock.lastCall?.[0]).toMatchObject({ light: { dim: 20, bright: 10, angle: 60 } });
        item.system.state.activated = false;
        handlers.get('updateItem')?.(item, { system: { state: { activated: false } } });
        expect(item.actor.token.update.mock.lastCall?.[0]).toMatchObject({ light: { dim: 0, bright: 0 } });
    });

    it('re-lights when a lit lamp is gained or lost', () => {
        const item = lamp({ activated: true });
        handlers.get('createItem')?.(item, {});
        handlers.get('deleteItem')?.(item, {});
        expect(item.actor.token.update).toHaveBeenCalledTimes(2);
    });

    it('puts a lit lamp out when it is stowed', () => {
        const item = lamp({ activated: true, equipped: false });
        handlers.get('updateItem')?.(item, { system: { state: { equipped: false } } });
        expect(item.update).toHaveBeenCalledWith({ system: { state: { activated: false } } });
        expect(item.actor.token.update).not.toHaveBeenCalled();
    });

    it('ignores a change that touches no light', () => {
        const item = lamp({ activated: true });
        handlers.get('updateItem')?.(item, { name: 'Old Lamp' });
        expect(item.actor.token.update).not.toHaveBeenCalled();
    });

    it('writes from one client only: the active GM', () => {
        writer = false;
        const item = lamp({ activated: true });
        handlers.get('updateItem')?.(item, LIT);
        handlers.get('createItem')?.(item, {});
        expect(item.actor.token.update).not.toHaveBeenCalled();
    });
});
