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
import { describe, expect, it } from 'vitest';
import { isFormObject, type FormObject, type FormValue } from '../../src/module/applications/item/reference-list-edits';
import { choiceLabelKey, choiceValues, layoutLabelKeys, type SchemaNode, type SchemaSheetLayout } from '../../src/module/applications/item/schema-sheet-layout';
import { ITEM_COMMON_LAYOUT, SCHEMA_SHEET_LAYOUTS, SUPPLEMENTARY_LAYOUTS } from '../../src/module/applications/item/schema-sheet-layouts';
import { buildLangStub } from '../../src/module/testing/lang-stub';
import { bootFoundryOnce, type FoundryRuntime } from './lib/boot';
import { uneditableFields, writeReport } from './lib/field-coverage';
import { requireOrSkip } from './lib/has-foundry';
import { nodeAtLayoutPath } from './lib/schema-paths';

const ok = requireOrSkip('A');
const bootResult = await bootFoundryOnce();
const skipAll = !ok || !bootResult.booted;
const runtime: FoundryRuntime = bootResult.runtime ?? ({} as FoundryRuntime);

interface ItemConfigSurface {
    Item: {
        dataModels: Record<string, { schema: ValidatingNode }>;
        /** Foundry's Item; `validate({ changes })` dry-runs `updateSource`, the path a sheet's update takes. */
        documentClass: new (data: { name: string; type: string }) => { validate: (options: { changes: FormObject; strict: false }) => boolean };
    };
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

/** Fields left out of the audit: shared panels and play state. */
const NOT_AUTHORED = new RegExp(`${SHARED_FIELDS.source}|${PLAY_STATE.source}`);

/**
 * Fields a sheet sets through an action rather than a named control, by type,
 * each with the action: the NPC template's skill picker (`addSkill`) sets a trained
 * skill's key, name and characteristic together from the skill list.
 */
const ACTION_EDITED: Readonly<Record<string, readonly string[]>> = {
    npcTemplate: ['trainedSkills[].key', 'trainedSkills[].name', 'trainedSkills[].characteristic'],
};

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

/** Each item type's stored fields its sheet cannot edit. */
async function fieldGaps(dataModels: ItemConfigSurface['Item']['dataModels']): Promise<Record<string, string[]>> {
    const templates = await sheetTemplates();
    const gaps: Record<string, string[]> = {};
    for (const [type, model] of Object.entries(dataModels)) {
        const missing = uneditableFields(
            model.schema,
            {
                templates: templates.get(type) ?? [],
                layoutPaths: [...(layoutFor(type)?.sections ?? []), ...ITEM_COMMON_LAYOUT.sections].flatMap((section) => section.paths),
                actionEdited: Object.hasOwn(ACTION_EDITED, type) ? ACTION_EDITED[type] : [],
            },
            NOT_AUTHORED,
        );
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

    /**
     * A list's Add button appends its element's initial value (schema-entry-actions):
     * an initial value the update rejects makes it fail, and the entry never appears
     * (a career advance's `type` had no initial, so no advance could be added). Each
     * list is proposed with one new entry, a nested list's inside a new entry of its
     * parent, through the item's own update validation.
     */
    it("starts every list's new entry at a value that validates", () => {
        const failures: string[] = [];
        for (const [type, model] of Object.entries(config.Item.dataModels)) {
            const lists = listElements(model.schema, '');
            const initials = new Map(lists.map(({ path, element }) => [path, element.getInitialValue?.({}) ?? '']));
            for (const { path } of lists) {
                const item = new config.Item.documentClass({ name: 'Probe', type });
                if (!item.validate({ changes: { system: withNewEntry(path, initials) }, strict: false })) failures.push(`${type}: ${path}[]`);
            }
        }
        expect(failures).toEqual([]);
    });
});

/** A schema node whose lists' elements are walked. */
interface ValidatingNode extends SchemaNode {
    readonly fields?: Readonly<Record<string, ValidatingNode>>;
    readonly element?: ValidatingNode;
}

/** A copy of `target` with `value` at the dotted `path`, every object along the way copied, not replaced. */
function setAt(target: FormObject, path: string, value: FormValue): FormObject {
    const [key = '', ...rest] = path.split('.');
    const child = target[key];
    return { ...target, [key]: rest.length === 0 ? value : setAt(isFormObject(child) ? child : {}, rest.join('.'), value) };
}

/**
 * The `system` change adding one new entry to the list at `path` (`a[].b` is the list `b`
 * inside an entry of `a`): the list holds its element's initial value, inside a new entry of
 * each list above it.
 */
function withNewEntry(path: string, initials: ReadonlyMap<string, FormValue>): FormObject {
    const parts = path.split('[].');
    let list: FormValue[] = [initials.get(path) ?? ''];
    for (let depth = parts.length - 1; depth > 0; depth -= 1) {
        const parentPath = parts.slice(0, depth).join('[].');
        const parent = initials.get(parentPath);
        list = [setAt(isFormObject(parent) ? parent : {}, parts.slice(depth, depth + 1).join(''), list)];
    }
    return setAt({}, parts.slice(0, 1).join(''), list);
}

/** Every array's element under `node`, nested lists included, with its layout path. */
function listElements(node: ValidatingNode, path: string): Array<{ path: string; element: ValidatingNode }> {
    const found: Array<{ path: string; element: ValidatingNode }> = [];
    for (const [key, child] of Object.entries(node.fields ?? {})) {
        const childPath = path === '' ? key : `${path}.${key}`;
        if (child.element !== undefined && child.constructor.name === 'ArrayField') {
            found.push({ path: childPath, element: child.element }, ...listElements(child.element, `${childPath}[]`));
        } else found.push(...listElements(child, childPath));
    }
    return found;
}
