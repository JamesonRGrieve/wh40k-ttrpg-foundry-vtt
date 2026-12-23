import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerMonksCombat } from './monks-combat.ts';
import { registerMonksEnhancedJournal } from './monks-enhanced-journal.ts';
import { registerMonksModules } from './monks-modules.ts';
import { registerMonksSounds } from './monks-sounds.ts';
import { registerMonksTokenBar } from './monks-tokenbar.ts';

vi.mock('./monks-combat.ts', () => ({ registerMonksCombat: vi.fn() }));
vi.mock('./monks-enhanced-journal.ts', () => ({ registerMonksEnhancedJournal: vi.fn() }));
vi.mock('./monks-sounds.ts', () => ({ registerMonksSounds: vi.fn() }));
vi.mock('./monks-tokenbar.ts', () => ({ registerMonksTokenBar: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

describe('registerMonksModules', () => {
    it('hooks up every module, and one that fails leaves the others working', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.mocked(registerMonksCombat).mockImplementation(() => {
            throw new Error('renamed API');
        });
        await expect(registerMonksModules()).resolves.toBeUndefined();
        for (const register of [registerMonksCombat, registerMonksEnhancedJournal, registerMonksSounds, registerMonksTokenBar]) {
            expect(register).toHaveBeenCalledTimes(1);
        }
        expect(logged).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls[0]?.[0]).toContain('combat');
    });
});
