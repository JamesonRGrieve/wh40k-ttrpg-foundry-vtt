/**
 * @file defineSchemaItemSheet — an item sheet rendered from a schema layout (#731).
 *
 * The details tab lists the layout's sections; each field renders through
 * Foundry's `{{formInput}}` from the item's own schema field, so the input
 * matches the stored type (text, number, checkbox, select from `choices`, rich
 * text). Arrays render one row per entry with add / remove controls. The
 * description and Active Effects tabs are the shared panels every item sheet uses.
 */
import type { OwnedEditGate } from '../../wh40k-rpg-settings.ts';
import type BaseItemSheet from './base-item-sheet.ts';
import defineSimpleItemSheet from './define-simple-item-sheet.ts';
import type { SchemaSheetLayout } from './schema-sheet-layout.ts';

/** The template every schema sheet renders. */
const SCHEMA_SHEET_TEMPLATE = 'systems/wh40k-rpg/templates/item/item-schema-sheet.hbs';

/** Build the registered sheet class for one item type's layout. */
export default function defineSchemaItemSheet(layout: SchemaSheetLayout, className: string, ownedEditGate: OwnedEditGate = 'none'): typeof BaseItemSheet {
    return defineSimpleItemSheet({
        className,
        classes: ['wh40k-rpg', 'sheet', 'item', 'wh40k-schema-sheet'],
        template: SCHEMA_SHEET_TEMPLATE,
        width: 620,
        height: 720,
        tabs: [
            { tab: 'details', group: 'primary', label: 'WH40K.Tabs.Details' },
            { tab: 'description', group: 'primary', label: 'WH40K.Tabs.Description' },
            { tab: 'effects', group: 'primary', label: 'WH40K.Tabs.Effects' },
        ],
        defaultTab: 'details',
        // Add / remove entry come from BaseItemSheet, which every item sheet extends.
        schemaLayout: layout,
        ownedEditGate,
    });
}
