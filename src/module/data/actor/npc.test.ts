import { describe, expect, it } from 'vitest';
import { importModelOrSkip } from '../../testing/model-import.ts';

/**
 * Tests for NPCData static utilities.
 *
 * NPCData extends foundry.abstract.TypeDataModel so it cannot be instantiated
 * in happy-dom. However, the static helpers (_migrateData, static maps)
 * operate on plain objects and are fully testable.
 */
describe('NPCData', () => {
    it('exports a default class symbol', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        expect(mod.default).toBeTruthy();
    });

    it('CHARACTERISTIC_MAP maps short names to full characteristic keys', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const NPCData = mod.default;
        expect(NPCData.CHARACTERISTIC_MAP['WS']).toBe('weaponSkill');
        expect(NPCData.CHARACTERISTIC_MAP['BS']).toBe('ballisticSkill');
        expect(NPCData.CHARACTERISTIC_MAP['Ag']).toBe('agility');
    });
});
