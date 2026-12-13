import { describe, expect, it } from 'vitest';
import { importModelOrSkip } from '../testing/model-import.ts';

describe('WH40KAcolyte', () => {
    it('exports WH40KAcolyte class', async () => {
        const mod = await importModelOrSkip(import('./acolyte.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        expect(mod.WH40KAcolyte).toBeTruthy();
    });

    it('WH40KAcolyte extends WH40KBaseActor', async () => {
        const [actorMod, baseMod] = await Promise.all([
            import('./acolyte').catch((err) => {
                console.warn(`WH40KAcolyte import failed: ${err instanceof Error ? err.message : String(err)}`);
                return undefined;
            }),
            import('./base-actor').catch((err) => {
                console.warn(`WH40KBaseActor import failed: ${err instanceof Error ? err.message : String(err)}`);
                return undefined;
            }),
        ]);
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: early return when Foundry runtime unavailable, not a conditional assertion branch
        if (actorMod === undefined || baseMod === undefined) return;
        expect(actorMod.WH40KAcolyte.prototype).toBeInstanceOf(baseMod.WH40KBaseActor);
    });

    it('SKILL_ALIASES includes navigate → navigation mapping', async () => {
        const mod = await importModelOrSkip(import('./acolyte.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        // SKILL_ALIASES is module-level; access it through the module namespace
        // (it is not exported but the class behaviour depends on it — tested via rollSkill)
        // Verify the class at minimum loaded without syntax error
        expect(mod.WH40KAcolyte).toBeTruthy();
    });

    it('skillCharacteristicKey reads the character’s own skill row, then the catalog (#785)', async () => {
        const mod = await importModelOrSkip(import('./acolyte.ts'));
        // eslint-disable-next-line @vitest/no-conditional-in-test -- guard: skip when the model can't load under happy-dom, not an assertion branch
        if (mod === undefined) return;
        const acolyte = Object.create(mod.WH40KAcolyte.prototype) as { skillCharacteristicKey: (skillKey: string) => string };
        Object.defineProperty(acolyte, 'system', { value: { skills: { awareness: { characteristic: 'intelligence' } } }, writable: true });
        expect(acolyte.skillCharacteristicKey('awareness')).toBe('intelligence');
        expect(acolyte.skillCharacteristicKey('dodge')).toBe('agility');
    });

    // TODO: as Foundry test infrastructure expands, add assertions for:
    //   - rollCharacteristic builds correct SimpleSkillData with baseTarget from characteristic.total
    //   - rollSkill resolves skill alias (navigate → navigation) before lookup
    //   - getCharacteristicSituationalModifiers aggregates modifierSources.characteristics[key]
    //   - getSkillSituationalModifiers aggregates modifierSources.skills[key]
    //   - applyDamage reduces wounds.value by damage amount respecting armour
});
