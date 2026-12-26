import { describe, expect, it } from 'vitest';
import {
    addDraftRow,
    draftFromTalent,
    draftToUpdate,
    isDraftListKey,
    optionsWithStoredKeys,
    readFormIntoDraft,
    removeDraftRow,
    type TalentEditorSource,
} from './talent-editor-draft.ts';

function source(): TalentEditorSource {
    return {
        prerequisites: { text: 'BS 40', characteristics: { ballisticSkill: 40 }, skills: ['Dodge'], talents: [] },
        modifiers: {
            characteristics: { strength: 10, agility: 0 },
            skills: { dodge: 5 },
            combat: { attack: 10, damage: 0 },
            resources: { wounds: 2, fate: 0 },
            other: [{ key: 'movement', label: 'Fleet', value: 2, mode: 'upgrade' }],
            situational: {
                characteristics: [],
                skills: [
                    {
                        key: 'awareness',
                        value: 10,
                        condition: 'In the dark',
                        icon: 'fa-moon',
                        appliesToVariant: 'Visual',
                        oncePerRound: true,
                        failureConsequence: { minDof: 2, tableUuid: 'RollTable.x', formula: '1d10' },
                    },
                ],
                combat: [],
            },
        },
        grants: { skills: [], talents: [], traits: [{ name: 'Fixture Trait', level: null, uuid: '' }], specialAbilities: [] },
    };
}

describe('the talent editor draft', () => {
    it('shows stored modifiers and leaves out the zero ones', () => {
        const { lists } = draftFromTalent(source());
        expect(lists['modifiers.characteristics']).toEqual([{ key: 'strength', value: 10 }]);
        expect(lists['modifiers.combat']).toEqual([{ key: 'attack', value: 10 }]);
    });

    it('adds a row to every list, and what is typed in it is stored', () => {
        const talent = source();
        const draft = draftFromTalent(talent);
        for (const key of ['modifiers.characteristics', 'modifiers.skills', 'modifiers.combat', 'modifiers.resources'] as const) addDraftRow(draft, key);
        readFormIntoDraft(draft, {
            'modifiers.characteristics.1.key': 'willpower',
            'modifiers.characteristics.1.value': 5,
            'modifiers.skills.1.key': 'parry',
            'modifiers.skills.1.value': '10',
            'modifiers.combat.1.key': 'initiative',
            'modifiers.combat.1.value': 1,
            'modifiers.resources.1.key': 'fate',
            'modifiers.resources.1.value': 1,
        });
        const update = draftToUpdate(draft, talent);
        expect(update['system.modifiers.characteristics']).toEqual({ strength: 10, agility: 0, willpower: 5 });
        expect(update['system.modifiers.skills']).toEqual({ dodge: 5, parry: 10 });
        expect(update['system.modifiers.combat']).toEqual({ attack: 10, damage: 0, initiative: 1 });
        expect(update['system.modifiers.resources']).toEqual({ wounds: 2, fate: 1 });
    });

    it('stores a removed modifier as 0, because Foundry merges the map and would keep the old value', () => {
        const talent = source();
        const draft = draftFromTalent(talent);
        for (const key of ['modifiers.characteristics', 'modifiers.combat', 'prerequisites.characteristics'] as const) removeDraftRow(draft, key, 0);
        const update = draftToUpdate(draft, talent);
        expect(update['system.modifiers.characteristics']).toEqual({ strength: 0, agility: 0 });
        expect(update['system.modifiers.combat']).toEqual({ attack: 0, damage: 0 });
        expect(update['system.prerequisites.characteristics']).toEqual({ ballisticSkill: 0 });
    });

    it('keeps the fields it has no input for', () => {
        const talent = source();
        const draft = draftFromTalent(talent);
        readFormIntoDraft(draft, { 'situational.skills.0.value': 20 });
        expect(draftToUpdate(draft, talent)['system.modifiers.situational.skills']).toEqual([{ ...talent.modifiers.situational.skills[0], value: 20 }]);
        expect(talent.modifiers.situational.skills[0]?.value, 'the talent itself is untouched').toBe(10);
    });

    it('drops rows with no key or name, and labels an unlabelled modifier by its key', () => {
        const talent = source();
        const draft = draftFromTalent(talent);
        addDraftRow(draft, 'modifiers.skills');
        addDraftRow(draft, 'prerequisites.skills');
        addDraftRow(draft, 'grants.talents');
        readFormIntoDraft(draft, { 'modifiers.other.0.label': '' });
        const update = draftToUpdate(draft, talent);
        expect(update['system.modifiers.skills']).toEqual({ dodge: 5 });
        expect(update['system.prerequisites.skills']).toEqual(['Dodge']);
        expect(update['system.grants.talents']).toEqual([]);
        expect(update['system.modifiers.other']).toEqual([{ key: 'movement', label: 'movement', value: 2, mode: 'upgrade' }]);
    });

    it('reads an empty number box as 0, and as no level for a granted trait', () => {
        const draft = draftFromTalent(source());
        readFormIntoDraft(draft, { 'modifiers.combat.0.value': null, 'grants.traits.0.level': 3 });
        expect(draft.lists['modifiers.combat'][0]?.value).toBe(0);
        expect(draft.lists['grants.traits'][0]?.level).toBe(3);
        readFormIntoDraft(draft, { 'grants.traits.0.level': null });
        expect(draft.lists['grants.traits'][0]?.level).toBeNull();
    });

    it("keeps a granted skill's training level, which is text", () => {
        const draft = draftFromTalent(source());
        addDraftRow(draft, 'grants.skills');
        readFormIntoDraft(draft, { 'grants.skills.0.name': 'Fixture Skill', 'grants.skills.0.level': 'plus10' });
        expect(draft.lists['grants.skills']).toEqual([{ name: 'Fixture Skill', specialization: '', level: 'plus10' }]);
    });

    it('ignores form fields that name no list or row', () => {
        const draft = draftFromTalent(source());
        readFormIntoDraft(draft, { 'modifiers.nothing.0.key': 'x', 'modifiers.skills.9.key': 'x', 'prerequisites.text': 'WS 30' });
        expect(draft.lists['modifiers.skills']).toEqual([{ key: 'dodge', value: 5 }]);
        expect(draft.text).toBe('WS 30');
        expect(isDraftListKey('modifiers.nothing')).toBe(false);
    });

    it('offers a stored key the select does not list, so saving keeps it', () => {
        const options = [{ value: 'dodge', label: 'Dodge' }];
        const rows = [{ key: 'dodge' }, { key: 'linguistics' }, { key: 'linguistics' }, { key: '' }];
        expect(optionsWithStoredKeys(options, rows, (key) => key.toUpperCase())).toEqual([...options, { value: 'linguistics', label: 'LINGUISTICS' }]);
    });
});
