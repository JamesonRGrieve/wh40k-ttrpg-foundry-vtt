import { describe, expect, it } from 'vitest';
import { FRIENDLY, newTokenDisposition } from './token-disposition.ts';

const NEUTRAL = 0;
const HOSTILE = -1;
const SECRET = -2;

describe('newTokenDisposition', () => {
    it("takes the kind's default when the creation data names no side", () => {
        expect(newTokenDisposition(undefined, FRIENDLY)).toBe(FRIENDLY);
        expect(newTokenDisposition({}, HOSTILE)).toBe(HOSTILE);
        expect(newTokenDisposition({ prototypeToken: {} }, NEUTRAL)).toBe(NEUTRAL);
    });

    it('keeps a side the creation data names', () => {
        expect(newTokenDisposition({ prototypeToken: { disposition: FRIENDLY } }, HOSTILE)).toBe(FRIENDLY);
        expect(newTokenDisposition({ prototypeToken: { disposition: NEUTRAL } }, FRIENDLY)).toBe(NEUTRAL);
        expect(newTokenDisposition({ prototypeToken: { disposition: SECRET } }, HOSTILE)).toBe(SECRET);
    });

    it("does not take Foundry's own default for a named side, so an imported character is not hostile", () => {
        expect(newTokenDisposition({ prototypeToken: { disposition: HOSTILE } }, FRIENDLY)).toBe(FRIENDLY);
    });
});
