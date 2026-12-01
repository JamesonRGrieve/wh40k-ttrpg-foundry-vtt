import { describe, expect, it } from 'vitest';
import { brace, type BraceToken, isBraced } from './brace.ts';

/** A token document that keeps its flags in memory. */
function token(): BraceToken & { flags: Map<string, boolean> } {
    const flags = new Map<string, boolean>();
    return {
        flags,
        getFlag: (scope, key) => flags.get(`${scope}.${key}`),
        setFlag: async (scope, key, value) => {
            flags.set(`${scope}.${key}`, value);
            return Promise.resolve(undefined);
        },
        unsetFlag: async (scope, key) => {
            flags.delete(`${scope}.${key}`);
            return Promise.resolve(undefined);
        },
    };
}

describe('bracing', () => {
    it('a token is unbraced until it braces', async () => {
        const t = token();
        expect(isBraced(t)).toBe(false);
        await brace(t);
        expect(isBraced(t)).toBe(true);
    });

    it('no token reads as unbraced', () => {
        expect(isBraced(null)).toBe(false);
    });
});
