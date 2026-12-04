/**
 * Tier A (operator 2026-12-04: "All entities should be creatable in system with
 * that setting and all should fully function"): every item type's sheet can edit
 * every field the type stores, so a record made in play with In-Game Record
 * Creation works like a compendium one.
 *
 * The schema-sheet suite (`schema-item-sheets.test.ts`) only proves this for the
 * types whose whole sheet is a schema layout. A hand-built sheet carries a
 * supplementary layout for some fields and edits the rest in its own templates,
 * and nothing checked the two together: a career's advance table
 * (`careerAdvancement`) was editable nowhere, so a hand-made career could be
 * picked in the builder but offered no advances.
 *
 * A stored field counts as editable when the type's layout lists it, or one of
 * its sheet's templates (following partials) has a control named for it.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { duplicatesOwnControl } from '../../src/module/applications/item/schema-row-support';
import { choiceLabelKey, choiceValues, layoutLabelKeys, type SchemaNode, type SchemaSheetLayout } from '../../src/module/applications/item/schema-sheet-layout';
import { ITEM_COMMON_LAYOUT, SCHEMA_SHEET_LAYOUTS, SUPPLEMENTARY_LAYOUTS } from '../../src/module/applications/item/schema-sheet-layouts';
import { buildLangStub } from '../../src/module/testing/lang-stub';
import { readRepoFile } from '../lib/repo-file';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { requireOrSkip } from './lib/has-foundry';
import { nodeAtLayoutPath } from './lib/schema-paths';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface ItemConfigSurface {
    Item: { dataModels: Record<string, { schema: SchemaNode }> };
}

/** Fields every item sheet edits through shared panels, or the system writes itself (as in schema-item-sheets). */
const SHARED_FIELDS = /^(?:description\.|source\.|acquired$|identifier$|variantOf$|homebrew\.)/;

/**
 * Play state the system writes as the item is used, not authored content: a new
 * record starts at the schema's initial value and play moves it on. Equip / stow /
 * container (`state.*`), a jam, a recharge mark, a single-use secondary's spent
 * flag, the loaded magazine (built by Reload), the fitted-modification entries
 * (the weapon sheet's fitting and drop), and a quantity of a stack held on an actor.
 */
const PLAY_STATE =
    /^(?:state\.|jammed$|rechargeMark\.|secondaryUsed$|clip\.magazine\[\]|modifications\[\]|clip\.value$|selectedChoices$|activeModifiers\[\]|rollResults\.)/;
// The last three are an origin's per-character results, written by the Origin Path
// Builder as the character is made (the choices picked, the modifiers they apply,
// the wounds / fate / thrones rolled), not part of the origin itself.

/**
 * Fields a sheet sets through an action rather than a named control, by type,
 * each with the action: the NPC template's skill picker (`addSkill`) sets a trained
 * skill's key, name and characteristic together from the skill list.
 */
const ACTION_EDITED: Readonly<Record<string, readonly string[]>> = {
    npcTemplate: ['trainedSkills[].key', 'trainedSkills[].name', 'trainedSkills[].characteristic'],
};

/** A schema's stored leaves as layout paths: `a.b`, `list[]` for scalar arrays, `list[].sub` for arrays of objects. */
function leafPaths(node: SchemaNode, path: string, out: string[]): string[] {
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
/** A control's `system.` path: an input's `name`, a rich-text editor's `target`, or an older editor's `data-edit`. */
const CONTROL_NAME = /(?:name|target|data-edit)=["']system\.([^"']+)["']/g;

/** Every `system.` control name in a template and the partials it includes, as layout paths. */
function templateNames(template: string, seen = new Set<string>()): string[] {
    const file = template.replace('systems/wh40k-rpg/', 'src/').replace(/(?<!\.hbs)$/, '.hbs');
    if (seen.has(file)) return [];
    seen.add(file);
    let source: string;
    try {
        source = readRepoFile(file);
    } catch {
        return [];
    }
    const names = [...source.matchAll(CONTROL_NAME)].map((match) => toLayoutPath(match[1]));
    for (const match of source.matchAll(PARTIAL)) names.push(...templateNames(match[1], seen));
    return names;
}

/** A control name as a layout path: an interpolated index becomes `[]`, an interpolated tail a `*` prefix. */
function toLayoutPath(name: string): string {
    return name
        .replace(/\.\{\{[^}]*\}\}(?=\.|$)/g, '[]')
        .replace(/\.(\d+)(?=\.|$)/g, '[]')
        .replace(/\[\]\.\[\]/g, '[]');
}

/**
 * Whether a stored leaf is reached by a layout path or a control name: exactly; a
 * trailing `[]` name reaches the entry's fields; a name under the leaf
 * (`modifiers.characteristics.agility`) reaches a keyed map leaf.
 */
function covered(leaf: string, reach: ReadonlySet<string>): boolean {
    if (reach.has(leaf)) return true;
    return [...reach].some(
        // An interpolated key under a map (`modifiers.characteristics.{{@key}}` → `…characteristics[]`) edits the map itself,
        // as does a key's own field (`effects.{{sev}}.permanent`); a list kept as one joined text box (`name="system.tags"`)
        // edits the list.
        (path) =>
            (path.endsWith('[]') && leaf.startsWith(path.slice(0, -2))) ||
            path.startsWith(`${leaf}.`) ||
            path.startsWith(`${leaf}[]`) ||
            (leaf.endsWith('[]') && path === leaf.slice(0, -2)),
    );
}

/** A layout path's row as the form names it: a list's array, a map's field, an input's own path (with `system.`). */
function rowName(path: string): string {
    const list = path.indexOf('[]');
    const brace = path.indexOf('{');
    const end = list >= 0 ? list : brace >= 0 ? brace : path.length;
    return `system.${path.slice(0, end)}`;
}

/** A layout path as the leaf it edits (`map{keys}` edits the map). */
const leafOf = (path: string): string => path.replace(/\{[^}]*\}$/, '');

/** The templates of every registered item sheet, by type. */
async function sheetTemplates(): Promise<Map<string, string[]>> {
    const { ITEM_SHEETS } = await import('../../src/module/applications/item/item-sheet-registry');
    const byType = new Map<string, string[]>();
    for (const entry of ITEM_SHEETS) {
        const parts = (entry.sheet as { PARTS?: Record<string, { template: string }> }).PARTS ?? {};
        const templates = Object.values(parts).map((part) => part.template);
        for (const type of entry.types ?? []) byType.set(type, templates);
    }
    return byType;
}

function layoutFor(type: string): SchemaSheetLayout | undefined {
    return (
        SCHEMA_SHEET_LAYOUTS.find((layout) => layout.type === type) ?? (Object.hasOwn(SUPPLEMENTARY_LAYOUTS, type) ? SUPPLEMENTARY_LAYOUTS[type] : undefined)
    );
}

/** Write `value` as JSON to the file the env var names, when it names one (the work list for a fix run). */
function writeReport(envName: string, value: object): void {
    const file = process.env[envName];
    if (file !== undefined && file !== '') writeFileSync(file, JSON.stringify(value, null, 1));
}

/** Each item type's stored fields its sheet cannot edit. */
async function fieldGaps(dataModels: ItemConfigSurface['Item']['dataModels']): Promise<Record<string, string[]>> {
    const templates = await sheetTemplates();
    const gaps: Record<string, string[]> = {};
    for (const [type, model] of Object.entries(dataModels)) {
        const own = (templates.get(type) ?? []).flatMap((template) => templateNames(template));
        const ownNames = new Set(own.map((path) => `system.${path.replaceAll('[]', '.0')}`));
        // A shared row the sheet's own template already has is dropped at render, as the sheet does.
        const laidOut = [...(layoutFor(type)?.sections ?? []), ...ITEM_COMMON_LAYOUT.sections]
            .flatMap((section) => section.paths)
            .filter((path) => !duplicatesOwnControl(rowName(path), ownNames))
            .map(leafOf);
        const actions = Object.hasOwn(ACTION_EDITED, type) ? ACTION_EDITED[type] : [];
        const reach = new Set<string>([...laidOut, ...own, ...actions]);
        const missing = leafPaths(model.schema, '', [])
            .filter((path) => !SHARED_FIELDS.test(path) && !PLAY_STATE.test(path))
            .filter((path) => !covered(path, reach));
        if (missing.length > 0) gaps[type] = missing;
    }
    return gaps;
}

/** Every langpack key the shared sections use on some type that does not exist. */
function missingLabels(dataModels: ItemConfigSurface['Item']['dataModels']): string[] {
    const { has } = buildLangStub();
    const missing = new Set<string>();
    const layout = ITEM_COMMON_LAYOUT;
    for (const model of Object.values(dataModels)) {
        for (const section of layout.sections) {
            const present = section.paths.filter((path) => nodeAtLayoutPath(model.schema, path) !== undefined);
            if (present.length === 0) continue;
            const keys = [
                `${section.labelPrefix ?? layout.labelPrefix}.Sections.${section.key}`,
                ...layoutLabelKeys({ ...layout, sections: [{ ...section, paths: present }] }),
                ...present
                    .filter((path) => !path.includes('{'))
                    .flatMap((path) => {
                        const node = nodeAtLayoutPath(model.schema, path);
                        return node === undefined ? [] : choiceValues(node).map((value) => choiceLabelKey(layout, section, path, value));
                    }),
            ];
            for (const key of keys) if (!has(key)) missing.add(key);
        }
    }
    return [...missing].sort();
}

describe.skipIf(skipAll)('every item type can edit every field it stores (Tier A)', () => {
    const config = runtime.CONFIG as ItemConfigSurface;

    it('leaves no stored field uneditable on its sheet', async () => {
        const gaps = await fieldGaps(config.Item.dataModels);
        // The full list is the work list; it prints whole so one run shows every gap.
        writeReport('FIELD_COVERAGE_REPORT', gaps);
        process.stderr.write(
            `[item-sheet-field-coverage] ${Object.entries(gaps)
                .map(([type, paths]) => `${type}:${paths.length}`)
                .join(' ')}\n`,
        );
        expect(gaps).toEqual({});
    });

    it('labels every shared-section heading, field and choice option on every type', () => {
        const missing = missingLabels(config.Item.dataModels);
        writeReport('FIELD_COVERAGE_LABELS', missing);
        expect(missing).toEqual([]);
    });
});
