import { afterEach, describe, expect, it, vi } from 'vitest';
import { moduleSetting } from './module-setting.ts';

afterEach(() => vi.unstubAllGlobals());

describe('moduleSetting', () => {
    it("reads another module's setting as text, whatever its type", () => {
        const stored = new Map<string, string | number | boolean>([
            ['other-module.mode', 'gm'],
            ['other-module.size', 3],
            ['other-module.on', false],
        ]);
        vi.stubGlobal('game', { settings: { get: (namespace: string, key: string) => stored.get(`${namespace}.${key}`) } });
        expect(moduleSetting('other-module', 'mode')).toBe('gm');
        expect(moduleSetting('other-module', 'size')).toBe('3');
        expect(moduleSetting('other-module', 'on')).toBe('false');
    });
});
