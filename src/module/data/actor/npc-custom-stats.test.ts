import { afterAll, describe, expect, it } from 'vitest';
import { installFoundryDataStub } from '../../testing/foundry-data-stub.ts';

/**
 * An NPC's Custom Stat Overrides (playtest report: "Use Custom Stats" did nothing).
 * The overrides were computed into `effectiveStats`, which nothing read, so the sheet
 * and every roll kept the derived values. They now land on the prepared data: a
 * characteristic override replaces its total (and its bonus follows), and a skill's
 * own override or the combat block's Dodge / Parry replaces the skill's target.
 *
 * `npc.ts` needs only `foundry.abstract` + `foundry.data.fields` at module
 * evaluation, so the shared Foundry data stub is installed before its import.
 */
afterAll(installFoundryDataStub());

const { default: NPCData } = await import('./npc.ts');

type Npc = InstanceType<typeof NPCData>;

interface CustomStats {
    enabled: boolean;
    characteristics: Record<string, number | null>;
    skills: Record<string, number | null>;
    combat: { initiative: number | null; dodge: number | null; parry: number | null };
    wounds: number | null;
    movement: number | null;
}

/** A DH2 NPC with Agility and Strength at 30 (base 30, nothing else) and the given overrides. */
function npc(custom: Partial<CustomStats>): Npc {
    const Dh2Npc = class extends NPCData {
        static gameSystem = 'dh2';
    };
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's TypeDataModel constructor demands (data, options), which the stubbed base ignores; the instance is populated by hand below
    const instance = new (Dh2Npc as unknown as new () => Npc)();
    const characteristic = (short: string): object => ({ base: 30, modifier: 0, unnatural: 0, advance: 0, damage: 0, total: 0, bonus: 0, short });
    Object.assign(instance, {
        characteristics: { agility: characteristic('Ag'), strength: characteristic('S') },
        trainedSkills: {},
        fatigue: { max: 0, value: 0, testModifier: 0 },
        customStats: {
            enabled: true,
            characteristics: {},
            skills: {},
            combat: { initiative: null, dodge: null, parry: null },
            wounds: null,
            movement: null,
            ...custom,
        },
    });
    return instance;
}

describe('NPC Custom Stat Overrides (playtest report)', () => {
    it('a characteristic override replaces its total, and its bonus follows', () => {
        const actor = npc({ characteristics: { agility: 47 } });
        actor._prepareCharacteristics();
        expect(actor.characteristics.agility.total).toBe(47);
        expect(actor.characteristics.agility.bonus).toBe(4);
        // Untouched characteristics keep their derived values.
        expect(actor.characteristics.strength.total).toBe(30);
    });

    it('an emptied override (null) is no override', () => {
        const actor = npc({ characteristics: { agility: null } });
        actor._prepareCharacteristics();
        expect(actor.characteristics.agility.total).toBe(30);
    });

    it('switched off, no override applies', () => {
        const actor = npc({
            enabled: false,
            characteristics: { agility: 47 },
            skills: { awareness: 61 },
            combat: { initiative: null, dodge: 55, parry: null },
        });
        actor._prepareCharacteristics();
        expect(actor.characteristics.agility.total).toBe(30);
        expect(actor.getSkillTarget('dodge')).not.toBe(55);
        expect(actor.getSkillTarget('awareness')).not.toBe(61);
    });

    it("a skill's own override replaces its target", () => {
        const actor = npc({ skills: { awareness: 61 } });
        actor._prepareCharacteristics();
        expect(actor.getSkillTarget('awareness')).toBe(61);
    });

    it("the combat block's Dodge and Parry replace those skills' targets, and a skill's own override wins", () => {
        const actor = npc({ combat: { initiative: null, dodge: 55, parry: 44 } });
        actor._prepareCharacteristics();
        expect(actor.getSkillTarget('dodge')).toBe(55);
        expect(actor.getSkillTarget('parry')).toBe(44);
        const both = npc({ skills: { dodge: 70 }, combat: { initiative: null, dodge: 55, parry: null } });
        both._prepareCharacteristics();
        expect(both.getSkillTarget('dodge')).toBe(70);
    });
});
