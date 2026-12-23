import { describe, expect, it } from 'vitest';
import { importModelOrSkip } from '../../testing/model-import.ts';

/**
 * Foundry migrates the partial `system` of every update too, so a mounted weapon's edit
 * must carry only its own keys: absent ones once came back as 0, and the voidcraft sheet
 * then fired a 0-die macrobattery pool.
 */
describe('ShipWeaponData._migrateData', () => {
    it('leaves absent numeric fields alone, so a partial update keeps Strength and Crit', async () => {
        const mod = await importModelOrSkip(import('./ship-weapon.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const partial: Record<string, string | number | null> = { notes: 'refitted' };
        mod.default._migrateData(partial);
        expect(partial).toEqual({ notes: 'refitted' });
    });
});
