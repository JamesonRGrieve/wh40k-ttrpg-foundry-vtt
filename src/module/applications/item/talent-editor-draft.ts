/**
 * @file The talent editor's working copy: pure functions behind `TalentEditorDialog`.
 *
 * The dialog renders its rows from a draft, never from the item, so adding or
 * removing a row and switching tabs keep what the user has typed. Rows carry every
 * stored field, including the ones the dialog has no input for (a situational row's
 * icon, test variant, once-per-round limit and failure consequence), so saving never
 * drops them.
 */

import type { SituationalModifierRow } from '../../data/shared/modifiers-template.ts';

/** A keyed number: a modifier or a characteristic requirement. */
export interface DraftValueRow {
    key: string;
    value: number;
}

interface DraftNameRow {
    name: string;
}

interface DraftOtherRow extends DraftValueRow {
    label: string;
    mode: string;
}

interface DraftGrantedSkill extends DraftNameRow {
    specialization: string;
    level: string;
}

interface DraftGrantedTalent extends DraftNameRow {
    specialization: string;
    uuid: string;
}

interface DraftGrantedTrait extends DraftNameRow {
    level: number | null;
    uuid: string;
}

interface DraftGrantedAbility extends DraftNameRow {
    description: string;
}

export interface TalentDraft {
    text: string;
    lists: {
        'prerequisites.characteristics': DraftValueRow[];
        'prerequisites.skills': DraftNameRow[];
        'prerequisites.talents': DraftNameRow[];
        'modifiers.characteristics': DraftValueRow[];
        'modifiers.skills': DraftValueRow[];
        'modifiers.combat': DraftValueRow[];
        'modifiers.resources': DraftValueRow[];
        'modifiers.other': DraftOtherRow[];
        'situational.characteristics': SituationalModifierRow[];
        'situational.skills': SituationalModifierRow[];
        'situational.combat': SituationalModifierRow[];
        'grants.skills': DraftGrantedSkill[];
        'grants.talents': DraftGrantedTalent[];
        'grants.traits': DraftGrantedTrait[];
        'grants.specialAbilities': DraftGrantedAbility[];
    };
}

export type DraftListKey = keyof TalentDraft['lists'];

/** The part of a talent's `system` the editor reads. */
export interface TalentEditorSource {
    prerequisites: { text: string; characteristics: Record<string, number>; skills: string[]; talents: string[] };
    modifiers: {
        characteristics: Record<string, number>;
        skills: Record<string, number>;
        combat: Record<string, number>;
        resources: Record<string, number>;
        other: DraftOtherRow[];
        situational: { characteristics: SituationalModifierRow[]; skills: SituationalModifierRow[]; combat: SituationalModifierRow[] };
    };
    grants: {
        skills: DraftGrantedSkill[];
        talents: DraftGrantedTalent[];
        traits: DraftGrantedTrait[];
        specialAbilities: DraftGrantedAbility[];
    };
}

/** What a form input yields: FormDataExtended casts numbers and booleans, and reads an empty number box as null. */
export type FormValue = string | number | boolean | null | undefined;

const BLANK_VALUE = (): DraftValueRow => ({ key: '', value: 0 });
const BLANK_NAME = (): DraftNameRow => ({ name: '' });
const BLANK_SITUATIONAL = (): SituationalModifierRow => ({ key: '', value: 0, condition: '', icon: 'fa-exclamation-triangle' });

/** An empty row of each list, as its Add button makes it. */
const BLANK_ROWS: { [K in DraftListKey]: () => TalentDraft['lists'][K][number] } = {
    'prerequisites.characteristics': BLANK_VALUE,
    'prerequisites.skills': BLANK_NAME,
    'prerequisites.talents': BLANK_NAME,
    'modifiers.characteristics': BLANK_VALUE,
    'modifiers.skills': BLANK_VALUE,
    'modifiers.combat': BLANK_VALUE,
    'modifiers.resources': BLANK_VALUE,
    'modifiers.other': () => ({ key: '', label: '', value: 0, mode: 'add' }),
    'situational.characteristics': BLANK_SITUATIONAL,
    'situational.skills': BLANK_SITUATIONAL,
    'situational.combat': BLANK_SITUATIONAL,
    'grants.skills': () => ({ name: '', specialization: '', level: 'trained' }),
    'grants.talents': () => ({ name: '', specialization: '', uuid: '' }),
    'grants.traits': () => ({ name: '', level: null, uuid: '' }),
    'grants.specialAbilities': () => ({ name: '', description: '' }),
};

/** Whether `category.type`, as the template's buttons carry it, names one of the editor's lists. */
export function isDraftListKey(key: string): key is DraftListKey {
    return key in BLANK_ROWS;
}

/** The stored non-zero values as rows; a zero is an absent modifier. */
function valueRows(record: Record<string, number>): DraftValueRow[] {
    return Object.entries(record).flatMap(([key, value]) => (value !== 0 ? [{ key, value }] : []));
}

/** The working copy of a talent. Shares nothing with the talent's own data. */
export function draftFromTalent(source: TalentEditorSource): TalentDraft {
    const { prerequisites, modifiers, grants } = source;
    const copy = <T extends object>(rows: readonly T[]): T[] => rows.map((row) => ({ ...row }));
    return {
        text: prerequisites.text,
        lists: {
            'prerequisites.characteristics': valueRows(prerequisites.characteristics),
            'prerequisites.skills': prerequisites.skills.map((name) => ({ name })),
            'prerequisites.talents': prerequisites.talents.map((name) => ({ name })),
            'modifiers.characteristics': valueRows(modifiers.characteristics),
            'modifiers.skills': valueRows(modifiers.skills),
            'modifiers.combat': valueRows(modifiers.combat),
            'modifiers.resources': valueRows(modifiers.resources),
            'modifiers.other': copy(modifiers.other),
            'situational.characteristics': copy(modifiers.situational.characteristics),
            'situational.skills': copy(modifiers.situational.skills),
            'situational.combat': copy(modifiers.situational.combat),
            'grants.skills': copy(grants.skills),
            'grants.talents': copy(grants.talents),
            'grants.traits': copy(grants.traits),
            'grants.specialAbilities': copy(grants.specialAbilities),
        },
    };
}

/** Append an empty row to a list. */
export function addDraftRow(draft: TalentDraft, key: DraftListKey): void {
    const rows: object[] = draft.lists[key];
    rows.push(BLANK_ROWS[key]());
}

/** Remove one row of a list; an index outside it changes nothing. */
export function removeDraftRow(draft: TalentDraft, key: DraftListKey, index: number): void {
    if (index >= 0) draft.lists[key].splice(index, 1);
}

/** A form value in the type the field already holds; an empty or unreadable number is 0, or null where the field allows it. */
function coerce(field: string, current: FormValue, next: FormValue): FormValue {
    const nullable = field === 'level' && typeof current !== 'string';
    if (typeof current !== 'number' && !nullable) return typeof next === 'string' ? next : String(next ?? '');
    const parsed = next === null || next === undefined || next === '' ? Number.NaN : Number(next);
    if (Number.isFinite(parsed)) return parsed;
    return nullable ? null : 0;
}

/**
 * Read the form back into the draft. `values` is FormDataExtended's flat object,
 * keyed `category.type.index.field`; a field the draft has no row for is ignored.
 */
export function readFormIntoDraft(draft: TalentDraft, values: Readonly<Record<string, FormValue>>): void {
    for (const [path, value] of Object.entries(values)) {
        if (path === 'prerequisites.text') {
            draft.text = String(value ?? '');
            continue;
        }
        const [category = '', type = '', index = '', field = ''] = path.split('.');
        const key = `${category}.${type}`;
        if (!isDraftListKey(key)) continue;
        const rows: object[] = draft.lists[key];
        const row = rows[Number(index)];
        if (row === undefined || !(field in row)) continue;
        const current = (row as Record<string, FormValue>)[field];
        Object.assign(row, { [field]: coerce(field, current, value) });
    }
}

/**
 * A keyed-number map to store. Foundry merges these maps, and an owned talent is
 * joined over its compendium original, so a key that is merely left out keeps its
 * old value: a removed key is stored as 0.
 */
function valueMap(rows: readonly DraftValueRow[], stored: Record<string, number>): Record<string, number> {
    const map: Record<string, number> = Object.fromEntries(Object.keys(stored).map((key) => [key, 0]));
    for (const { key, value } of rows) if (key !== '') map[key] = value;
    return map;
}

/** The `Item.update` payload that stores the draft. Rows with no key or name are dropped. */
export function draftToUpdate(draft: TalentDraft, stored: TalentEditorSource): Record<string, object | string> {
    const { lists } = draft;
    const keyed = <T extends { key: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.key !== '');
    const named = <T extends { name: string }>(rows: readonly T[]): T[] => rows.filter((row) => row.name.trim() !== '');
    const names = (rows: readonly DraftNameRow[]): string[] => named(rows).map((row) => row.name);
    return {
        'system.prerequisites.text': draft.text,
        'system.prerequisites.characteristics': valueMap(lists['prerequisites.characteristics'], stored.prerequisites.characteristics),
        'system.prerequisites.skills': names(lists['prerequisites.skills']),
        'system.prerequisites.talents': names(lists['prerequisites.talents']),
        'system.modifiers.characteristics': valueMap(lists['modifiers.characteristics'], stored.modifiers.characteristics),
        'system.modifiers.skills': valueMap(lists['modifiers.skills'], stored.modifiers.skills),
        'system.modifiers.combat': valueMap(lists['modifiers.combat'], stored.modifiers.combat),
        'system.modifiers.resources': valueMap(lists['modifiers.resources'], stored.modifiers.resources),
        'system.modifiers.other': keyed(lists['modifiers.other']).map((row) => ({ ...row, label: row.label !== '' ? row.label : row.key })),
        'system.modifiers.situational.characteristics': keyed(lists['situational.characteristics']),
        'system.modifiers.situational.skills': keyed(lists['situational.skills']),
        'system.modifiers.situational.combat': keyed(lists['situational.combat']),
        'system.grants.skills': named(lists['grants.skills']),
        'system.grants.talents': named(lists['grants.talents']),
        'system.grants.traits': named(lists['grants.traits']),
        'system.grants.specialAbilities': named(lists['grants.specialAbilities']),
    };
}

/**
 * Select options with every key in use among them. A stored key the list does not
 * offer would otherwise show as "Select…" and be lost on save.
 */
export function optionsWithStoredKeys<T extends { value: string; label: string }>(
    options: readonly T[],
    rows: readonly { key: string }[],
    label: (key: string) => string,
): Array<T | { value: string; label: string }> {
    const known = new Set(options.map((option) => option.value));
    const extra = [...new Set(rows.map((row) => row.key))].filter((key) => key !== '' && !known.has(key));
    return [...options, ...extra.map((key) => ({ value: key, label: label(key) }))];
}
