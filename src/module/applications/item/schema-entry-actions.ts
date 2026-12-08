/**
 * @file Add / remove an entry of a stored array, from any item sheet.
 *
 * Every item sheet renders the shared schema rows (`schema-field-row.hbs`), whose
 * lists carry an Add button (`addEntry`) and a remove button per entry
 * (`removeEntry`, `remove-entry-button.hbs`); a nullable group's switch toggles
 * it (`toggleGroup`). BaseItemSheet binds them all, so a
 * list works on a hand-built sheet as on a schema sheet, a list inside a list
 * (a career rank's advances) included: the button's `data-path` names the array,
 * indices and all (`system.careerAdvancement.ranks.2.advances`).
 *
 * An `ArrayField` cannot be patched by index, so an edit rewrites the outermost
 * stored array that contains the change ({@link updateSystemPath}).
 */

import { getMaterializedItemSource } from '../../utils/item-variant-utils.ts';
import type BaseItemSheet from './base-item-sheet.ts';
import { buildArrayPathUpdate, type FormObject, type FormValueMutation, isFormObject, isFormValue, removeIndex } from './reference-list-edits.ts';
import { schemaNodeAt, type SchemaNode } from './schema-sheet-layout.ts';

/** The item's materialized `system` source: what the form shows and what edits start from. */
function systemSource(sheet: BaseItemSheet): FormObject {
    const source = getMaterializedItemSource(sheet.item);
    if (!isFormValue(source) || !isFormObject(source)) throw new Error(`${sheet.item.uuid} has a non-JSON system source`);
    return source;
}

/**
 * Replace the value at the `system.`-prefixed `path` with `mutate(current)`,
 * writing the outermost containing array whole.
 */
export async function updateSystemPath(sheet: BaseItemSheet, path: string, mutate: FormValueMutation): Promise<void> {
    await sheet.item.update(buildArrayPathUpdate(systemSource(sheet), path, mutate));
}

/** Append one entry, at the element field's initial value, to the array the button's `data-path` names. */
export async function addEntryAction(this: BaseItemSheet, _event: Event, target: HTMLElement): Promise<void> {
    const { path } = target.dataset;
    if (path === undefined || !this.inEditMode) return;
    const schema: SchemaNode = this.item.system.schema;
    const element = schemaNodeAt(schema, path.replace(/^system\./, ''))?.element;
    if (element === undefined) return;
    const initial = element.getInitialValue?.({}) ?? '';
    await updateSystemPath(this, path, (current) => [...(Array.isArray(current) ? current : []), initial]);
}

/**
 * Turn the nullable group the button's `data-path` names on (every field at its
 * initial value) or off (null): a layout's `group?` switch.
 */
export async function toggleGroupAction(this: BaseItemSheet, _event: Event, target: HTMLElement): Promise<void> {
    const { path } = target.dataset;
    if (path === undefined || !this.inEditMode) return;
    const schema: SchemaNode = this.item.system.schema;
    const fields = schemaNodeAt(schema, path.replace(/^system\./, ''))?.fields;
    if (fields === undefined) return;
    const initial: FormObject = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.getInitialValue?.({})]));
    await updateSystemPath(this, path, (current) => (current == null ? initial : null));
}

/**
 * Remove a list element (`data-index` set) or clear a single reference (no
 * `data-index`) at `data-path`.
 */
export async function removeEntryAction(this: BaseItemSheet, _event: Event, target: HTMLElement): Promise<void> {
    const { path, index } = target.dataset;
    if (path === undefined || !this.inEditMode) return;
    await updateSystemPath(this, path, (current) => (index === undefined ? '' : removeIndex(current, Number(index))));
}
