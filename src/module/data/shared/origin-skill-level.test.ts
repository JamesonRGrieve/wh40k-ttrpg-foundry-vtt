import { describe, expect, it } from 'vitest';
import { ORIGIN_SKILL_LEVEL, originSkillLevelIssues, validateDoc } from '../../../../scripts/validate-pack-schema.mjs';
import { ORIGIN_SKILL_LEVEL_CHOICES } from './origin-skill-level.ts';

describe('origin skill training levels', () => {
    it('the pack content gate accepts exactly the levels the origin DataModel accepts', () => {
        expect([...ORIGIN_SKILL_LEVEL]).toEqual([...ORIGIN_SKILL_LEVEL_CHOICES]);
    });

    it('"basic" is not a training level', () => {
        expect(ORIGIN_SKILL_LEVEL_CHOICES).not.toContain('basic');
    });
});

describe('originSkillLevelIssues', () => {
    it('passes grants at every DataModel level', () => {
        const skills = ORIGIN_SKILL_LEVEL_CHOICES.map((level) => ({ name: 'Awareness', specialization: '', level }));
        expect(originSkillLevelIssues({ grants: { skills } })).toEqual([]);
    });

    it('flags a level the DataModel rejects, in a per-line branch', () => {
        const system = {
            grants: {
                dh1: {
                    skills: [
                        { name: 'Survival', level: 'trained' },
                        { name: 'Forbidden Lore', specialization: 'Daemonology', level: 'basic' },
                    ],
                },
            },
        };
        expect(originSkillLevelIssues(system)).toEqual([
            'system.grants.dh1.skills.1.level: "basic" is not a skill training level (known, trained, plus10, experienced, plus20, veteran, plus30)',
        ]);
    });

    it("flags a bad level inside a choice option's grants", () => {
        const system = { grants: { choices: [{ type: 'skill', options: [{ label: 'Logic', grants: { skills: [{ name: 'Logic', level: 'expert' }] } }] }] } };
        expect(originSkillLevelIssues(system)).toHaveLength(1);
        expect(originSkillLevelIssues(system)[0]).toContain('system.grants.choices.0.options.0.grants.skills.0.level: "expert"');
    });

    it('validateDoc reports it on an originPath document, and not on other types', () => {
        const system = { grants: { skills: [{ name: 'Tech-Use', level: 'basic' }] } };
        expect(validateDoc({ name: 'Dusk', type: 'originPath', system }).some((e) => e.includes('"basic"'))).toBe(true);
        expect(validateDoc({ name: 'Not an origin', type: 'gear', system })).toEqual([]);
    });
});
