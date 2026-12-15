import { describe, expect, it } from 'vitest';
import { buildLangStub } from '../../testing/lang-stub.ts';
import { CHARACTER_EXTRA_LAYOUT, CRAFT_EXTRA_LAYOUT, NPC_EXTRA_LAYOUT, VOIDCRAFT_EXTRA_LAYOUT } from '../actor/actor-schema-layouts.ts';
import {
    buildSectionRows,
    choiceLabelKey,
    layoutLabelKeys,
    type SchemaInputRow,
    type SchemaListRow,
    type SchemaNode,
    type SchemaRow,
    type SchemaSheetLayout,
    type SchemaSheetSection,
} from './schema-sheet-layout.ts';
import {
    criticalInjuryTestsLayout,
    ITEM_COMMON_LAYOUT,
    SCHEMA_SHEET_LAYOUTS,
    SUPPLEMENTARY_LAYOUTS,
    TALENT_EXTRA_LAYOUT,
    TRAIT_EXTRA_LAYOUT,
} from './schema-sheet-layouts.ts';

/** A structural stand-in for a Foundry DataField of the named class. */
function field(name: string, extra: Partial<SchemaNode> = {}): SchemaNode {
    const Named = class {};
    Object.defineProperty(Named, 'name', { value: name });
    return Object.assign(Object.create(Named.prototype) as SchemaNode, extra);
}

const schema = field('SchemaField', {
    fields: {
        notes: field('StringField'),
        effect: field('HTMLField'),
        kind: field('StringField', { choices: ['', 'shipModifier'] }),
        activation: field('SchemaField', { fields: { type: field('StringField', { choices: () => ['half-action'] }) } }),
        tags: field('ArrayField', { element: field('StringField') }),
        abilities: field('ArrayField', { element: field('SchemaField', { fields: { name: field('StringField'), bonus: field('NumberField') } }) }),
    },
});

const section: SchemaSheetSection = {
    key: 'main',
    icon: 'fa-star',
    paths: ['notes', 'effect', 'kind', 'activation.type', 'missing', 'tags[]', 'abilities[].name', 'abilities[].bonus'],
    choiceLabels: { 'activation.type': 'WH40K.ActionType' },
};

const layout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [section] };

/** A list entry's input rows (an entry may also hold a list, as a career rank holds its advances). */
function inputRows(rows: readonly SchemaRow[] | undefined): SchemaInputRow[] {
    return (rows ?? []).filter((row): row is SchemaInputRow => row.kind === 'input');
}

const source = {
    notes: 'n',
    effect: '<p>e</p>',
    kind: 'shipModifier',
    activation: { type: 'half-action' },
    tags: ['a', 'b'],
    abilities: [{ name: 'Aim', bonus: 10 }],
};

describe('schema sheet rows (#731)', () => {
    const rows = buildSectionRows(layout, section, schema, source);
    const inputs = rows.filter((row): row is SchemaInputRow => row.kind === 'input');
    const lists = rows.filter((row): row is SchemaListRow => row.kind === 'list');

    it('renders one input per scalar path, in layout order, skipping a path the schema lacks', () => {
        expect(inputs.map((row) => row.name)).toEqual(['system.notes', 'system.effect', 'system.kind', 'system.activation.type']);
        expect(inputs.map((row) => row.value)).toEqual(['n', '<p>e</p>', 'shipModifier', 'half-action']);
    });

    it('labels each field under <prefix>.FIELDS.<path>.label and marks rich text', () => {
        expect(inputs[0]?.labelKey).toBe('WH40K.ItemFields.Test.FIELDS.notes.label');
        expect(inputs.map((row) => row.html)).toEqual([false, true, false, false]);
    });

    it('labels choices from a declared namespace, else under the field, and the blank option as None', () => {
        expect(inputs[2]?.choices).toEqual({ '': 'WH40K.Common.None', 'shipModifier': 'WH40K.ItemFields.Test.FIELDS.kind.choices.ShipModifier' });
        expect(inputs[3]?.choices).toEqual({ 'half-action': 'WH40K.ActionType.HalfAction' });
        expect(inputs[0]?.choices).toBeNull();
    });

    it('marks a plain number as numeric, so it renders as a compact box, and nothing else', () => {
        expect(inputs.map((row) => row.numeric)).toEqual([false, false, false, false]);
        expect(inputRows(lists[1]?.entries[0]?.rows).map((row) => [row.name, row.numeric])).toEqual([
            ['system.abilities.0.name', false],
            ['system.abilities.0.bonus', true],
        ]);
    });

    it('asks for a number box for a plain number, never the range slider that cannot be left empty', () => {
        expect(inputs.map((row) => row.inputType)).toEqual([null, null, null, null]);
        expect(inputRows(lists[1]?.entries[0]?.rows).map((row) => [row.name, row.inputType])).toEqual([
            ['system.abilities.0.name', null],
            ['system.abilities.0.bonus', 'number'],
        ]);
    });

    it('turns an array of scalars into one indexed input per entry', () => {
        expect(lists[0]?.name).toBe('system.tags');
        expect(lists[0]?.entries.map((entry) => inputRows(entry.rows).map((row) => [row.name, row.value]))).toEqual([
            [['system.tags.0', 'a']],
            [['system.tags.1', 'b']],
        ]);
    });

    it('groups an array of objects into one list whose entries hold each sub-field', () => {
        expect(lists[1]?.name).toBe('system.abilities');
        expect(lists[1]?.labelKey).toBe('WH40K.ItemFields.Test.FIELDS.abilities.label');
        expect(inputRows(lists[1]?.entries[0]?.rows).map((row) => [row.name, row.labelKey, row.value])).toEqual([
            ['system.abilities.0.name', 'WH40K.ItemFields.Test.FIELDS.abilities.name.label', 'Aim'],
            ['system.abilities.0.bonus', 'WH40K.ItemFields.Test.FIELDS.abilities.bonus.label', 10],
        ]);
    });

    it('builds a list row with no entries when nothing is stored', () => {
        const empty = buildSectionRows(layout, section, schema, {});
        expect(empty.filter((row) => row.kind === 'list').map((row) => row.entries.length)).toEqual([0, 0]);
    });

    it('pascal-cases kebab and camel option values', () => {
        expect(choiceLabelKey(layout, section, 'kind', 'long-rest')).toBe('WH40K.ItemFields.Test.FIELDS.kind.choices.LongRest');
    });
});

describe('the shipped schema-sheet layouts (#731)', () => {
    const { has } = buildLangStub();

    it('cover the eight item types that had no sheet', () => {
        expect(SCHEMA_SHEET_LAYOUTS.map((entry) => entry.type).sort()).toEqual([
            'backpack',
            'navigatorPower',
            'oath',
            'order',
            'ritual',
            'shipRole',
            'vehicleTrait',
            'vehicleUpgrade',
        ]);
    });

    it.each(
        [
            ...SCHEMA_SHEET_LAYOUTS,
            ...new Set(Object.values(SUPPLEMENTARY_LAYOUTS)),
            ITEM_COMMON_LAYOUT,
            CHARACTER_EXTRA_LAYOUT,
            NPC_EXTRA_LAYOUT,
            CRAFT_EXTRA_LAYOUT,
            VOIDCRAFT_EXTRA_LAYOUT,
        ].map((entry) => [entry.labelPrefix, entry] as const),
    )('%s has a langpack label for every section and field', (_type, schemaLayout) => {
        expect(layoutLabelKeys(schemaLayout).filter((key) => !has(key))).toEqual([]);
    });

    it('gives talents and traits the one re-roll section, not two copies (#733)', () => {
        const reroll = TALENT_EXTRA_LAYOUT.sections.find((entry) => entry.key === 'reroll');
        expect(reroll).toBeDefined();
        expect(TRAIT_EXTRA_LAYOUT.sections).toContain(reroll);
    });
});

describe('schema map rows (#735)', () => {
    const mapSection: SchemaSheetSection = {
        key: 'overrides',
        icon: 'fa-sliders-h',
        paths: ['overrides.characteristics{characteristics}', 'overrides.skills{trainedSkills}'],
        choiceLabels: { 'overrides.characteristics': 'WH40K.Characteristic' },
    };
    const mapLayout: SchemaSheetLayout = { type: 'npc', labelPrefix: 'WH40K.ActorFields.Test', sections: [mapSection] };
    const mapSchema = field('SchemaField', {
        fields: { overrides: field('SchemaField', { fields: { characteristics: field('ObjectField'), skills: field('ObjectField') } }) },
    });
    const stored = {
        characteristics: { weaponSkill: {}, willpower: {} },
        trainedSkills: { dodge: {} },
        overrides: { characteristics: { willpower: 45 }, skills: {} },
    };
    const rows = buildSectionRows(mapLayout, mapSection, mapSchema, stored, (mapPath, key) => (mapPath === 'overrides.skills' ? `Skill ${key}` : null));

    it('renders one number input per key of the key source, carrying the stored override', () => {
        const characteristics = rows.at(0);
        expect(characteristics?.kind).toBe('map');
        expect(characteristics?.kind === 'map' ? characteristics.entries.map((entry) => [entry.name, entry.value, entry.labelKey]) : []).toEqual([
            ['system.overrides.characteristics.weaponSkill', undefined, 'WH40K.Characteristic.WeaponSkill'],
            ['system.overrides.characteristics.willpower', 45, 'WH40K.Characteristic.Willpower'],
        ]);
    });

    it('labels a key through the sheet when it resolves one (a skill from the catalog)', () => {
        const skills = rows.at(1);
        expect(skills?.kind === 'map' ? skills.entries.map((entry) => entry.label) : []).toEqual(['Skill dodge']);
        expect(skills?.labelKey).toBe('WH40K.ActorFields.Test.FIELDS.overrides.skills.label');
    });

    it("edits one field of each key's record as text when the field is a string (a character's skill notes)", () => {
        const notesSection: SchemaSheetSection = { key: 'record', icon: 'fa-dna', paths: ['skills{skills}.notes', 'skills{skills}.bonus'] };
        const skillRecord = field('SchemaField', { fields: { notes: field('StringField'), bonus: field('NumberField') } });
        const notesSchema = field('SchemaField', { fields: { skills: field('SchemaField', { fields: { dodge: skillRecord, awareness: skillRecord } }) } });
        const notesRows = buildSectionRows(
            { type: 'character', labelPrefix: 'WH40K.ActorFields.Test', sections: [notesSection] },
            notesSection,
            notesSchema,
            { skills: { dodge: { notes: 'Rolls under fire', bonus: 0 }, awareness: { notes: '', bonus: 5 } } },
            (mapPath, key) => (mapPath === 'skills' ? `Skill ${key}` : null),
        );
        const notes = notesRows.at(0);
        const bonus = notesRows.at(1);
        expect(notes?.kind === 'map' ? [notes.numeric, notes.labelKey] : []).toEqual([false, 'WH40K.ActorFields.Test.FIELDS.skills.notes.label']);
        expect(notes?.kind === 'map' ? notes.entries.map((entry) => [entry.name, entry.value, entry.label]) : []).toEqual([
            ['system.skills.dodge.notes', 'Rolls under fire', 'Skill dodge'],
            ['system.skills.awareness.notes', '', 'Skill awareness'],
        ]);
        // A number sub-field keeps the number input.
        expect(bonus?.kind === 'map' ? bonus.numeric : undefined).toBe(true);
    });
});

/**
 * Operator 2026-12-04: every stored field is editable, so a record made in play
 * works. A career's rank advances are a list inside a list; a modifier map holds
 * any characteristic; a boon's modifiers are a free-form object.
 */
describe('nested lists, registry-keyed maps and free-form objects', () => {
    const career = field('SchemaField', {
        fields: {
            ranks: field('ArrayField', {
                element: field('SchemaField', {
                    fields: {
                        title: field('StringField'),
                        advances: field('ArrayField', {
                            element: field('SchemaField', { fields: { name: field('StringField'), cost: field('NumberField') } }),
                        }),
                    },
                }),
            }),
            bonuses: field('ObjectField'),
            costs: field('ObjectField'),
        },
    });
    const careerSection: SchemaSheetSection = {
        key: 'career',
        icon: 'fa-stairs',
        paths: ['ranks[].title', 'ranks[].advances[].name', 'ranks[].advances[].cost', 'bonuses{@characteristics}', 'costs'],
    };
    const careerLayout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [careerSection] };
    const stored = {
        ranks: [
            { title: 'Novice', advances: [{ name: 'Dodge', cost: 100 }] },
            { title: 'Adept', advances: [] },
        ],
        bonuses: { strength: 5 },
        costs: { weaponSkill: [100, 250] },
    };
    const rows = buildSectionRows(
        careerLayout,
        careerSection,
        career,
        stored,
        () => null,
        (name) => (name === 'characteristics' ? ['strength', 'toughness'] : []),
    );

    it('builds a list inside each entry of a list, with the full form path and the nested label', () => {
        const ranks = rows.at(0);
        expect(ranks?.kind).toBe('list');
        const first = ranks?.kind === 'list' ? ranks.entries.at(0) : undefined;
        expect(first?.rows.map((row) => row.kind)).toEqual(['input', 'list']);
        const advances = first?.rows.at(1);
        expect(advances?.kind === 'list' ? advances.name : '').toBe('system.ranks.0.advances');
        expect(advances?.kind === 'list' ? advances.labelKey : '').toBe('WH40K.ItemFields.Test.FIELDS.ranks.advances.label');
        const cost = advances?.kind === 'list' ? advances.entries.at(0)?.rows.at(1) : undefined;
        expect(cost?.kind === 'input' ? [cost.name, cost.value, cost.labelKey] : []).toEqual([
            'system.ranks.0.advances.0.cost',
            100,
            'WH40K.ItemFields.Test.FIELDS.ranks.advances.cost.label',
        ]);
        // The second rank has no advances yet: its list is there, empty, for the Add button.
        const second = ranks?.kind === 'list' ? ranks.entries.at(1)?.rows.at(1) : undefined;
        expect(second?.kind === 'list' ? [second.name, second.entries.length] : []).toEqual(['system.ranks.1.advances', 0]);
    });

    it('offers every key of a named registry in a map, stored or not', () => {
        const bonuses = rows.at(1);
        expect(bonuses?.kind === 'map' ? bonuses.entries.map((entry) => [entry.name, entry.value]) : []).toEqual([
            ['system.bonuses.strength', 5],
            ['system.bonuses.toughness', undefined],
        ]);
    });

    it('shows a free-form object as JSON text', () => {
        const costs = rows.at(2);
        expect(costs?.kind === 'input' && typeof costs.value === 'string' ? [costs.json, JSON.parse(costs.value)] : []).toEqual([
            true,
            { weaponSkill: [100, 250] },
        ]);
    });

    it('shows a structured object named whole as JSON text, never as a bare input', () => {
        const nested = field('SchemaField', {
            fields: { entries: field('ArrayField', { element: field('SchemaField', { fields: { name: field('StringField') } }) }) },
        });
        const wholeSection: SchemaSheetSection = { key: 'whole', icon: 'fa-list', paths: ['entries[]'] };
        const wholeLayout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [wholeSection] };
        const list = buildSectionRows(wholeLayout, wholeSection, nested, { entries: [{ name: 'Hive World' }] }).at(0);
        const entry = list?.kind === 'list' ? list.entries.at(0)?.rows.at(0) : undefined;
        expect(entry?.kind === 'input' && typeof entry.value === 'string' ? [entry.json, JSON.parse(entry.value)] : []).toEqual([true, { name: 'Hive World' }]);
    });

    it("offers a set's element choices by value, so the stored ones are selected", () => {
        const armour = field('SchemaField', {
            fields: { coverage: field('SetField', { element: field('StringField', { choices: ['head', 'leftArm', 'all'] }) }) },
        });
        const coverageSection: SchemaSheetSection = { key: 'details', icon: 'fa-list', paths: ['coverage'], choiceLabels: { coverage: 'WH40K.Coverage' } };
        const coverageLayout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [coverageSection] };
        const coverage = buildSectionRows(coverageLayout, coverageSection, armour, { coverage: ['all'] }).at(0);
        expect(coverage?.kind === 'input' ? coverage.choices : null).toEqual({
            head: 'WH40K.Coverage.Head',
            leftArm: 'WH40K.Coverage.LeftArm',
            all: 'WH40K.Coverage.All',
        });
    });

    it('leaves out a structured field named whole, which its own controls edit', () => {
        const withDescription = field('SchemaField', {
            fields: {
                description: field('SchemaField', { fields: { value: field('HTMLField'), chat: field('StringField') } }),
                notes: field('StringField'),
            },
        });
        const textSection: SchemaSheetSection = { key: 'text', icon: 'fa-align-left', paths: ['description', 'notes'] };
        const textLayout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [textSection] };
        const textRows = buildSectionRows(textLayout, textSection, withDescription, { description: { value: '<p>x</p>', chat: '' }, notes: 'n' });
        expect(textRows.map((row) => row.name)).toEqual(['system.notes']);
    });

    it('labels every list on the way down', () => {
        expect(layoutLabelKeys(careerLayout)).toEqual(
            expect.arrayContaining(['WH40K.ItemFields.Test.FIELDS.ranks.label', 'WH40K.ItemFields.Test.FIELDS.ranks.advances.label']),
        );
    });
});

describe('a nullable group behind a switch (`group?`)', () => {
    const groupSchema = field('SchemaField', {
        fields: {
            notes: field('StringField'),
            alternativeTo: field('SchemaField', {
                fields: { fromRank: field('NumberField'), hostNames: field('ArrayField', { element: field('StringField') }) },
            }),
        },
    });
    const groupSection: SchemaSheetSection = {
        key: 'career',
        icon: 'fa-stairs',
        paths: ['notes', 'alternativeTo?', 'alternativeTo.fromRank', 'alternativeTo.hostNames[]'],
    };
    const groupLayout: SchemaSheetLayout = { type: 'test', labelPrefix: 'WH40K.ItemFields.Test', sections: [groupSection] };

    it('shows only the switch, off, while the group is null, so a save never sends its defaults', () => {
        const rows = buildSectionRows(groupLayout, groupSection, groupSchema, { notes: 'n', alternativeTo: null });
        expect(rows.map((row) => [row.kind, row.name])).toEqual([
            ['input', 'system.notes'],
            ['optional', 'system.alternativeTo'],
        ]);
        expect(rows.find((row) => row.kind === 'optional')).toMatchObject({ enabled: false, labelKey: 'WH40K.ItemFields.Test.FIELDS.alternativeTo.label' });
    });

    it("shows the switch, on, and the group's fields once it is set", () => {
        const rows = buildSectionRows(groupLayout, groupSection, groupSchema, { alternativeTo: { fromRank: 2, hostNames: ['Guardsman'] } });
        expect(rows.map((row) => [row.kind, row.name])).toEqual([
            ['input', 'system.notes'],
            ['optional', 'system.alternativeTo'],
            ['input', 'system.alternativeTo.fromRank'],
            ['list', 'system.alternativeTo.hostNames'],
        ]);
        expect(rows.find((row) => row.kind === 'optional')).toMatchObject({ enabled: true });
    });

    it('labels the switch without its marker', () => {
        expect(layoutLabelKeys(groupLayout)).toContain('WH40K.ItemFields.Test.FIELDS.alternativeTo.label');
        expect(layoutLabelKeys(groupLayout).some((key) => key.includes('?'))).toBe(false);
    });

    it.each([
        ['rider?', 'rider.'],
        ['tick.test?', 'tick.test.'],
    ])('puts the nullable %s group behind a switch, ahead of its fields', (toggle, prefix) => {
        const paths = ITEM_COMMON_LAYOUT.sections.flatMap((entry) => entry.paths);
        expect(paths).toContain(toggle);
        expect(paths.findIndex((path) => path.startsWith(prefix))).toBeGreaterThan(paths.indexOf(toggle));
    });

    it("puts the career's alternative-career block behind a switch", () => {
        const paths = ITEM_COMMON_LAYOUT.sections.flatMap((entry) => entry.paths);
        const toggle = paths.indexOf('careerAdvancement.alternativeTo?');
        expect(toggle).toBeGreaterThanOrEqual(0);
        expect(paths.findIndex((path) => path.startsWith('careerAdvancement.alternativeTo.'))).toBeGreaterThan(toggle);
    });
});

describe("a Critical Damage row's tests editor (#769)", () => {
    // effects: a severity-keyed map of rows, each with its list of tests.
    const crit = field('SchemaField', {
        fields: {
            effects: field('TypedObjectField', {
                element: field('SchemaField', {
                    fields: {
                        text: field('StringField'),
                        tests: field('ArrayField', {
                            element: field('SchemaField', {
                                fields: {
                                    characteristic: field('StringField', { choices: ['', 'toughness', 'agility'] }),
                                    condition: field('StringField'),
                                    sharedRoll: field('BooleanField'),
                                },
                            }),
                        }),
                        movement: field('SchemaField', {
                            fields: {
                                formula: field('StringField'),
                                direction: field('StringField', { choices: ['', 'away', 'scatter'] }),
                            },
                        }),
                    },
                }),
            }),
        },
    });
    const stored = {
        effects: {
            '4': {
                text: 'Toughness test or be Stunned for 1 round and knocked Prone.',
                tests: [
                    { characteristic: 'toughness', condition: 'stunned', sharedRoll: false },
                    { characteristic: 'toughness', condition: 'prone', sharedRoll: true },
                ],
                movement: { formula: '1d5', direction: 'away' },
            },
        },
    };
    const injuryLayout = criticalInjuryTestsLayout(4);
    const testsSection = injuryLayout.sections.at(0);
    if (testsSection === undefined) throw new Error('no tests section');
    const rows = buildSectionRows(injuryLayout, testsSection, crit, stored);

    it("lists the severity's tests under that severity's form path", () => {
        const list = rows.at(0);
        expect(list?.kind === 'list' ? [list.name, list.entries.length] : []).toEqual(['system.effects.4.tests', 2]);
        const prone = list?.kind === 'list' ? inputRows(list.entries.at(1)?.rows) : [];
        expect(prone.map((row) => [row.name, row.value])).toEqual([
            ['system.effects.4.tests.1.characteristic', 'toughness'],
            ['system.effects.4.tests.1.condition', 'prone'],
            ['system.effects.4.tests.1.sharedRoll', true],
        ]);
    });

    it('labels the columns and choices with the weapon-quality hit-test keys, the severity dropped', () => {
        const list = rows.at(0);
        const first = list?.kind === 'list' ? inputRows(list.entries.at(0)?.rows) : [];
        expect(first.map((row) => row.labelKey)).toEqual([
            'WH40K.ItemFields.Common.FIELDS.hitTests.characteristic.label',
            'WH40K.ItemFields.Common.FIELDS.hitTests.condition.label',
            'WH40K.ItemFields.Common.FIELDS.hitTests.sharedRoll.label',
        ]);
        expect(choiceLabelKey(layout, testsSection, 'effects.4.tests[].characteristic', 'toughness')).toBe('WH40K.Characteristic.Toughness');
    });

    it("then edits how the severity moves the struck creature (#767), under that severity's form path", () => {
        const movement = inputRows(rows.slice(1));
        expect(movement.map((row) => [row.name, row.value, row.labelKey])).toEqual([
            ['system.effects.4.movement.formula', '1d5', 'WH40K.ItemFields.Common.FIELDS.effects.movement.formula.label'],
            ['system.effects.4.movement.direction', 'away', 'WH40K.ItemFields.Common.FIELDS.effects.movement.direction.label'],
        ]);
        expect(choiceLabelKey(injuryLayout, testsSection, 'effects.4.movement.direction', 'scatter')).toBe(
            'WH40K.ItemFields.Common.FIELDS.effects.movement.direction.choices.Scatter',
        );
    });

    it('shows the whole severity map named bare as JSON text, never as an input Foundry cannot draw', () => {
        // The shared layout names `effects` whole; Foundry's formInput throws on a TypedObjectField.
        const wholeSection: SchemaSheetSection = { key: 'whole', icon: 'fa-list', paths: ['effects'] };
        const wholeLayout: SchemaSheetLayout = { type: 'criticalInjury', labelPrefix: 'WH40K.ItemFields.Common', sections: [wholeSection] };
        const effects = buildSectionRows(wholeLayout, wholeSection, crit, stored).at(0);
        expect(effects?.kind === 'input' && typeof effects.value === 'string' ? [effects.json, JSON.parse(effects.value)] : []).toEqual([
            true,
            stored.effects,
        ]);
    });
});
