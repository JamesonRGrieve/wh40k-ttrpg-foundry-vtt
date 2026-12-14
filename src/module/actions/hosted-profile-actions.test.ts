import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostNameOf, toggleHosting } from './hosted-profile-actions.ts';

/** An owned item as the fakes store it. */
interface FakeItem {
    id: string;
    name: string;
    type: string;
    system: object;
    flags: Record<string, object>;
}
/** The stored characteristics, size and tier of a fake actor. */
interface FakeSystem {
    tier: string;
    size: number;
    characteristics: Record<string, { base: number }>;
    wounds: { max: number; value: number; critical: number };
}

const item = (id: string, name: string, type: string, system: object = {}): FakeItem => ({ id, name, type, system, flags: {} });
const HOSTING = { hosting: { enabled: true, tier: 'elite', keptItems: ['Spit'] } };

/** An actor that applies the updates the swap writes to it. */
class FakeActor {
    flags: Record<string, Record<string, object>> = {};
    _source: { system: FakeSystem };
    readonly isToken = true;
    readonly token: { width: number; height: number; parent: { grid: { distance: number; units: string } }; update: (data: object) => Promise<void> };

    constructor(readonly id: string, readonly name: string, public system: FakeSystem, public items: FakeItem[]) {
        const token = {
            width: 0.75,
            height: 0.75,
            parent: { grid: { distance: 1, units: 'm' } },
            update: async (data: object): Promise<void> => {
                Object.assign(token, data);
                return Promise.resolve();
            },
        };
        this.token = token;
        this._source = { system: this.system };
        for (const owned of items) this.#storable(owned);
    }

    /** Give an item the `toObject` the swap stores it through. */
    #storable(owned: FakeItem): void {
        const { id, name, type, system } = owned;
        Object.assign(owned, { toObject: () => ({ _id: id, name, type, system, flags: { ...owned.flags } }) });
    }

    async update(data: { flags?: Record<string, Record<string, object>>; system?: Partial<FakeSystem> }): Promise<void> {
        const { flags: written = {}, system: { wounds, ...rest } = {} } = data;
        for (const [scope, flags] of Object.entries(written)) this.flags[scope] = { ...this.flags[scope], ...flags };
        this.system = { ...this.system, ...rest, wounds: { ...this.system.wounds, ...wounds } };
        this._source = { system: this.system };
        return Promise.resolve();
    }

    async unsetFlag(scope: string, key: string): Promise<void> {
        const { [key]: _removed, ...rest } = this.flags[scope] ?? {};
        this.flags[scope] = rest;
        return Promise.resolve();
    }

    async deleteEmbeddedDocuments(_type: string, ids: string[]): Promise<void> {
        this.items = this.items.filter((owned) => !ids.includes(owned.id));
        return Promise.resolve();
    }

    async createEmbeddedDocuments(_type: string, data: Array<FakeItem & { _id: string }>, options?: { keepId: boolean }): Promise<void> {
        for (const { _id, name, type, system, flags } of data) {
            const created = { id: options?.keepId === true ? _id : `new-${_id}`, name, type, system, flags };
            this.#storable(created);
            this.items.push(created);
        }
        return Promise.resolve();
    }
}

const warn = vi.fn();
let worm: FakeActor;
let corpse: FakeActor;
let targets: Set<{ actor: FakeActor }>;

/** Press the hosting trait's button. */
async function press(): Promise<void> {
    const trait = worm.items.find((owned) => owned.id === 'enter');
    if (trait === undefined) throw new Error('the hosting trait is gone');
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's Actor and Item documents cannot be constructed here; the fakes implement the slice the swap writes through
    await toggleHosting(worm as unknown as Actor.Implementation, trait as unknown as Item.Implementation);
}

beforeEach(() => {
    const body = (base: number): FakeSystem['characteristics'] => ({ strength: { base }, toughness: { base }, agility: { base } });
    worm = new FakeActor('worm', 'Worm', { tier: 'troop', size: 2, characteristics: body(25), wounds: { max: 8, value: 3, critical: 0 } }, [
        item('enter', 'Enter Body', 'trait', HOSTING),
        item('crawl', 'Crawler', 'trait'),
        item('spit', 'Spit', 'weapon'),
        item('fangs', 'Fangs', 'weapon'),
    ]);
    corpse = new FakeActor('corpse', 'Dead Guard', { tier: 'troop', size: 4, characteristics: body(40), wounds: { max: 12, value: 12, critical: 4 } }, [
        item('rifle', 'Rifle', 'weapon'),
        item('sturdy', 'Sturdy', 'trait'),
        item('flak', 'Flak Vest', 'armour'),
    ]);
    targets = new Set([{ actor: corpse }]);
    vi.stubGlobal('game', { user: { isGM: true, targets }, i18n: { localize: (key: string) => key, format: (key: string) => key } });
    vi.stubGlobal('ui', { notifications: { warn, info: vi.fn() } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    warn.mockClear();
});

describe('entering a body (#763)', () => {
    it("takes the host's profile, traits, weapons and footprint, and keeps its own wounds", async () => {
        await press();
        expect(worm.system).toMatchObject({ tier: 'elite', size: 4, characteristics: { strength: { base: 40 } }, wounds: { value: 3 } });
        expect(worm.items.map((owned) => owned.name)).toEqual(['Enter Body', 'Spit', 'Rifle', 'Sturdy']);
        expect(worm.token).toMatchObject({ width: 1, height: 1 });
        // The host itself is untouched.
        expect(corpse.items).toHaveLength(3);
    });

    it('leaving restores its own profile and items, healed', async () => {
        await press();
        await press();
        expect(worm.system).toMatchObject({ tier: 'troop', size: 2, characteristics: { strength: { base: 25 } }, wounds: { value: 8, critical: 0 } });
        expect(worm.items.map((owned) => owned.id).sort()).toEqual(['crawl', 'enter', 'fangs', 'spit']);
        expect(worm.token).toMatchObject({ width: 0.75, height: 0.75 });
        // eslint-disable-next-line no-restricted-syntax -- boundary: the fake stands in for Foundry's Actor document, as in press()
        expect(hostNameOf(worm as unknown as Actor.Implementation)).toBeNull();
    });

    it('leaving puts everything back even when entering was cut short', async () => {
        worm.createEmbeddedDocuments = async () => Promise.reject(new Error('lost connection'));
        await expect(press()).rejects.toThrow('lost connection');
        Reflect.deleteProperty(worm, 'createEmbeddedDocuments');
        await press();
        expect(worm.items.map((owned) => owned.id).sort()).toEqual(['crawl', 'enter', 'fangs', 'spit']);
    });

    it('needs one targeted creature, and the GM', async () => {
        targets.clear();
        await press();
        expect(warn).toHaveBeenCalledWith('WH40K.Hosting.TargetOne');
        targets.add({ actor: worm });
        await press();
        expect(warn).toHaveBeenCalledTimes(2);
        Object.assign(game.user, { isGM: false });
        targets.clear();
        targets.add({ actor: corpse });
        await press();
        expect(worm.system.size).toBe(2);
    });
});
