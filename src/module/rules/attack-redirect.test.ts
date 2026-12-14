import { describe, expect, it } from 'vitest';
import {
    cardRetiresAttack,
    isFumble,
    readRedirectButton,
    readRedirectForm,
    readRedirectRequest,
    type RedirectEntry,
    redirectControls,
    withoutLastRedirect,
    withRedirect,
    withRetiredId,
} from './attack-redirect.ts';

const attacker = { uuid: 'Actor.gunner', name: 'Gunner' };
const toCultist: RedirectEntry = { kind: 'retarget', fromUuid: 'Actor.ork', fromName: 'Ork', toUuid: 'Scene.s.Token.c.Actor.cultist', toName: 'Cultist' };
const toSelf: RedirectEntry = { kind: 'self', fromUuid: toCultist.toUuid, fromName: 'Cultist', toUuid: attacker.uuid, toName: attacker.name };

describe('readRedirectRequest (#783)', () => {
    it('reads a retarget, a hit self and an undo', () => {
        expect(readRedirectRequest({ attackId: 'a1', kind: 'retarget', targetUuid: 'Actor.x', targetName: 'X', reroll: true })).toEqual({
            attackId: 'a1',
            kind: 'retarget',
            targetUuid: 'Actor.x',
            targetName: 'X',
            reroll: true,
        });
        expect(readRedirectRequest({ attackId: 'a1', kind: 'self', targetUuid: 'Actor.gunner', targetName: 'Gunner' })?.reroll).toBe(false);
        // An undo carries no target and never re-rolls, whatever the flag says.
        expect(readRedirectRequest({ attackId: 'a1', kind: 'undo', targetUuid: 'Actor.x', reroll: true })).toEqual({
            attackId: 'a1',
            kind: 'undo',
            targetUuid: '',
            targetName: '',
            reroll: false,
        });
    });

    it('rejects an absent or malformed flag', () => {
        expect(readRedirectRequest(undefined)).toBeNull();
        expect(readRedirectRequest({ kind: 'retarget', targetUuid: 'Actor.x' })).toBeNull();
        expect(readRedirectRequest({ attackId: 'a1', kind: 'teleport', targetUuid: 'Actor.x' })).toBeNull();
        // A redirect must name where it goes.
        expect(readRedirectRequest({ attackId: 'a1', kind: 'retarget', targetUuid: '' })).toBeNull();
    });
});

describe('the redirect history (#783)', () => {
    it('appends each redirect and undoes the last, back to where it came from', () => {
        const history = withRedirect(withRedirect([], toCultist), toSelf);
        expect(history).toEqual([toCultist, toSelf]);
        const { history: after, undone } = withoutLastRedirect(history);
        expect(undone).toBe(toSelf);
        expect(after).toEqual([toCultist]);
        expect(undone?.fromUuid).toBe(toCultist.toUuid);
    });

    it('has nothing to undo when the attack was never redirected', () => {
        expect(withoutLastRedirect([])).toEqual({ history: [], undone: null });
    });

    it('never mutates the history it is given', () => {
        const history: readonly RedirectEntry[] = [toCultist];
        withRedirect(history, toSelf);
        withoutLastRedirect(history);
        expect(history).toEqual([toCultist]);
    });
});

describe('redirectControls (#783)', () => {
    it('is shown prominently on a jam, an Overheat or Perils of the Warp', () => {
        expect(isFumble(['jam'])).toBe(true);
        expect(isFumble(['overheat'])).toBe(true);
        expect(isFumble(['perils-of-the-warp'])).toBe(true);
        expect(isFumble(['psychic-phenomena', 'weapon-broken'])).toBe(false);
        expect(redirectControls(attacker, ['jam'], [])?.prominent).toBe(true);
        expect(redirectControls(attacker, [], [])?.prominent).toBe(false);
    });

    it('logs each redirect and offers Undo once there is one', () => {
        expect(redirectControls(attacker, [], [])).toEqual({ attackerUuid: attacker.uuid, attackerName: 'Gunner', prominent: false, log: [], canUndo: false });
        expect(redirectControls(attacker, [], [toCultist])).toMatchObject({ log: [toCultist], canUndo: true });
    });

    it('is absent for an attack with no attacker', () => {
        expect(redirectControls(null, ['jam'], [])).toBeNull();
        expect(redirectControls({ uuid: '', name: '' }, [], [])).toBeNull();
    });
});

describe('retired attack ids (#783)', () => {
    it('lists each id the attack had before a redirect', () => {
        expect(withRetiredId('', 'a1')).toBe('a1');
        expect(withRetiredId('a1', 'b2')).toBe('a1 b2');
    });

    it('tells an old prompt its attack went elsewhere, and no other', () => {
        const card = '<div data-redirect-controls><span hidden data-retired-attacks="a1 b2"></span></div>';
        expect(cardRetiresAttack(card, 'a1')).toBe(true);
        expect(cardRetiresAttack(card, 'b2')).toBe(true);
        // The current id, a prefix of a retired one, and a card that retired nothing.
        expect(cardRetiresAttack(card, 'c3')).toBe(false);
        expect(cardRetiresAttack(card, 'a')).toBe(false);
        expect(cardRetiresAttack('<div data-redirect-controls></div>', 'a1')).toBe(false);
        expect(cardRetiresAttack(card, '')).toBe(false);
    });
});

describe('the card controls and the Retarget dialog (#783)', () => {
    it("reads a control's data", () => {
        expect(readRedirectButton({ rollId: 'a1', redirect: 'self', attackerUuid: attacker.uuid, attackerName: 'Gunner' })).toEqual({
            attackId: 'a1',
            kind: 'self',
            attackerUuid: attacker.uuid,
            attackerName: 'Gunner',
        });
        expect(readRedirectButton({ rollId: 'a1', redirect: 'retarget' })?.kind).toBe('retarget');
        expect(readRedirectButton({ redirect: 'self' })).toBeNull();
        expect(readRedirectButton({ rollId: 'a1', redirect: 'nowhere' })).toBeNull();
    });

    it('takes only a token the dialog offered', () => {
        const options = [
            { uuid: 'Actor.ork', name: 'Ork', selected: true },
            { uuid: 'Scene.s.Token.c.Actor.cultist', name: 'Cultist', selected: false },
        ];
        expect(readRedirectForm({ target: 'Scene.s.Token.c.Actor.cultist', reroll: true }, options)).toEqual({
            targetUuid: 'Scene.s.Token.c.Actor.cultist',
            targetName: 'Cultist',
            reroll: true,
        });
        expect(readRedirectForm({ target: 'Actor.elsewhere', reroll: false }, options)).toBeNull();
    });
});
