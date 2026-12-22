import { describe, expect, it, vi } from 'vitest';
import { importModelOrSkip } from '../testing/model-import.ts';

describe('WH40KNPC', () => {
    it('skillCharacteristicKey reads the trained skill row, not a skills map (#785)', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const npc = Object.create(mod.WH40KNPC.prototype) as { skillCharacteristicKey: (skillKey: string) => string };
        const system = { trainedSkills: {}, skillRowCharacteristic: (skillKey: string): string => (skillKey === 'awareness' ? 'perception' : 'agility') };
        Object.defineProperty(npc, 'system', { value: system, writable: true });
        expect(npc.skillCharacteristicKey('awareness')).toBe('perception');
        expect(npc.skillCharacteristicKey('dodge')).toBe('agility');
    });

    it('exports WH40KNPC class', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        expect(mod.WH40KNPC).toBeTruthy();
    });

    it('WH40KNPC extends WH40KBaseActor', async () => {
        const [npcMod, baseMod] = await Promise.all([
            import('./npc').catch((err) => {
                console.warn(`WH40KNPC import failed: ${err instanceof Error ? err.message : String(err)}`);
                return undefined;
            }),
            import('./base-actor').catch((err) => {
                console.warn(`WH40KBaseActor import failed: ${err instanceof Error ? err.message : String(err)}`);
                return undefined;
            }),
        ]);
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: early return when Foundry runtime unavailable, not a conditional assertion branch
        if (npcMod === undefined || baseMod === undefined) return;
        expect(npcMod.WH40KNPC.prototype).toBeInstanceOf(baseMod.WH40KBaseActor);
    });

    it('isHordeMode returns false when horde.enabled is absent', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;

        const fakeNPC = Object.create(mod.WH40KNPC.prototype) as InstanceType<typeof mod.WH40KNPC>;
        Object.defineProperty(fakeNPC, 'system', { value: { horde: undefined }, writable: true });
        expect(fakeNPC.isHordeMode).toBe(false);
    });

    it('isHordeMode returns true when horde.enabled is true', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;

        const fakeNPC = Object.create(mod.WH40KNPC.prototype) as InstanceType<typeof mod.WH40KNPC>;
        Object.defineProperty(fakeNPC, 'system', { value: { horde: { enabled: true }, isHorde: true }, writable: true });
        expect(fakeNPC.isHordeMode).toBe(true);
        expect(fakeNPC.isHordeType).toBe(true);
    });

    it('takes a numeric second argument as a multiplier: direct wounds, healing when negative (Monk\'s Active Tiles)', async () => {
        const mod = await importModelOrSkip(import('./npc.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const npc = Object.create(mod.WH40KNPC.prototype) as InstanceType<typeof mod.WH40KNPC>;
        const update = vi.fn().mockResolvedValue(npc);
        Object.defineProperty(npc, 'system', { value: { wounds: { max: 8, value: 5, critical: 1 } }, writable: true });
        Object.defineProperty(npc, 'update', { value: update });
        await npc.applyDamage(3, 1);
        expect(update).toHaveBeenLastCalledWith({ 'system.wounds.value': 2, 'system.wounds.critical': 1 });
        await npc.applyDamage(4, 2);
        expect(update).toHaveBeenLastCalledWith({ 'system.wounds.value': 0, 'system.wounds.critical': 4 });
        await npc.applyDamage(-9, 1);
        expect(update).toHaveBeenLastCalledWith({ 'system.wounds.value': 8 });
    });

    // TODO: as Foundry test infrastructure expands, add assertions for:
    //   - faction / subfaction / npcType / role / threatLevel getters delegate to system fields
    //   - rollCharacteristic builds correct SimpleSkillData for NPC characteristic
    //   - rollSkill selects a specialist entry by index
});
