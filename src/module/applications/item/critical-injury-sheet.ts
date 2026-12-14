/**
 * @file CriticalInjurySheet - ApplicationV2 sheet for critical injury items
 */

import type CriticalInjuryData from '../../data/item/critical-injury.ts';
import type BaseItemSheet from './base-item-sheet.ts';
import defineSimpleItemSheet from './define-simple-item-sheet.ts';
import { isFormValue } from './reference-list-edits.ts';
import { buildSchemaSections, type SchemaRow } from './schema-sheet-layout.ts';
import { criticalInjuryTestsLayout } from './schema-sheet-layouts.ts';

/**
 * Handle severity change - re-render to update displayed effect.
 */
async function changeSeverity(this: BaseItemSheet, _event: Event, target: HTMLElement): Promise<void> {
    const newSeverity = parseInt((target as HTMLInputElement).value, 10);
    const sys = this.item.system as { severity?: number };
    if (newSeverity !== sys.severity) {
        await this.item.update({ 'system.severity': newSeverity });
    }
}

/** Whether a sheet's item system is the critical-injury model (the sheet is registered only for that type). */
function isCriticalInjurySystem(system: object): system is CriticalInjuryData {
    return 'editableSeverities' in system;
}

/**
 * Sheet for critical injury items.
 * Displays injury details with severity slider and body location visual.
 */
const CriticalInjurySheet = defineSimpleItemSheet({
    className: 'CriticalInjurySheet',
    classes: ['wh40k-rpg', 'sheet', 'item', 'critical-injury'],
    template: 'systems/wh40k-rpg/templates/item/item-critical-injury-sheet.hbs',
    width: 560,
    height: 620,
    tabs: [
        { tab: 'details', group: 'primary', label: 'WH40K.Tabs.Details' },
        { tab: 'description', group: 'primary', label: 'WH40K.Tabs.Description' },
    ],
    defaultTab: 'details',
    actions: {
        changeSeverity,
    },
    // Each severity's tests (#769), as the shared list rows: one entry per test, with Add and remove.
    prepareContext: (sheet, context) => {
        const { system } = sheet.item;
        if (!isCriticalInjurySystem(system)) return;
        const rawSource = context['source'];
        const source = isFormValue(rawSource) ? rawSource : undefined;
        const rows: Record<number, readonly SchemaRow[]> = {};
        for (const severity of system.editableSeverities) {
            rows[severity] = buildSchemaSections(criticalInjuryTestsLayout(severity), system.schema, source).flatMap((section) => section.rows);
        }
        context['injuryTestRows'] = rows;
    },
    extraContext: {
        damageTypes: {
            impact: 'Impact',
            rending: 'Rending',
            explosive: 'Explosive',
            energy: 'Energy',
        },
        bodyParts: {
            head: 'Head',
            arm: 'Arm',
            body: 'Body',
            leg: 'Leg',
        },
    },
});

export default CriticalInjurySheet;
