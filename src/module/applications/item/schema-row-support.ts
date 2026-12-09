/**
 * @file What the shared schema rows need from the running system, for every item and actor sheet.
 *
 * - {@link schemaMapKeys} / {@link schemaMapLabel}: a map field that may hold any
 *   characteristic or skill (`modifiers.characteristics`, `modifiers.skills`) lists
 *   one input per key of that registry (`map{@characteristics}` in a layout).
 * - {@link dropDuplicateSchemaRows}: the shared sections (`ITEM_COMMON_LAYOUT`, an
 *   actor type's layout) list fields a type stores. Where a hand-built sheet already
 *   edits one in its own template, or an earlier shared section already lists it,
 *   the row would be a second control of the same name and the form would submit
 *   both; the sheet's own control (else the first row) wins and the repeat is dropped.
 */

import { WH40K } from '../../config.ts';
import { skillCatalogKeys, skillCatalogLabel } from '../../helpers/skill-classification.ts';
import { type FormObject, type FormValue, isFormObject, isFormValue } from './reference-list-edits.ts';

/** The keys of a registry a map row may hold. */
export function schemaMapKeys(listName: string): readonly string[] {
    if (listName === 'characteristics') return Object.keys(WH40K.characteristics);
    if (listName === 'skills') return skillCatalogKeys();
    return [];
}

/** A characteristic's or skill's own label for a map key; null for any other map. */
export function schemaMapLabel(mapPath: string, key: string): string | null {
    let label: string | undefined;
    if (mapPath.endsWith('characteristics')) label = Object.entries(WH40K.characteristics).find(([registryKey]) => registryKey === key)?.[1].label;
    else if (mapPath.endsWith('skills')) label = skillCatalogLabel(key);
    return label === undefined ? null : game.i18n.localize(label);
}

/**
 * Turn each JSON text area (`data-schema-json`) of the form back into the object it
 * edits, inside the expanded form data's `system`. Text that does not parse is
 * removed from the submit, so the stored value stays; its names are returned for
 * the sheet to report.
 */
export function applyJsonFields(system: FormObject, form: HTMLFormElement): string[] {
    const invalid: string[] = [];
    for (const area of form.querySelectorAll<HTMLTextAreaElement>('textarea[data-schema-json][name^="system."]')) {
        const segments = area.name.split('.').slice(1);
        const key = segments.pop();
        if (key === undefined) continue;
        let parent: FormValue = system;
        for (const segment of segments) parent = isFormObject(parent) ? parent[segment] : undefined;
        if (!isFormObject(parent)) continue;
        try {
            // eslint-disable-next-line no-restricted-syntax -- boundary: JSON.parse returns unknown; narrowed by isFormValue / isFormObject on the next line
            const parsed: unknown = JSON.parse(area.value === '' ? '{}' : area.value);
            if (isFormValue(parsed) && isFormObject(parsed)) parent[key] = parsed;
            else throw new Error('not an object');
        } catch {
            delete parent[key];
            invalid.push(area.name);
        }
    }
    return invalid;
}

/**
 * Write each checkbox group (`data-checkbox-group` inputs sharing one `system.` name)
 * back as the list of its checked values. Foundry's form data gives a value for each
 * checked box and null for each unchecked one, which a list of strings rejects; an
 * empty group writes an empty list.
 */
export function applyCheckboxGroups(system: FormObject, form: HTMLFormElement): void {
    const groups = new Map<string, string[]>();
    for (const box of form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-checkbox-group][name^="system."]')) {
        if (box.disabled) continue;
        const checked = groups.get(box.name) ?? [];
        if (box.checked) checked.push(box.value);
        groups.set(box.name, checked);
    }
    for (const [name, values] of groups) {
        const segments = name.split('.').slice(1);
        const key = segments.pop();
        if (key === undefined) continue;
        let parent: FormValue = system;
        for (const segment of segments) parent = isFormObject(parent) ? parent[segment] : undefined;
        if (isFormObject(parent)) parent[key] = values;
    }
}

/** Whether a shared row named `rowName` duplicates one of the sheet's own control names. */
export function duplicatesOwnControl(rowName: string, own: ReadonlySet<string>): boolean {
    if (own.has(rowName)) return true;
    const prefix = `${rowName}.`;
    for (const name of own) if (name.startsWith(prefix)) return true;
    return false;
}

/** Whether `rowName` is, contains or sits inside a field an earlier shared row already shows. */
function overlapsShownRow(rowName: string, shown: ReadonlySet<string>): boolean {
    if (duplicatesOwnControl(rowName, shown)) return true;
    for (const name of shown) if (rowName.startsWith(`${name}.`)) return true;
    return false;
}

/**
 * Remove each shared schema row whose field the sheet's own template already
 * edits, or that an earlier shared row already shows (a type's own layout and
 * the shared layout both listing a power's activation), then any shared section
 * left empty. Two controls of one name submit an array ("action,action"), the
 * update fails validation and the whole save is lost.
 */
export function dropDuplicateSchemaRows(root: HTMLElement): void {
    const own = new Set(
        Array.from(root.querySelectorAll<HTMLInputElement>('[name^="system."]'))
            .filter((control) => control.closest('[data-schema-row]') === null)
            .map((control) => control.name),
    );
    const shown = new Set<string>();
    const switches = new Set<string>();
    for (const row of root.querySelectorAll<HTMLElement>('[data-schema-row]')) {
        const name = row.dataset['schemaRow'] ?? '';
        if (!root.contains(row) || !name.startsWith('system.')) continue;
        // A nullable group's on/off switch edits none of the group's fields: they are rows
        // of their own after it, and stay. Only a second switch for the same group repeats it.
        if (row.dataset['schemaSwitch'] !== undefined) {
            if (switches.has(name)) row.remove();
            else switches.add(name);
            continue;
        }
        // A row inside a list entry goes with its list; only the outer rows can repeat each other.
        const parent = row.parentElement;
        const nested = parent !== null && parent.closest('[data-schema-row]') !== null;
        if (duplicatesOwnControl(name, own) || (!nested && overlapsShownRow(name, shown))) row.remove();
        else if (!nested) shown.add(name);
    }
    for (const section of root.querySelectorAll<HTMLElement>('[data-schema-section]')) {
        if (section.querySelector('[data-schema-row]') === null) section.remove();
    }
}
