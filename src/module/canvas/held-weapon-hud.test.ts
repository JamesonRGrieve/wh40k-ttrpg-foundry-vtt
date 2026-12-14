import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canDropHeld, heldDropButton } from './held-weapon-hud.ts';

vi.mock('../actions/weapon-readiness-actions.ts', () => ({ dropHeldWeapons: vi.fn() }));

function weapon(equipped: boolean): { type: string; system: { state: { equipped: boolean } } } {
    return { type: 'weapon', system: { state: { equipped } } };
}

describe('canDropHeld (#778)', () => {
    it('offers the drop to an owner holding a weapon', () => {
        expect(canDropHeld({ isOwner: true, items: [weapon(false), weapon(true)] })).toBe(true);
    });

    it('hides it from a user who does not own the actor', () => {
        expect(canDropHeld({ isOwner: false, items: [weapon(true)] })).toBe(false);
    });

    it('hides it when nothing is in hand', () => {
        expect(canDropHeld({ isOwner: true, items: [weapon(false)] })).toBe(false);
        expect(canDropHeld({ isOwner: true, items: [{ type: 'armour', system: { state: { equipped: true } } }] })).toBe(false);
    });

    it('hides it for a token with no actor', () => {
        expect(canDropHeld(null)).toBe(false);
        expect(canDropHeld(undefined)).toBe(false);
    });
});

describe('heldDropButton (#778)', () => {
    beforeEach(() => {
        vi.stubGlobal('game', { i18n: { localize: (key: string) => key } });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('is a core HUD control labelled from the langpack', () => {
        const button = heldDropButton(() => undefined);
        expect(button.classList.contains('control-icon')).toBe(true);
        expect(button.dataset['action']).toBe('dropHeld');
        expect(button.title).toBe('WH40K.HeldDrop.DropHeldTip');
        expect(button.getAttribute('aria-label')).toBe('WH40K.HeldDrop.DropHeld');
    });

    it('runs the drop when pressed', () => {
        const onClick = vi.fn();
        heldDropButton(onClick).click();
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});
