/**
 * Schema item sheets (#731): a per-type layout of field paths, turned into the
 * rows the shared `item-schema-sheet.hbs` template renders.
 *
 * A layout lists leaf paths into the item's `system` schema, grouped into
 * sections. `name[]` is an array of scalars (one input per entry);
 * `name[].sub` is a field of each entry in an array of objects. Every path's
 * label is the langpack key `<labelPrefix>.FIELDS.<path>.label` (with `[]`
 * dropped), Foundry's own field-label convention, so a test can check that
 * each one exists.
 *
 * Pure: it walks a schema through the structural {@link SchemaNode} shape and
 * never touches the `foundry` global, so it is testable without an Application.
 */
import { type FormValue, isFormObject } from './reference-list-edits.ts';

/** One section of a schema sheet's details tab. */
export interface SchemaSheetSection {
    /** Section key; its heading is `<labelPrefix>.Sections.<key>`. */
    readonly key: string;
    /** Font Awesome icon class for the heading (`fa-bolt`). */
    readonly icon: string;
    /**
     * Leaf paths into `system`, in display order: `a.b` for a field, `list[]` /
     * `list[].sub` for a list, `map{keySource}` for a keyed map of numbers, and
     * `map{keySource}.sub` for one field of each key's record (a skill's notes),
     * and `group?` for a nullable group (a career's alternative-career block), shown
     * as an on/off switch whose own paths (`group.sub`) appear only while it is on.
     */
    readonly paths: readonly string[];
    /** Label prefix for a section shared by several types; defaults to the layout's. */
    readonly labelPrefix?: string;
    /**
     * Choice fields whose option labels already live in the langpack, by path:
     * the namespace a value's label sits under (`'activation.type': 'WH40K.ActionType'`
     * labels `half-action` as `WH40K.ActionType.HalfAction`). Any other choice field's
     * options are labelled under `<prefix>.FIELDS.<path>.choices`.
     */
    readonly choiceLabels?: Readonly<Record<string, string>>;
    /**
     * Fields that share another path's labels, by key path (`'effects.tests': 'hitTests'`):
     * a Critical Damage row's tests are labelled as a weapon quality's, which store the
     * same fields (#769). Applied to field and choice labels alike.
     */
    readonly labelAliases?: Readonly<Record<string, string>>;
    /**
     * Play state rather than authoring: the rows stay live whenever the sheet is
     * editable, not only in edit mode (a Navigator advances a power's mastery in
     * play, as the generic sheet let them before #731).
     */
    readonly inPlay?: boolean;
    /**
     * The game lines the section belongs to, when only some do: a field every
     * character stores but only one line plays (an Only War regiment's kit, a
     * Rogue Trader colony). Absent means every line.
     */
    readonly gameSystems?: readonly string[];
}

/** The layout of one item type's schema sheet. */
export interface SchemaSheetLayout {
    /** The item type the sheet is registered for. */
    readonly type: string;
    /** Langpack prefix for section headings and field labels (`WH40K.ItemFields.Oath`). */
    readonly labelPrefix: string;
    readonly sections: readonly SchemaSheetSection[];
}

/**
 * The parts of a Foundry DataField the row builder reads. A SchemaField has
 * `fields`; an ArrayField or SetField has `element`. Foundry's SetField renders
 * its own multi-select, so it is an input, not a list.
 */
export interface SchemaNode {
    readonly fields?: Readonly<Record<string, SchemaNode>>;
    readonly element?: SchemaNode;
    /** Foundry's DataField#getInitialValue: the value a new array entry starts at. */
    getInitialValue?: (data: object) => FormValue;
    /** The field class; an `HTMLField` renders through the rich-text editor. */
    readonly constructor: { readonly name: string };
    /** A choice field's allowed values (Foundry also accepts a function returning them). */
    readonly choices?: readonly string[] | (() => readonly string[]);
}

/** A single input: the template renders it with `{{formInput field name=… value=…}}`. */
export interface SchemaInputRow {
    readonly kind: 'input';
    /** Form name, `system.<path>` with array indices (`system.abilities.2.name`). */
    readonly name: string;
    readonly labelKey: string;
    readonly field: SchemaNode;
    readonly value: FormValue;
    /** Rich text: the template uses the `{{editor}}` helper, as every item sheet does for HTML fields. */
    readonly html: boolean;
    /** A choice field's options, value → label key, for `{{formInput … choices= localize=true}}`. */
    readonly choices: Readonly<Record<string, string>> | null;
    /** A plain number: the template gives it a compact box sized to its value, not the full row. */
    readonly numeric: boolean;
    /**
     * `'number'` for a plain number, passed to `{{formInput}}` as its `type`. Without it a
     * number with a min and a max (a career advance's level, 1-4) renders as Foundry's
     * range slider, which cannot be empty: an unset value submitted NaN, failed the field,
     * and the update dropped the whole career table with no error.
     */
    readonly inputType: 'number' | null;
    /** A free-form object, shown as JSON text in a `data-schema-json` text area (`value` is that text). */
    readonly json: boolean;
}

/** One entry of a list row: its rows (inputs, or a list inside it), and its index for the remove button. */
interface SchemaListEntry {
    readonly index: number;
    readonly rows: readonly SchemaRow[];
}

/** An array field: one entry per stored element, plus add / remove controls. */
export interface SchemaListRow {
    readonly kind: 'list';
    /** The array's `system.` path, which the add / remove actions update. */
    readonly name: string;
    readonly labelKey: string;
    readonly entries: readonly SchemaListEntry[];
}

/** One key of a map row: an input for the value stored under that key (or under its sub-field). */
interface SchemaMapEntry {
    readonly name: string;
    /** The key's display label when the sheet resolves it (a skill's catalog name); else null. */
    readonly label: string | null;
    /** The key's langpack label, used when `label` is null. */
    readonly labelKey: string;
    readonly value: FormValue;
}

/**
 * A keyed map (an ObjectField such as an NPC's per-characteristic overrides), one
 * input per key of another stored object: `map{keySource}`. With a sub-field
 * (`skills{skills}.notes`) each input edits that field of its key's record.
 */
interface SchemaMapRow {
    readonly kind: 'map';
    /** The map's `system.` path; each entry's input is named under it. */
    readonly name: string;
    readonly labelKey: string;
    readonly entries: readonly SchemaMapEntry[];
    /** Whether the values are numbers (a number input) rather than text. */
    readonly numeric: boolean;
}

/** Resolves a map key's display label (`(mapPath, key) => label`), or null to use the langpack key. */
export type SchemaMapLabel = (mapPath: string, key: string) => string | null;

/** The keys of a named list a map row may hold (`map{@characteristics}`); the sheet supplies them. */
export type SchemaMapKeys = (listName: string) => readonly string[];

/**
 * A nullable group (`group?` in a layout): an on/off switch. Off, the group is
 * stored as null and none of its fields are in the form, so a save never turns
 * it on by submitting their defaults (a hand-made career became an Alternate
 * Rank on its first save). On, its fields follow as rows of their own.
 */
interface SchemaOptionalRow {
    readonly kind: 'optional';
    /** The group's `system.` path, which the toggle action sets to its defaults or to null. */
    readonly name: string;
    readonly labelKey: string;
    readonly enabled: boolean;
}

export type SchemaRow = SchemaInputRow | SchemaListRow | SchemaMapRow | SchemaOptionalRow;

function prefixOf(layout: SchemaSheetLayout, section: SchemaSheetSection): string {
    return section.labelPrefix ?? layout.labelPrefix;
}

/** The heading key for a section. */
function sectionLabelKey(layout: SchemaSheetLayout, section: SchemaSheetSection): string {
    return `${prefixOf(layout, section)}.Sections.${section.key}`;
}

/** The key path with its first matching alias applied (see {@link SchemaSheetSection.labelAliases}). */
function aliased(section: SchemaSheetSection, key: string): string {
    for (const [from, to] of Object.entries(section.labelAliases ?? {})) {
        if (key === from || key.startsWith(`${from}.`)) return `${to}${key.slice(from.length)}`;
    }
    return key;
}

/**
 * A layout path as a langpack key path: `[]`, a map's `{keys}`, a group's `?` and a fixed
 * key into a keyed record (`effects.3.tests`: one severity of a Critical Damage row) dropped, and a
 * field literally named `label` or `choices` escaped (`labelField`), so it never
 * collides with a list's own `.label` key or a field's `.choices` namespace (a
 * grant choice's `label` column sits in a list whose label is `….choices.label`).
 */
function keyPath(path: string): string {
    return path
        .replaceAll('[]', '')
        .replace(/\{[^}]*\}/g, '')
        .replace(/\?$/, '')
        .split('.')
        .filter((segment) => !/^\d+$/.test(segment))
        .map((segment) => (segment === 'label' || segment === 'choices' ? `${segment}Field` : segment))
        .join('.');
}

/** The label key for a section's path (`importantSkills[].name` → `….FIELDS.importantSkills.name.label`). */
function fieldLabelKey(layout: SchemaSheetLayout, section: SchemaSheetSection, path: string): string {
    return `${prefixOf(layout, section)}.FIELDS.${aliased(section, keyPath(path))}.label`;
}

/** The label key for one option of a choice field; the blank option is "None". */
export function choiceLabelKey(layout: SchemaSheetLayout, section: SchemaSheetSection, path: string, value: string): string {
    if (value === '') return 'WH40K.Common.None';
    const clean = aliased(
        section,
        path
            .replaceAll('[]', '')
            .split('.')
            .filter((segment) => !/^\d+$/.test(segment))
            .join('.'),
    );
    const namespace = section.choiceLabels?.[clean] ?? `${prefixOf(layout, section)}.FIELDS.${aliased(section, keyPath(path))}.choices`;
    const pascal = value
        .split(/[-_]/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
    // A value with no letters or digits (a reload of `-`) means none.
    return pascal === '' ? 'WH40K.Common.None' : `${namespace}.${pascal}`;
}

/**
 * A choice field's allowed values, or [] for a field without choices. A set of
 * choices (an armour's coverage) keeps them on its element; without them here the
 * row fell back to Foundry reading that bare array, which keyed every option by its
 * index (`0`…`6`), so the stored value was never selected and a save sent none.
 */
export function choiceValues(node: SchemaNode): readonly string[] {
    const choices = node.choices ?? (node.constructor.name === 'SetField' ? node.element?.choices : undefined);
    if (choices === undefined) return [];
    return typeof choices === 'function' ? choices() : choices;
}

function choiceMap(layout: SchemaSheetLayout, section: SchemaSheetSection, path: string, node: SchemaNode): Readonly<Record<string, string>> | null {
    const values = choiceValues(node);
    if (values.length === 0) return null;
    return Object.fromEntries(values.map((value) => [value, choiceLabelKey(layout, section, path, value)]));
}

/** Every label key a layout uses: its section headings, its fields and its lists. */
export function layoutLabelKeys(layout: SchemaSheetLayout): string[] {
    const keys = new Set<string>();
    for (const section of layout.sections) {
        keys.add(sectionLabelKey(layout, section));
        for (const path of section.paths) {
            keys.add(fieldLabelKey(layout, section, path));
            if (path.includes('{')) continue;
            // Every list on the way down has its own label (a career's ranks, then each rank's advances).
            for (let list = path.indexOf('[]'); list >= 0; list = path.indexOf('[]', list + 2)) keys.add(fieldLabelKey(layout, section, path.slice(0, list)));
        }
    }
    return [...keys].sort();
}

/** The schema node at a dotted path, or undefined. */
export function schemaNodeAt(root: SchemaNode, path: string): SchemaNode | undefined {
    let node: SchemaNode = root;
    for (const key of path.split('.')) {
        // An index (`ranks.0.advances`) steps into the array's element: a nested list's Add button names one.
        const child = /^\d+$/.test(key) ? node.element : node.fields?.[key];
        if (child === undefined) return undefined;
        node = child;
    }
    return node;
}

function valueAt(source: FormValue, path: string): FormValue {
    let value: FormValue = source;
    for (const key of path.split('.')) {
        if (!isFormObject(value)) return undefined;
        value = value[key];
    }
    return value;
}

function isHtml(node: SchemaNode): boolean {
    return node.constructor.name === 'HTMLField';
}

/**
 * An object edited as JSON text: an ObjectField of no fixed shape (a boon's
 * modifiers, a career's characteristic costs), or the structured element of a
 * list named with no columns. Foundry's `formInput` has no input for a
 * SchemaField and throws, so one never reaches it.
 */
function isFreeformObject(node: SchemaNode): boolean {
    // A TypedObjectField (a critical injury's effects, keyed by severity) has no input either.
    return ['ObjectField', 'SchemaField', 'TypedObjectField'].includes(node.constructor.name);
}

/** A number field with no choices: rendered as a compact box (operator, 2026-11-24). */
function isPlainNumber(node: SchemaNode, choices: Readonly<Record<string, string>> | null): boolean {
    return node.constructor.name === 'NumberField' && choices === null;
}

function asEntries(value: FormValue): readonly FormValue[] {
    return Array.isArray(value) ? value : [];
}

/**
 * The rows for one section, in layout order. Consecutive `list[]…` paths of the
 * same array become one list row whose entries hold a row per sub-path, a list
 * inside a list included. A path the schema does not have is skipped, so a
 * layout shared across types and lines shows only the fields the item's own
 * schema stores.
 */
export function buildSectionRows(
    layout: SchemaSheetLayout,
    section: SchemaSheetSection,
    schema: SchemaNode,
    source: FormValue,
    mapLabel: SchemaMapLabel = () => null,
    mapKeys: SchemaMapKeys = () => [],
): SchemaRow[] {
    return buildRows({ layout, section, root: source, mapLabel, mapKeys }, section.paths, schema, source, 'system', '');
}

/** What every level of {@link buildRows} shares. */
interface RowContext {
    readonly layout: SchemaSheetLayout;
    readonly section: SchemaSheetSection;
    /** The item's whole stored `system`, which a map's key source is read from. */
    readonly root: FormValue;
    readonly mapLabel: SchemaMapLabel;
    readonly mapKeys: SchemaMapKeys;
}

/**
 * The rows for `paths` (relative to `node` / `value`), in path order. Consecutive
 * `list[]…` paths of the same array become one list row; an entry's own paths are
 * built the same way, so a list inside a list (a career's ranks, each with its
 * advances) nests. `namePrefix` is the form name so far (`system`,
 * `system.ranks.2`), `labelPrefix` the layout path so far (`ranks[].`), which
 * names the row's langpack label.
 */
function buildRows(ctx: RowContext, paths: readonly string[], node: SchemaNode, value: FormValue, namePrefix: string, labelPrefix: string): SchemaRow[] {
    const rows: SchemaRow[] = [];
    const lists = new Map<string, string[]>();
    const order: Array<{ kind: 'input' | 'list' | 'optional'; path: string } | { kind: 'map'; path: string; keySource: string; sub: string }> = [];
    // Nullable groups that are off: their own paths have no row.
    const offGroups: string[] = [];
    for (const path of paths) {
        if (path.endsWith('?')) {
            const group = path.slice(0, -1);
            order.push({ kind: 'optional', path: group });
            if (valueAt(value, group) == null) offGroups.push(group);
            continue;
        }
        if (offGroups.some((group) => path.startsWith(`${group}.`))) continue;
        // A map: `map{keySource}`, or `map{keySource}.sub` for one field of each key's record.
        const brace = path.indexOf('{');
        const close = path.indexOf('}');
        if (brace > 0 && close > brace && (close === path.length - 1 || path.charAt(close + 1) === '.')) {
            order.push({ kind: 'map', path: path.slice(0, brace), keySource: path.slice(brace + 1, close), sub: path.slice(close + 2) });
            continue;
        }
        const marker = path.indexOf('[]');
        if (marker < 0) {
            order.push({ kind: 'input', path });
            continue;
        }
        const listPath = path.slice(0, marker);
        const sub = path.slice(marker + 2).replace(/^\./, '');
        const subs = lists.get(listPath);
        if (subs === undefined) {
            lists.set(listPath, [sub]);
            order.push({ kind: 'list', path: listPath });
        } else subs.push(sub);
    }
    const { layout, section } = ctx;
    const input = (field: SchemaNode, name: string, labelPath: string, current: FormValue): SchemaInputRow => {
        const choices = choiceMap(layout, section, labelPath, field);
        const json = isFreeformObject(field);
        const numeric = isPlainNumber(field, choices);
        return {
            kind: 'input',
            name,
            labelKey: fieldLabelKey(layout, section, labelPath),
            field,
            // A free-form object is edited as JSON text; the sheet parses it back on submit.
            value: json ? JSON.stringify(current ?? {}, null, 2) : current,
            html: isHtml(field),
            choices,
            numeric,
            inputType: numeric ? 'number' : null,
            json,
        };
    };
    for (const item of order) {
        const field = schemaNodeAt(node, item.path);
        if (field === undefined) continue;
        const labelPath = `${labelPrefix}${item.path}`;
        if (item.kind === 'map') {
            const suffix = item.sub === '' ? '' : `.${item.sub}`;
            rows.push({
                kind: 'map',
                name: `${namePrefix}.${item.path}`,
                labelKey: fieldLabelKey(layout, section, `${labelPath}${suffix}`),
                entries: mapKeysFor(ctx, item.keySource).map((key) => ({
                    name: `${namePrefix}.${item.path}.${key}${suffix}`,
                    label: ctx.mapLabel(labelPath, key),
                    labelKey: choiceLabelKey(layout, section, labelPath, key),
                    value: valueAt(value, `${item.path}.${key}${suffix}`),
                })),
                numeric: item.sub === '' || mapSubField(field, item.sub)?.constructor.name === 'NumberField',
            });
            continue;
        }
        if (item.kind === 'optional') {
            const enabled = valueAt(value, item.path) != null;
            rows.push({ kind: 'optional', name: `${namePrefix}.${item.path}`, labelKey: fieldLabelKey(layout, section, labelPath), enabled });
            continue;
        }
        if (item.kind === 'input') {
            // A structured field named whole (an item's `description` {value, chat, summary}) is
            // edited by its own controls (`system.description.value`), never as one row: a
            // second control named for the whole object breaks the form's expansion on submit.
            if (field.constructor.name === 'SchemaField') continue;
            rows.push(input(field, `${namePrefix}.${item.path}`, labelPath, valueAt(value, item.path)));
            continue;
        }
        const element = field.element;
        if (element === undefined) continue;
        const subs = lists.get(item.path) ?? [''];
        const listName = `${namePrefix}.${item.path}`;
        const entries = asEntries(valueAt(value, item.path)).map((entry, index) => ({
            index,
            rows: subs.every((sub) => sub === '')
                ? [input(element, `${listName}.${index}`, labelPath, entry)]
                : buildRows(ctx, subs, element, entry, `${listName}.${index}`, `${labelPath}[].`),
        }));
        rows.push({ kind: 'list', name: listName, labelKey: fieldLabelKey(layout, section, labelPath), entries });
    }
    return rows;
}

/** The schema of a map's sub-field, read off any key's record (every key has the same shape). */
function mapSubField(map: SchemaNode, sub: string): SchemaNode | undefined {
    return Object.values(map.fields ?? {})
        .map((record) => schemaNodeAt(record, sub))
        .find((node) => node !== undefined);
}

/**
 * A map row's keys: another stored object's keys (`map{other.path}`), or a list
 * the sheet supplies by name (`map{@characteristics}`, every characteristic key),
 * for a map that may hold any key of a fixed set.
 */
function mapKeysFor(ctx: RowContext, keySource: string): string[] {
    if (keySource.startsWith('@')) return [...ctx.mapKeys(keySource.slice(1))];
    const stored = valueAt(ctx.root, keySource);
    return isFormObject(stored) ? Object.keys(stored) : [];
}

/** One section of a schema sheet, ready for `templates/item/partial/schema-sections.hbs`. */
export interface SchemaSectionView {
    readonly labelKey: string;
    readonly icon: string;
    readonly rows: readonly SchemaRow[];
    /** Whether the rows are live outside edit mode (`SchemaSheetSection.inPlay`). */
    readonly inPlay: boolean;
}

/** Every section of a layout as rows against the item's schema and stored source. */
export function buildSchemaSections(
    layout: SchemaSheetLayout,
    schema: SchemaNode,
    source: FormValue,
    mapLabel?: SchemaMapLabel,
    mapKeys?: SchemaMapKeys,
): SchemaSectionView[] {
    return layout.sections.map((section) => ({
        labelKey: sectionLabelKey(layout, section),
        icon: section.icon,
        rows: buildSectionRows(layout, section, schema, source, mapLabel, mapKeys),
        inPlay: section.inPlay === true,
    }));
}
