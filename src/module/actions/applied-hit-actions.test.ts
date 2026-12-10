import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { markAppliedHits, recordAppliedHit } from './applied-hit-actions.ts';

/** A damage card with one Assign Damage button per hit, as damage-roll-chat.hbs renders it. */
function card(hits: number): HTMLElement {
    const root = document.createElement('div');
    for (let index = 0; index < hits; index++) {
        root.insertAdjacentHTML(
            'beforeend',
            `<button class="roll-control__assign-damage" data-hit-index="${index}"><span class="material-icons">api</span><span>Assign Damage</span></button>`,
        );
    }
    return root;
}

function buttons(root: HTMLElement): HTMLButtonElement[] {
    return [...root.querySelectorAll<HTMLButtonElement>('.roll-control__assign-damage')];
}

/** The slice of a ChatMessage the recorder reads and writes. */
interface MessageStub {
    id: string;
    flags: Record<string, unknown>;
    canUserModify: (user: unknown, action: string) => boolean;
    getFlag: (scope: string, key: string) => unknown;
    setFlag: (scope: string, key: string, value: unknown) => Promise<unknown>;
}

function message(canModify: boolean, applied?: number[]): MessageStub {
    const flags: Record<string, unknown> = applied === undefined ? {} : { appliedHits: applied };
    return {
        id: 'msg1',
        flags,
        canUserModify: () => canModify,
        getFlag: (_scope, key) => flags[key],
        setFlag: vi.fn((_scope: string, key: string, value: unknown) => {
            flags[key] = value;
            return Promise.resolve(undefined);
        }),
    };
}

beforeEach(() => {
    vi.stubGlobal('game', { user: { name: 'Player' }, i18n: { localize: (key: string): string => key, format: (key: string): string => key } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('markAppliedHits (#789)', () => {
    it("disables and relabels a player's applied hits, and leaves the rest alone", () => {
        const root = card(3);
        markAppliedHits(root, [1], false);
        const [first, second, third] = buttons(root);
        expect(second?.disabled).toBe(true);
        expect(second?.dataset['applied']).toBe('');
        expect(second?.textContent).toContain('WH40K.Chat.AssignDamage.HitApplied');
        expect(first?.disabled).toBe(false);
        expect(third?.hasAttribute('data-applied')).toBe(false);
    });

    it('keeps an applied hit pressable for the GM, who is asked before applying it again', () => {
        const root = card(1);
        markAppliedHits(root, [0], true);
        const [only] = buttons(root);
        expect(only?.disabled).toBe(false);
        expect(only?.dataset['applied']).toBe('');
    });

    it('changes nothing when no hit is applied', () => {
        const root = card(2);
        const before = root.innerHTML;
        markAppliedHits(root, [], false);
        expect(root.innerHTML).toBe(before);
    });
});

describe('recordAppliedHit (#789)', () => {
    it("adds the hit to the message's applied list once", async () => {
        const msg = message(true, [0]);
        // eslint-disable-next-line no-restricted-syntax -- boundary: a ChatMessage stub carrying only the flag surface the recorder uses
        await recordAppliedHit(msg as unknown as ChatMessage, 2);
        // eslint-disable-next-line no-restricted-syntax -- as above
        await recordAppliedHit(msg as unknown as ChatMessage, 2);
        expect(msg.flags['appliedHits']).toEqual([0, 2]);
    });

    it('writes nothing for a user who may not update the message', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const msg = message(false);
        // eslint-disable-next-line no-restricted-syntax -- as above
        await recordAppliedHit(msg as unknown as ChatMessage, 0);
        expect(msg.setFlag).not.toHaveBeenCalled();
    });
});
