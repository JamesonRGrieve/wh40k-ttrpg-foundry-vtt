import { afterEach, describe, expect, it, vi } from 'vitest';
import { tokensOf } from './actor-tokens.ts';

/** A lit lamp (#784) and a creature inside a body (#763) both change every token that shows the actor, and no other. */

interface FakeToken {
    name: string;
    actorLink: boolean;
    actorId: string;
}

const token = (name: string, actorId: string, actorLink = true): FakeToken => ({ name, actorId, actorLink });

/** The names of the tokens found for a stand-in actor. */
function namesFor(actor: { id: string; isToken: boolean; token: FakeToken | null }): string[] {
    // eslint-disable-next-line no-restricted-syntax -- boundary: a Foundry Actor stand-in carrying the three members tokensOf reads
    return tokensOf(actor as unknown as Actor.Implementation).map((found) => found.name);
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('tokensOf', () => {
    it('finds every linked token of a world actor, on every scene', () => {
        vi.stubGlobal('game', { scenes: [{ tokens: [token('here', 'a'), token('other', 'b')] }, { tokens: [token('there', 'a')] }] });
        expect(namesFor({ id: 'a', isToken: false, token: null })).toEqual(['here', 'there']);
    });

    it('leaves out an unlinked token of the same actor, which keeps its own state', () => {
        vi.stubGlobal('game', { scenes: [{ tokens: [token('linked', 'a'), token('unlinked', 'a', false)] }] });
        expect(namesFor({ id: 'a', isToken: false, token: null })).toEqual(['linked']);
    });

    it("gives an unlinked token's own actor that token only", () => {
        const own = token('own', 'a', false);
        vi.stubGlobal('game', { scenes: [{ tokens: [own, token('linked', 'a')] }] });
        expect(namesFor({ id: 'a', isToken: true, token: own })).toEqual(['own']);
    });

    it('finds nothing for a token actor whose token is gone', () => {
        vi.stubGlobal('game', { scenes: [] });
        expect(namesFor({ id: 'a', isToken: true, token: null })).toEqual([]);
    });
});
