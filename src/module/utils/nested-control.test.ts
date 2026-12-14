import { describe, expect, it } from 'vitest';
import { isNestedControlClick } from './nested-control.ts';

/** A weapon row as the arsenal renders it: the row opens the item, its buttons act on their own (#778). */
function weaponRow(): { row: HTMLElement; name: HTMLElement; icon: HTMLElement; drop: HTMLElement; field: HTMLElement } {
    const row = document.createElement('div');
    row.className = 'item-edit';
    row.dataset['itemId'] = 'gun0000000000001';
    row.innerHTML = `
        <span data-part="name">Autogun</span>
        <button type="button" data-action="toggleEquip"><i data-part="icon"></i></button>
        <button type="button" data-action="dropHeld" data-part="drop"></button>
        <input type="number" data-part="field" />`;
    const part = (name: string): HTMLElement => {
        const el = row.querySelector<HTMLElement>(`[data-part="${name}"]`);
        if (el === null) throw new Error(`no ${name}`);
        return el;
    };
    return { row, name: part('name'), icon: part('icon'), drop: part('drop'), field: part('field') };
}

describe('isNestedControlClick (#778)', () => {
    it('is false for a click on the row itself or its plain text, which opens the item', () => {
        const { row, name } = weaponRow();
        expect(isNestedControlClick(row, row)).toBe(false);
        expect(isNestedControlClick(name, row)).toBe(false);
    });

    it('is true for a click on a button inside the row, or on the icon inside that button', () => {
        const { row, icon, drop } = weaponRow();
        expect(isNestedControlClick(icon, row)).toBe(true);
        expect(isNestedControlClick(drop, row)).toBe(true);
    });

    it('is true for a form field inside the row', () => {
        const { row, field } = weaponRow();
        expect(isNestedControlClick(field, row)).toBe(true);
    });

    it('does not count the container as its own control, even when it carries a data-action', () => {
        const label = document.createElement('label');
        label.dataset['action'] = 'itemEdit';
        label.innerHTML = '<span>Laspistol</span>';
        const text = label.querySelector('span');
        expect(isNestedControlClick(text, label)).toBe(false);
        expect(isNestedControlClick(label, label)).toBe(false);
    });

    it('ignores a control outside the container, and a target that is not an element', () => {
        const outer = document.createElement('div');
        outer.dataset['action'] = 'somethingElse';
        const { row, name } = weaponRow();
        outer.append(row);
        expect(isNestedControlClick(name, row)).toBe(false);
        expect(isNestedControlClick(null, row)).toBe(false);
        expect(isNestedControlClick(document.createTextNode('x'), row)).toBe(false);
    });
});
