import { afterAll, describe, expect, it, vi } from 'vitest';
import { installFoundryDataStub } from '../../testing/foundry-data-stub.ts';
import { hasSpecialisation, nameSkillRows, rankAfterClick, withSkillRank } from './npc-skill-edit.ts';

/** Hand edits to an NPC's stored skills (#815). */

afterAll(installFoundryDataStub());

const { default: NPCData } = await import('./npc.ts');

type Npc = InstanceType<typeof NPCData>;
type StoredSkills = Record<string, { name?: string; characteristic?: string; advance?: number; bonus?: number; entries?: object[] }>;
/** What the model hands its actor to store. */
interface SkillUpdate {
    system: { trainedSkills: StoredSkills };
}

/** A DH2 NPC with the given stored skills, and the spy its writes go to. */
function npc(trainedSkills: StoredSkills): { data: Npc; written: () => StoredSkills | undefined } {
    const update = vi.fn(async (_changes: SkillUpdate) => Promise.resolve());
    const Dh2Npc = class extends NPCData {
        static gameSystem = 'dh2';
    };
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's TypeDataModel constructor demands (data, options), which the stubbed base ignores; the instance is populated by hand below
    const data = new (Dh2Npc as unknown as new () => Npc)();
    Object.assign(data, { trainedSkills, parent: { update } });
    return { data, written: () => update.mock.calls.at(-1)?.[0].system.trainedSkills };
}

describe('withSkillRank', () => {
    it('sets the rank and its flags and keeps every other field', () => {
        const entries = [{ name: 'Imperium' }];
        expect(withSkillRank({ bonus: 5, entries }, 2)).toEqual({ bonus: 5, entries, advance: 2, trained: true, plus10: true, plus20: false, plus30: false });
    });

    it('stays inside the ladder', () => {
        expect(withSkillRank({}, -1).advance).toBe(0);
        expect(withSkillRank({}, 9).advance).toBe(4);
    });
});

describe('rankAfterClick', () => {
    it('goes to the clicked rank from below and from above', () => {
        expect(rankAfterClick(undefined, 3)).toBe(3);
        expect(rankAfterClick({ advance: 4 }, 2)).toBe(2);
    });

    it('lowers a row that is already on the clicked rank', () => {
        expect(rankAfterClick({ advance: 3 }, 3)).toBe(2);
        expect(rankAfterClick({ advance: 1 }, 1)).toBe(0);
    });
});

describe('hasSpecialisation', () => {
    it('matches either name field in any letter case', () => {
        expect(hasSpecialisation([{ name: 'Imperium' }], ' imperium ')).toBe(true);
        expect(hasSpecialisation([{ specialization: 'Tech' }], 'TECH')).toBe(true);
        expect(hasSpecialisation([{ name: 'Imperium' }], 'Tech')).toBe(false);
    });
});

describe('NPCData skill edits (#815)', () => {
    it('ranks a skill the NPC did not have, on its catalog characteristic', async () => {
        const { data, written } = npc({});
        await data.clickSkillRank('dodge', 2);
        expect(written()).toMatchObject({ dodge: { advance: 2, plus10: true, characteristic: 'agility', bonus: 0 } });
    });

    it('keeps the characteristic and bonus a stored skill rolls with', async () => {
        const { data, written } = npc({ dodge: { name: 'Dodge', characteristic: 'strength', advance: 1, bonus: 7 } });
        await data.clickSkillRank('dodge', 1);
        expect(written()).toMatchObject({ dodge: { advance: 0, trained: false, characteristic: 'strength', bonus: 7 } });
    });

    it('changes only the clicked specialisation', async () => {
        const { data, written } = npc({
            commonLore: {
                advance: 0,
                entries: [
                    { name: 'Imperium', advance: 1 },
                    { name: 'Tech', advance: 4, bonus: 3 },
                ],
            },
        });
        await data.clickSkillRank('commonLore', 2, 1);
        const entries = written()?.['commonLore']?.entries;
        expect(entries).toHaveLength(2);
        expect(entries?.[0]).toEqual({ name: 'Imperium', advance: 1 });
        expect(entries?.[1]).toMatchObject({ name: 'Tech', advance: 2, bonus: 3 });
    });

    it('writes nothing for a specialisation that is gone', async () => {
        const { data, written } = npc({ commonLore: { entries: [] } });
        await data.clickSkillRank('commonLore', 2, 3);
        expect(written()).toBeUndefined();
    });

    it('adds a specialisation at the first rank beside the ones stored', async () => {
        const { data, written } = npc({ commonLore: { name: 'Common Lore', advance: 0, entries: [{ name: 'Imperium', advance: 1 }] } });
        await expect(data.addSpecialisation('commonLore', 'Tech')).resolves.toBe(true);
        expect(written()?.['commonLore']?.entries).toEqual([
            { name: 'Imperium', advance: 1 },
            expect.objectContaining({ name: 'Tech', specialization: 'Tech', advance: 1, trained: true }),
        ]);
    });

    it('refuses a specialisation the NPC already has', async () => {
        const { data, written } = npc({ commonLore: { entries: [{ name: 'Imperium', advance: 1 }] } });
        await expect(data.addSpecialisation('commonLore', 'imperium')).resolves.toBe(false);
        expect(written()).toBeUndefined();
    });

    it("offers the line's specialist skills whether or not the NPC stores them", () => {
        const keys = npc({}).data.specialistSkills.map((skill) => skill.key);
        expect(keys).toContain('commonLore');
        expect(keys).not.toContain('dodge');
    });
});

describe('nameSkillRows', () => {
    it('gives a stored row without a name a blank one and leaves the rest alone', () => {
        const rows = { dodge: { advance: 2 }, awareness: { name: 'Awareness', advance: 1 } };
        nameSkillRows(rows);
        expect(rows).toEqual({ dodge: { name: '', advance: 2 }, awareness: { name: 'Awareness', advance: 1 } });
    });

    it('ignores a record with no skills', () => {
        expect(() => {
            nameSkillRows(undefined);
        }).not.toThrow();
    });

    it('runs on a whole stored record only, so an edit to one row keeps its name', () => {
        const stored = { trainedSkills: { dodge: { advance: 2 } } };
        NPCData._migrateData(stored);
        expect(stored.trainedSkills.dodge).toEqual({ name: '', advance: 2 });
        const edit = { trainedSkills: { dodge: { advance: 3 } } };
        NPCData._migrateData(edit, { partial: true });
        expect(edit.trainedSkills.dodge).toEqual({ advance: 3 });
    });
});
