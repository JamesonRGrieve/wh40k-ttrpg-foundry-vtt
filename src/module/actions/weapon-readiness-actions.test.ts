import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionBudgetView } from '../rules/action-budget.ts';
import { actionBudgetForActor, spendActionForActor } from '../rules/action-economy.ts';
import { droppedItemsOnScene, type FlaggedItemLike, type ReadyActor, type ReadyWeapon, readyWeapon } from './weapon-readiness-actions.ts';

vi.mock('../rules/action-economy.ts', () => ({
    actionBudgetForActor: vi.fn(),
    refundActionForActor: vi.fn(),
    spendActionForActor: vi.fn(),
}));
vi.mock('../managers/item-drop-manager.ts', () => ({ ItemDropManager: {} }));
vi.mock('../integrations/item-piles.ts', () => ({ removeItemsFromItemPile: vi.fn() }));

const budgetMock = vi.mocked(actionBudgetForActor);
const spendMock = vi.mocked(spendActionForActor);

function budget(halfRemaining: number): ActionBudgetView {
    return { fullAvailable: false, halfRemaining, reactionRemaining: 1, evasionRemaining: 1, freeSpent: 0, usedPoints: 2 - halfRemaining, actionLimit: 'none' };
}

class WeaponStub implements ReadyWeapon {
    readonly type = 'weapon';
    readonly updates: object[] = [];
    system: { isTwoHanded: boolean; state: { equipped: boolean } };

    constructor(readonly name: string, equipped: boolean, isTwoHanded = false) {
        this.system = { isTwoHanded, state: { equipped } };
    }

    async update(data: { 'system.state.equipped': boolean }): Promise<this> {
        this.updates.push(data);
        await Promise.resolve();
        return this;
    }
}

function gunner(weapons: WeaponStub[], hands?: number): ReadyActor {
    return { id: 'a1', name: 'Sergeant Hale', items: weapons, system: hands === undefined ? {} : { hands }, token: null };
}

interface Notifications {
    warn: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
}

let notifications: Notifications;

function stubGame(isGM: boolean): void {
    notifications = { warn: vi.fn(), info: vi.fn() };
    vi.stubGlobal('game', {
        user: { isGM },
        i18n: { lang: 'en', localize: (key: string) => key, format: (key: string) => key },
    });
    vi.stubGlobal('ui', { notifications });
}

beforeEach(() => {
    budgetMock.mockReset();
    spendMock.mockReset();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('readyWeapon (#778)', () => {
    it('draws out of combat without spending', async () => {
        stubGame(false);
        budgetMock.mockReturnValue(null);
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([laspistol]), laspistol)).toBe(true);
        expect(laspistol.updates).toEqual([{ 'system.state.equipped': true }]);
        expect(spendMock).not.toHaveBeenCalled();
    });

    it('draws in combat for a Half Action', async () => {
        stubGame(false);
        budgetMock.mockReturnValue(budget(2));
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([laspistol]), laspistol)).toBe(true);
        expect(spendMock).toHaveBeenCalledWith('a1', 'half', null);
    });

    it('stows in combat for a Half Action too', async () => {
        stubGame(false);
        budgetMock.mockReturnValue(budget(1));
        const autogun = new WeaponStub('Autogun', true, true);
        expect(await readyWeapon(gunner([autogun]), autogun)).toBe(true);
        expect(autogun.updates).toEqual([{ 'system.state.equipped': false }]);
        expect(spendMock).toHaveBeenCalledWith('a1', 'half', null);
    });

    it('refuses a player with no Half Action left, changing nothing', async () => {
        stubGame(false);
        budgetMock.mockReturnValue(budget(0));
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([laspistol]), laspistol)).toBe(false);
        expect(laspistol.updates).toEqual([]);
        expect(spendMock).not.toHaveBeenCalled();
        expect(notifications.warn).toHaveBeenCalledWith('WH40K.Ready.NoHalfAction');
    });

    it('lets the GM draw with no Half Action left, spending nothing and saying so', async () => {
        stubGame(true);
        budgetMock.mockReturnValue(budget(0));
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([laspistol]), laspistol)).toBe(true);
        expect(laspistol.updates).toEqual([{ 'system.state.equipped': true }]);
        expect(spendMock).not.toHaveBeenCalled();
        expect(notifications.info).toHaveBeenCalledWith('WH40K.Ready.Override');
    });

    it('refuses a draw the hands cannot take, before reading the budget (#418)', async () => {
        stubGame(true);
        budgetMock.mockReturnValue(budget(2));
        const autogun = new WeaponStub('Autogun', true, true);
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([autogun, laspistol]), laspistol)).toBe(false);
        expect(laspistol.updates).toEqual([]);
        expect(budgetMock).not.toHaveBeenCalled();
        expect(notifications.warn).toHaveBeenCalledWith('WH40K.Combat.HandBudgetExceeded.One');
    });

    it('reads the hands an actor declares', async () => {
        stubGame(false);
        budgetMock.mockReturnValue(null);
        const autogun = new WeaponStub('Autogun', true, true);
        const laspistol = new WeaponStub('Laspistol', false);
        expect(await readyWeapon(gunner([autogun, laspistol], 3), laspistol)).toBe(true);
    });
});

describe('droppedItemsOnScene (#778)', () => {
    class PileItem implements FlaggedItemLike {
        readonly flags: object;

        constructor(readonly name: string, stamp: object | undefined) {
            this.flags = stamp === undefined ? {} : { 'wh40k-rpg': { heldDrop: stamp } };
        }
    }

    const ours = new PileItem('Autogun', { dropId: 'd1', actorUuid: 'Actor.a1' });
    const earlier = new PileItem('Knife', { dropId: 'd0', actorUuid: 'Actor.a1' });
    const loose = new PileItem('Rope', undefined);
    const pile = { id: 'p1', actor: { items: [loose, ours] } };
    const other = { id: 'p2', actor: { items: [earlier] } };
    const empty = { id: 'p3', actor: null };

    it("finds the drop's weapons and the pile each lies on", () => {
        expect(droppedItemsOnScene([empty, other, pile], 'd1')).toEqual([{ token: pile, item: ours }]);
    });

    it('finds nothing for a drop no longer on the scene', () => {
        expect(droppedItemsOnScene([empty, other, pile], 'gone')).toEqual([]);
    });
});
