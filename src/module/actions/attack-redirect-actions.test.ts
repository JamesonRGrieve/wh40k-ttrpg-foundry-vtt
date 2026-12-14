import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WH40KBaseActor } from '../documents/base-actor.ts';
import type { RedirectEntry, RedirectRequest } from '../rules/attack-redirect.ts';
import { applyRedirect, applyRedirectFromMessage, type RedirectableAction, redirectTargetOptions, wireRedirectControls } from './attack-redirect-actions.ts';

/** Stands in for Foundry's Actor class, so `instanceof Actor` holds for the stub actors. */
class ActorStub {
    constructor(readonly uuid: string, readonly name: string) {}
}

const ork = new ActorStub('Actor.ork', 'Ork');
const cultist = new ActorStub('Scene.s.Token.c.Actor.cultist', 'Cultist');
const gunner = new ActorStub('Actor.gunner', 'Gunner');
const byUuid = new Map([ork, cultist, gunner].map((actor) => [actor.uuid, actor]));

/** An attack this client holds: it records each redirect it is told to make. */
interface RedirectCall {
    target: string | null;
    history: RedirectEntry[];
    reroll: boolean;
}

function attack(target: ActorStub | null, redirects: RedirectEntry[] = []): RedirectableAction & { calls: RedirectCall[] } {
    const calls: RedirectCall[] = [];
    const state: { rollData: { targetActor: { uuid: string | null; name: string } | null }; redirects: RedirectEntry[] } = {
        rollData: { targetActor: target },
        redirects,
    };
    return {
        calls,
        get rollData() {
            return state.rollData;
        },
        get redirects() {
            return state.redirects;
        },
        redirectTo: vi.fn(async (next: WH40KBaseActor | null, history: RedirectEntry[], reroll: boolean) => {
            calls.push({ target: next?.uuid ?? null, history, reroll });
            state.rollData.targetActor = next;
            state.redirects = history;
            return Promise.resolve();
        }),
    };
}

const retarget = (targetUuid: string, reroll = false): RedirectRequest => ({ attackId: 'a1', kind: 'retarget', targetUuid, targetName: 'X', reroll });

let isGM = true;
const warn = vi.fn();

beforeEach(() => {
    isGM = true;
    vi.stubGlobal('Actor', ActorStub);
    vi.stubGlobal('fromUuid', async (uuid: string) => Promise.resolve(byUuid.get(uuid) ?? null));
    vi.stubGlobal('game', {
        get user() {
            return { isGM };
        },
        i18n: { localize: (key: string): string => key, format: (key: string): string => key },
    });
    vi.stubGlobal('ui', { notifications: { warn } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('applyRedirect (#783)', () => {
    it('sends the attack at the new target and logs where it came from', async () => {
        const action = attack(ork);
        await applyRedirect(action, retarget(cultist.uuid));
        expect(action.calls).toEqual([
            {
                target: cultist.uuid,
                history: [{ kind: 'retarget', fromUuid: ork.uuid, fromName: 'Ork', toUuid: cultist.uuid, toName: 'Cultist' }],
                reroll: false,
            },
        ]);
    });

    it('passes a re-roll through, and hits the attacker on Hit self', async () => {
        const action = attack(ork);
        await applyRedirect(action, retarget(cultist.uuid, true));
        expect(action.calls.at(0)?.reroll).toBe(true);
        await applyRedirect(action, { attackId: 'a1', kind: 'self', targetUuid: gunner.uuid, targetName: 'Gunner', reroll: false });
        expect(action.calls.at(1)).toMatchObject({ target: gunner.uuid, reroll: false });
        expect(action.redirects.map((entry) => entry.kind)).toEqual(['retarget', 'self']);
    });

    it('undoes the last redirect, back to the target it left', async () => {
        const action = attack(ork);
        await applyRedirect(action, retarget(cultist.uuid));
        await applyRedirect(action, { attackId: 'a1', kind: 'undo', targetUuid: '', targetName: '', reroll: false });
        expect(action.calls.at(1)).toEqual({ target: ork.uuid, history: [], reroll: false });
        expect(action.rollData.targetActor).toBe(ork);
    });

    it('undoes back to no target when the attack had none', async () => {
        const action = attack(null);
        await applyRedirect(action, retarget(cultist.uuid));
        await applyRedirect(action, { attackId: 'a1', kind: 'undo', targetUuid: '', targetName: '', reroll: false });
        expect(action.calls.at(1)?.target).toBeNull();
    });

    it('does nothing on an undo with nothing to undo', async () => {
        const action = attack(ork);
        await applyRedirect(action, { attackId: 'a1', kind: 'undo', targetUuid: '', targetName: '', reroll: false });
        expect(action.calls).toEqual([]);
    });

    it('warns and leaves the attack alone when the target is gone', async () => {
        const action = attack(ork);
        await applyRedirect(action, retarget('Actor.deleted'));
        expect(action.calls).toEqual([]);
        expect(warn).toHaveBeenCalledWith('WH40K.Redirect.TargetMissing');
    });
});

describe('applyRedirectFromMessage (#783)', () => {
    function message(flag: RedirectRequest | undefined): ChatMessage {
        // eslint-disable-next-line no-restricted-syntax -- boundary: a ChatMessage stub carrying only getFlag, the one member the relay reads
        return { getFlag: () => flag } as unknown as ChatMessage;
    }

    it('applies a request for an attack this client holds', async () => {
        const action = attack(ork);
        applyRedirectFromMessage({ getActionData: (id) => (id === 'a1' ? action : null) }, message(retarget(cultist.uuid)));
        await vi.waitFor(() => {
            expect(action.calls).toHaveLength(1);
        });
    });

    it('ignores a request for an attack another client holds, and any other message', () => {
        const getActionData = vi.fn(() => null);
        applyRedirectFromMessage({ getActionData }, message(retarget(cultist.uuid)));
        expect(getActionData).toHaveBeenCalledWith('a1');
        getActionData.mockClear();
        applyRedirectFromMessage({ getActionData }, message(undefined));
        expect(getActionData).not.toHaveBeenCalled();
    });
});

describe('wireRedirectControls (#783)', () => {
    function card(): HTMLElement {
        const root = document.createElement('div');
        root.innerHTML = '<div data-redirect-controls><button class="roll-control__redirect" data-redirect="self" data-roll-id="a1"></button></div>';
        return root;
    }

    it('removes the controls for a player', () => {
        isGM = false;
        const root = card();
        wireRedirectControls({ getActionData: () => null }, root);
        expect(root.querySelector('[data-redirect-controls]')).toBeNull();
    });

    it('keeps them for the GM', () => {
        const root = card();
        wireRedirectControls({ getActionData: () => null }, root);
        expect(root.querySelector('.roll-control__redirect')).not.toBeNull();
    });
});

describe('redirectTargetOptions (#783)', () => {
    it("offers every token with an actor, by its token's name, the current target selected", () => {
        const tokens = [
            { actor: { uuid: ork.uuid }, document: { name: 'Ork Boy' } },
            { actor: null, document: { name: 'Crate' } },
            { actor: { uuid: cultist.uuid }, document: { name: null } },
        ];
        expect(redirectTargetOptions(tokens, ork.uuid)).toEqual([
            { uuid: ork.uuid, name: 'Ork Boy', selected: true },
            { uuid: cultist.uuid, name: '', selected: false },
        ]);
    });
});
