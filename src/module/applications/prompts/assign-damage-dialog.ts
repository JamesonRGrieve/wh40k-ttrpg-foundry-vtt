/**
 * @file AssignDamageDialog - V2 dialog for damage assignment
 */

import { readVehicleDurability } from '../../rolls/vehicle-strike.ts';
import { selectedDamageTypeKey } from '../../rules/damage-type.ts';
import { hitDropdown, vehicleHitDropdown } from '../../rules/hit-locations.ts';
import BaseRollDialog, { type RollDialogFooterSubmit } from './base-roll-dialog.ts';

/**
 * Dialog for assigning damage to a target.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: BaseRollDialog options are passed through to ApplicationV2 super; no narrower type available
type AssignDamageDialogOptions = Record<string, unknown>;

export default class AssignDamageDialog extends BaseRollDialog {
    /**
     * @param {object} assignDamageData  The damage assignment data.
     * @param {AssignDamageDialogOptions} [options={}]      Dialog options.
     */
    constructor(assignDamageData = {}, options: AssignDamageDialogOptions = {}) {
        super(assignDamageData, options);
    }

    /* -------------------------------------------- */

    /** @override */
    static override DEFAULT_OPTIONS = {
        classes: ['assign-damage'],
        window: {
            title: 'WH40K.Dialog.AssignDamageTitle',
        },
    };

    /* -------------------------------------------- */

    /** The assignment form, with the base dialog's footer: Apply / Cancel (#698). */
    static override PARTS = {
        ...BaseRollDialog.PARTS,
        form: {
            template: 'systems/wh40k-rpg/templates/prompt/assign-damage-prompt.hbs',
            scrollable: [''],
        },
    };

    /* -------------------------------------------- */

    /** @inheritDoc */
    override async _prepareContext(options: ApplicationV2Config.RenderOptions): Promise<HandlebarsContext> {
        // The location dropdown labels are localized at render time, not baked into the damage data.
        // A vehicle (content#28) takes its own locations, and shows Structural Integrity in place of wounds.
        const context = await super._prepareContext(options);
        const actor = this.rollData['actor'];
        const vehicle = typeof actor === 'object' && actor !== null && 'system' in actor ? readVehicleDurability(actor.system) : null;
        // Preselect the hit's own damage type (#810).
        const hit = this.rollData['hit'];
        const hitType = typeof hit === 'object' && hit !== null && 'damageType' in hit && typeof hit.damageType === 'string' ? hit.damageType : null;
        const selectedDamageType = selectedDamageTypeKey(hitType);
        return { ...context, locations: vehicle === null ? hitDropdown() : vehicleHitDropdown(), vehicle, selectedDamageType };
    }

    /* -------------------------------------------- */

    /** The footer applies the damage rather than rolling it (#698). */
    override _footerSubmit(): RollDialogFooterSubmit {
        return { labelKey: 'WH40K.Common.Apply', icon: 'fa-check' };
    }
}

/* -------------------------------------------- */
/*  Helper Function                             */
/* -------------------------------------------- */

/** The Assign Damage dialogs open for a card's hit, by hit key (#789). */
const OPEN_FOR_HIT = new Map<string, AssignDamageDialog>();

/**
 * Open an assign damage dialog. With a `hitKey` (a card's hit), a hit already being assigned
 * brings its open dialog forward instead of opening a second one, so a double click can't
 * apply the same hit twice (#789).
 * @param assignDamageData  The damage assignment data.
 * @param hitKey            The card hit the dialog assigns, when it comes from a card.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: assignDamageData is a plain legacy object passed from call sites; no narrower type available
export function prepareAssignDamageRoll(assignDamageData: Record<string, unknown>, hitKey?: string): void {
    if (hitKey !== undefined) {
        const open = OPEN_FOR_HIT.get(hitKey);
        if (open !== undefined) {
            open.bringToFront();
            return;
        }
    }
    const prompt = new AssignDamageDialog(assignDamageData);
    if (hitKey !== undefined) {
        OPEN_FOR_HIT.set(hitKey, prompt);
        prompt.addEventListener('close', () => {
            if (OPEN_FOR_HIT.get(hitKey) === prompt) OPEN_FOR_HIT.delete(hitKey);
        });
    }
    void prompt.render({ force: true });
}
