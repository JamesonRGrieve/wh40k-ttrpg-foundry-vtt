import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { critMovementFromCard, tokenCentre } from './crit-movement-controls.ts';

/**
 * The GM's Move Token button on a damage card whose Critical Effect throws the target
 * (#767). The scene and the wall-collision backend are stubbed at the Foundry boundary; the
 * token writes are what is asserted. The wall test is the target token's own `checkCollision`. Grid: 100 px = 1 m. The attacker stands 3 m west of
 * the target.
 */
describe('critMovementFromCard', () => {
    const updates: object[][] = [];

    /** The card's Move button for a rolled movement. */
    function moveButton(data: { direction: string; metres: string; scatter?: string; attackerUuid?: string }): HTMLButtonElement {
        const button = document.createElement('button');
        Object.assign(button.dataset, { targetUuid: 'Actor.t', targetName: 'Target', attackerUuid: 'Actor.a', scatter: '0', ...data });
        return button;
    }

    /** The paths the target token was asked to test against its walls. */
    const tested: Array<{ to: object; origin: object }> = [];

    /** Stub the scene; `wallAt` is the first point a wall blocks on any path (null: none). */
    function stubFoundry(isGM: boolean, wallAt: { x: number; y: number } | null = null, rotation = 0): void {
        const checkCollision = (to: object, options: { origin: object }): { x: number; y: number } | null => {
            tested.push({ to, origin: options.origin });
            return wallAt;
        };
        vi.stubGlobal('game', { user: { isGM }, i18n: { localize: (key: string) => key, format: (key: string) => key } });
        vi.stubGlobal('ui', { notifications: { warn: vi.fn(), info: vi.fn() } });
        vi.stubGlobal('canvas', {
            scene: {
                grid: { size: 100, distance: 1 },
                tokens: [
                    { id: 't', x: 500, y: 500, width: 1, height: 1, rotation, actor: { uuid: 'Actor.t' }, object: { checkCollision } },
                    { id: 'a', x: 200, y: 500, width: 1, height: 1, rotation: 0, actor: { uuid: 'Actor.a' }, object: null },
                ],
                updateEmbeddedDocuments: async (_name: string, list: object[]): Promise<void> => {
                    updates.push(list);
                    return Promise.resolve();
                },
            },
        });
    }

    beforeEach(() => {
        updates.length = 0;
        tested.length = 0;
    });
    afterEach(() => vi.unstubAllGlobals());

    it("finds a token's centre from its grid size", () => {
        expect(tokenCentre({ x: 500, y: 500, width: 1, height: 1 }, 100)).toEqual({ x: 550, y: 550 });
        expect(tokenCentre({ x: 0, y: 0, width: 2, height: 3 }, 50)).toEqual({ x: 50, y: 75 });
    });

    it('only the GM moves the token', async () => {
        stubFoundry(false);
        await critMovementFromCard(moveButton({ direction: 'away', metres: '3' }));
        expect(updates).toEqual([]);
        expect(ui.notifications.warn).toHaveBeenCalledOnce();
    });

    it('throws the token straight away from the attacker, and spends the button', async () => {
        stubFoundry(true);
        const button = moveButton({ direction: 'away', metres: '3' });
        await critMovementFromCard(button);
        expect(updates).toEqual([[{ _id: 't', x: 800, y: 500 }]]);
        expect(button.disabled).toBe(true);
        expect(ui.notifications.info).toHaveBeenCalledWith('WH40K.CriticalDamage.Movement.Done');
    });

    it('moves along the scatter roll, read against the line of the attack', async () => {
        stubFoundry(true);
        // 4 is to the right of the line of the attack: the attack runs east, so south on the scene.
        await critMovementFromCard(moveButton({ direction: 'scatter', metres: '2', scatter: '4' }));
        expect(updates).toEqual([[{ _id: 't', x: 500, y: 700 }]]);
    });

    it('stops half a square short of a wall in the way', async () => {
        stubFoundry(true, { x: 700, y: 550 });
        await critMovementFromCard(moveButton({ direction: 'away', metres: '3' }));
        // The centre stops at 650, half a square before the wall at 700.
        expect(updates).toEqual([[{ _id: 't', x: 600, y: 500 }]]);
        expect(ui.notifications.info).toHaveBeenCalledWith('WH40K.CriticalDamage.Movement.Blocked');
        // The target's own token tests the path, centre to centre, so its level's walls count.
        expect(tested).toEqual([{ origin: { x: 550, y: 550 }, to: { x: 850, y: 550 } }]);
    });

    it('with no attacker on the scene, throws the target backwards from the way it faces', async () => {
        // Rotation 0 faces south (Foundry's token facing), so backwards is north.
        stubFoundry(true, null, 0);
        await critMovementFromCard(moveButton({ direction: 'away', metres: '2', attackerUuid: 'Actor.gone' }));
        expect(updates).toEqual([[{ _id: 't', x: 500, y: 300 }]]);
    });

    it('warns and moves nothing when the target has no token on the scene', async () => {
        stubFoundry(true);
        const button = moveButton({ direction: 'away', metres: '3' });
        button.dataset['targetUuid'] = 'Actor.elsewhere';
        await critMovementFromCard(button);
        expect(updates).toEqual([]);
        expect(ui.notifications.warn).toHaveBeenCalledWith('WH40K.CriticalDamage.Movement.NoToken');
        expect(button.disabled).toBe(false);
    });
});
