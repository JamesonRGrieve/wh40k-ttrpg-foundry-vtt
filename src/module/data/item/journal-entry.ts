import { LEAD_STATUS_CHOICES, type LeadStatus } from '../../config/lead-status.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import DescriptionTemplate from '../shared/description-template.ts';

// Re-export so existing `LeadStatus` importers keep resolving after the
// canonical type moved to the shared lead-status vocabulary module.
export type { LeadStatus };

/**
 * Data model for Journal Entry items.
 *
 * Doubles as the Investigation Lead container per the core "Leads"
 * rules — when `isLead === true`, the additional lead-specific
 * fields (status, source, owner) are populated and the sheet renders
 * the lead view. Otherwise the entry is a plain in-character note. The
 * lead-status vocabulary is shared with {@link ../item/lead.ts LeadData}
 * via {@link ../../config/lead-status.ts}.
 */
export default class JournalEntryItemData extends ItemDataModel.mixin(DescriptionTemplate) {
    // Typed property declarations matching defineSchema()
    declare time: string;
    declare place: string;
    declare isLead: boolean;
    declare leadStatus: LeadStatus;
    /** The clue / source that produced this lead. */
    declare leadSource: string;
    /** GM-only flag — true if the lead is a deliberate dead-end (red herring). */
    declare leadGmRedHerring: boolean;

    /** @override */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),
            time: new fields.StringField({ initial: '' }),
            place: new fields.StringField({ initial: '' }),
            isLead: new fields.BooleanField({ required: true, initial: false }),
            leadStatus: new fields.StringField({
                required: true,
                initial: 'active',
                choices: [...LEAD_STATUS_CHOICES],
            }),
            leadSource: new fields.StringField({ required: false, initial: '', blank: true }),
            leadGmRedHerring: new fields.BooleanField({ required: true, initial: false }),
        };
    }
}
