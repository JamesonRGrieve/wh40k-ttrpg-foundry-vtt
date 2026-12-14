/**
 * Field coverage for the Tier A "every stored field is editable" suites (operator
 * 2026-12-04: every entity creatable in play and fully functional), shared by the
 * item and actor audits.
 *
 * A stored field counts as editable when one of the sheet's layout paths lists it
 * (minus a row the sheet's own template already has, which the sheet drops at
 * render), or one of its templates (following partials) has a control named for
 * it: an input's `name`, a rich-text editor's `target`, or an older editor's
 * `data-edit`.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { duplicatesOwnControl } from '../../../src/module/applications/item/schema-row-support';
import type { SchemaNode } from '../../../src/module/applications/item/schema-sheet-layout';
import { readRepoFile } from '../../lib/repo-file';

/** A schema's stored leaves as layout paths: `a.b`, `list[]` for scalar arrays, `list[].sub` for arrays of objects. */
export function leafPaths(node: SchemaNode, path = '', out: string[] = []): string[] {
    if (node.fields !== undefined && node.constructor.name !== 'TypeDataField') {
        for (const [key, child] of Object.entries(node.fields)) leafPaths(child, path === '' ? key : `${path}.${key}`, out);
        return out;
    }
    if (node.constructor.name === 'ArrayField' && node.element !== undefined) {
        if (node.element.fields === undefined) out.push(`${path}[]`);
        else for (const [key, child] of Object.entries(node.element.fields)) leafPaths(child, `${path}[].${key}`, out);
        return out;
    }
    out.push(path);
    return out;
}

const PARTIAL = /\{\{#?>\s*["']?(systems\/wh40k-rpg\/templates\/[^\s"'}]+)/g;
/**
 * A control's `system.` path: an input's `name` (or one handed to a shared partial,
 * `{{> field-row name="system.crew.notes"}}`), a rich-text editor's `target`, an
 * older editor's `data-edit`, an inline counter's `data-field` / `data-sidebar-field`,
 * or a partial's `field` / `valueName` / `maxName` parameter. (A `path` parameter
 * names a list for its remove button, which edits nothing.)
 */
const CONTROL_NAME = /(?<![\w-])(?:name|target|data-edit|data-field|data-sidebar-field|field|valueName|maxName)=["']system\.([^"'\s]+)["']/g;

/**
 * A faction field's shared control (#796), whose view names its input at render:
 * `field=factionFields.allegiance` draws the `system.allegiance` input.
 */
const FACTION_CONTROL = /\/faction-link-field\.hbs\s+field=factionFields\.(\w+)/g;

/** A control name as a layout path: an interpolated or numeric index becomes `[]`. */
function toLayoutPath(name: string): string {
    return name
        .replace(/\.\{\{[^}]*\}\}(?=\.|$)/g, '[]')
        .replace(/\.(\d+)(?=\.|$)/g, '[]')
        .replace(/\[\]\.\[\]/g, '[]');
}

/** Every `system.` control name in a template and the partials it includes, as layout paths. */
export function templateNames(template: string, seen = new Set<string>()): string[] {
    const file = template.replace('systems/wh40k-rpg/', 'src/').replace(/(?<!\.hbs)$/, '.hbs');
    if (seen.has(file)) return [];
    seen.add(file);
    let source: string;
    try {
        source = readRepoFile(file);
    } catch {
        return [];
    }
    const names = [
        ...[...source.matchAll(CONTROL_NAME)].map((match) => toLayoutPath(match[1])),
        ...[...source.matchAll(FACTION_CONTROL)].map((match) => match[1]),
    ];
    for (const match of source.matchAll(PARTIAL)) names.push(...templateNames(match[1], seen));
    return names;
}

/**
 * Whether a stored leaf is reached by a layout path or a control name: exactly; a
 * trailing `[]` name reaches the entry's fields; an interpolated key under a map
 * (`modifiers.characteristics.{{@key}}`), or a key's own field
 * (`effects.{{sev}}.permanent`), reaches the map; a list kept as one joined text
 * box (`name="system.tags"`) reaches the list.
 */
function covered(leaf: string, reach: ReadonlySet<string>): boolean {
    if (reach.has(leaf)) return true;
    return [...reach].some(
        (path) =>
            (path.endsWith('[]') && leaf.startsWith(path.slice(0, -2))) ||
            path.startsWith(`${leaf}.`) ||
            path.startsWith(`${leaf}[]`) ||
            (leaf.endsWith('[]') && path === leaf.slice(0, -2)) ||
            // A whole object or list written at once (`{'system.chaseState': state}`, `[...entries, entry]`) reaches the fields inside it.
            leaf.startsWith(`${path}.`) ||
            leaf.startsWith(`${path}[]`) ||
            keyedPattern(path)?.test(leaf) === true,
    );
}

/** A map-key path (`skills[].advance`, from `skills.{{key}}.advance`) as a pattern over a map's stored leaves (`skills.acrobatics.advance`). */
function keyedPattern(path: string): RegExp | null {
    if (!path.includes('[].')) return null;
    const escaped = path.split('[]').map((part) => part.replace(/[.*+?^${}()|\\]/g, '\\$&'));
    // A keyed path reaches its own leaf and, written whole, the fields inside it.
    return new RegExp(`^${escaped.join('(?:\\[\\]|\\.[^.\\[]+)')}(?:$|\\.|\\[\\])`);
}

/** A layout path's row as the form names it: a list's array, a map's field, an input's own path (with `system.`). */
function rowName(path: string): string {
    const list = path.indexOf('[]');
    const brace = path.indexOf('{');
    const end = list >= 0 ? list : brace >= 0 ? brace : path.length;
    return `system.${path.slice(0, end)}`;
}

/** What a sheet edits a document type through. */
export interface SheetReach {
    /** The sheet's own templates (`systems/wh40k-rpg/templates/…`). */
    readonly templates: readonly string[];
    /** The layout paths its shared schema rows render. */
    readonly layoutPaths: readonly string[];
    /** Fields the sheet sets through an action rather than a named control. */
    readonly actionEdited?: readonly string[];
}

/** The stored fields of `schema` the sheet cannot edit, leaving out those `exclude` matches. */
export function uneditableFields(schema: SchemaNode, sheet: SheetReach, exclude: RegExp): string[] {
    const own = sheet.templates.flatMap((template) => templateNames(template));
    const ownNames = new Set(own.map((path) => `system.${path.replaceAll('[]', '.0')}`));
    // A shared row the sheet's own template already has is dropped at render, as the sheet does.
    const laidOut = sheet.layoutPaths
        .filter((path) => !duplicatesOwnControl(rowName(path), ownNames))
        .map((path) => path.replace(/\{[^}]*\}(?=\.)/g, '[]').replace(/\{[^}]*\}$/, ''));
    const reach = new Set<string>([...laidOut, ...own, ...(sheet.actionEdited ?? [])]);
    return leafPaths(schema)
        .filter((path) => !exclude.test(path))
        .filter((path) => !covered(path, reach));
}

/**
 * A `system.` path that application code writes as an update key: `{'system.fatigue.value': n}`,
 * `` [`system.skills.${key}.advance`]: n ``, or an `update(`, `updateSource(` or `setProperty(`
 * call's string path argument.
 */
const CODE_WRITES = [
    /(['"`])system\.([\w.]+(?:\$\{[^}]+\}[\w.]*)*)\1\s*[:\]]/g,
    /(?:update(?:Source)?|setProperty)\(\s*[\w.]*,?\s*(['"`])system\.([\w.]+(?:\$\{[^}]+\}[\w.]*)*)\1/g,
];

/** Application code, data-model actions included (a horde's magnitude log); prepare steps never write by literal key. */
const WRITER_SOURCE = /^src\/module\/.*(?<!\.test|\.stories|\.d)\.ts$/;

/**
 * Every `system.` path application code writes by name, as layout paths: a sheet action,
 * a dialog's commit, a combat or chase flow's state. Such a field is set in play without
 * a named form control, so it is not a gap.
 */
export function codeWrittenPaths(): string[] {
    const files = (readdirSync('src/module', { recursive: true }) as string[]).map((file) => `src/module/${file}`).filter((file) => WRITER_SOURCE.test(file));
    return files.flatMap((file) => {
        const source = readRepoFile(file);
        return CODE_WRITES.flatMap((pattern) => [...source.matchAll(pattern)].map((match) => toLayoutPath(match[2].replace(/\$\{[^}]+\}/g, '{{key}}'))));
    });
}

/** Write `value` as JSON to the file the env var names, when it names one (the work list for a fix run). */
export function writeReport(envName: string, value: object): void {
    const file = process.env[envName];
    if (file !== undefined && file !== '') writeFileSync(file, JSON.stringify(value, null, 1));
}
