import { afterEach, describe, expect, it, vi } from 'vitest';
import { isStructuredTime } from './structured-time.ts';

describe('isStructuredTime (#772)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('is narrative time with no game, no combat, or a combat not yet started', () => {
        expect(isStructuredTime()).toBe(false);
        vi.stubGlobal('game', { combat: null });
        expect(isStructuredTime()).toBe(false);
        vi.stubGlobal('game', { combat: { started: false } });
        expect(isStructuredTime()).toBe(false);
    });

    it('is structured time once the combat has started', () => {
        vi.stubGlobal('game', { combat: { started: true } });
        expect(isStructuredTime()).toBe(true);
    });
});
