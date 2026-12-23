import SystemDataModel from '../abstract/system-data-model.ts';

/** Shared transient runtime state shape for equippable items (system.state). */
export interface EquippableState {
    equipped: boolean;
    inBackpack: boolean;
    inShipStorage: boolean;
    container: string;
    activated: boolean;
    overloaded: boolean;
    /** Which of the item's light profiles is chosen (#784); 0 = the first. Read only while `activated`. */
    lightProfile: number;
    /**
     * Whether the item's mechanical stats are known to players (#262). Defaults
     * to `true`; a GM can mark a weapon unidentified so players cannot see its
     * damage / penetration / range until it is identified. Runtime per-instance
     * state, so it is preserved across the compendium→world resync.
     */
    identified: boolean;
    /**
     * Chem coating applied to this weapon (#441) — RAW Chem-Use can "apply it to a
     * weapon" (DH2). `name` is the substance, `charges` how many hits still
     * carry it (0 = uncoated). Transient per-instance state, like the rest of
     * `system.state`.
     */
    coating: { name: string; charges: number };
    /**
     * Whether this device is broken/inoperable (#444) — a Tech-Use Repair clears it.
     * Weapons track their own `jammed` state; this covers other equipment (a broken
     * auspex, a smashed lock mechanism). Transient per-instance state.
     */
    broken: boolean;
    /** Whether a failed repair destroyed the item (#444, DH2); it can no longer be repaired. */
    destroyed: boolean;
    /**
     * Whether this item's lock is engaged (#443) — a Security/Lock-picking bypass
     * clears it. For lockable containers / strongboxes / door-items. Transient state.
     */
    locked: boolean;
    /**
     * Demolition arming state (#445) — an explosive charge that has been placed.
     * `active` while armed, `trigger` is the chosen trigger prose, and `setterDegrees`
     * records the placer's degrees of success so a later Defuse is opposed against it
     * (RAW: defuse vs the setter's Demolition result). Transient per-instance state.
     */
    armed: { active: boolean; trigger: string; setterDegrees: number };
}

interface UpdatableActor {
    updateEmbeddedDocuments?: (type: string, updates: object[], options: object) => Promise<object>;
}

interface UpdatableItem {
    id: string;
    parent: UpdatableActor | null;
    update: (data: object) => Promise<object>;
}

/**
 * Template for items that can be equipped.
 * @mixin
 */
export default class EquippableTemplate extends SystemDataModel {
    // Transient runtime state — shared (never variantized), namespaced
    // under system.state (see docs/pack-authoring.md "Stateful Fields Live
    // Under system.state"). activated/overloaded live here too so the one
    // state container covers force-field runtime state without fragile
    // per-mixin SchemaField merging.
    declare state: EquippableState;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            state: new fields.SchemaField({
                equipped: new fields.BooleanField({ required: true, initial: false }),
                inBackpack: new fields.BooleanField({ required: true, initial: false }),
                inShipStorage: new fields.BooleanField({ required: true, initial: false }),
                container: new fields.StringField({ required: false, blank: true, initial: '' }),
                activated: new fields.BooleanField({ required: true, initial: false }),
                overloaded: new fields.BooleanField({ required: true, initial: false }),
                // #784 — the chosen light profile of an item that authors modifiers.light.
                lightProfile: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                // #262 — players cannot see an unidentified weapon's stats. Defaults
                // to identified so existing/RAW gear is visible; GM toggles per item.
                identified: new fields.BooleanField({ required: true, initial: true }),
                // #441 — Chem-Use coating: the substance smeared on the blade/rounds
                // and how many hits still carry it. charges 0 = uncoated.
                coating: new fields.SchemaField({
                    name: new fields.StringField({ required: true, blank: true, initial: '' }),
                    charges: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                }),
                // #444 — device broken/inoperable until a Tech-Use Repair clears it.
                broken: new fields.BooleanField({ required: true, initial: false }),
                // DH2 — a repair failed by 4+ degrees destroys the item;
                // no further repair attempts are possible (#444).
                destroyed: new fields.BooleanField({ required: true, initial: false }),
                // #443 — lock engaged until a Security/Lock-picking bypass clears it.
                locked: new fields.BooleanField({ required: true, initial: false }),
                // #445 — Demolition arming: active + trigger + the setter's degrees
                // (the value a later Defuse is opposed against).
                armed: new fields.SchemaField({
                    active: new fields.BooleanField({ required: true, initial: false }),
                    trigger: new fields.StringField({ required: true, blank: true, initial: '' }),
                    setterDegrees: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                }),
            }),
        };
    }

    /* -------------------------------------------- */
    /*  Data Migration                              */
    /* -------------------------------------------- */

    /**
     * Migrate equippable item data.
     * @param {object} source  The source data
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry migration source data
    static override _migrateData(source: Record<string, unknown>): void {
        super._migrateData(source);
        // Relocate legacy flat state fields into system.state, then coerce
        // booleans. Idempotent: already-nested data passes through.
        const stateKeys = ['equipped', 'inBackpack', 'inShipStorage', 'container', 'activated', 'overloaded'] as const;
        const hadState = source['state'] !== null && typeof source['state'] === 'object';
        // eslint-disable-next-line no-restricted-syntax -- boundary: state holds raw relocated values before schema validation
        const state = (hadState ? source['state'] : {}) as Record<string, unknown>;
        for (const key of stateKeys) {
            if (source[key] !== undefined && state[key] === undefined) state[key] = source[key];
            delete source[key];
        }
        for (const key of ['equipped', 'inBackpack', 'inShipStorage', 'activated', 'overloaded'] as const) {
            if (state[key] !== undefined && typeof state[key] !== 'boolean') state[key] = Boolean(state[key]);
        }
        if (hadState || Object.keys(state).length > 0) source['state'] = state;
    }

    /* -------------------------------------------- */
    /*  Data Cleaning                               */
    /* -------------------------------------------- */

    /**
     * Clean equippable template data.
     * @param {object} source     The source data
     * @param {object} options    Additional options
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry _cleanData source data
    static override _cleanData(source: Record<string, unknown> | undefined, options: Record<string, unknown>): void {
        super._cleanData(source, options);
    }

    /* -------------------------------------------- */

    /**
     * Is this item currently carried (not in storage)?
     * @type {boolean}
     */
    get isCarried(): boolean {
        return !this.state.container && !this.state.inBackpack && !this.state.inShipStorage;
    }

    /* -------------------------------------------- */

    /**
     * Is this item in ship storage?
     * @type {boolean}
     */
    get isInShipStorage(): boolean {
        return this.state.inShipStorage;
    }

    /* -------------------------------------------- */

    /**
     * Apply a partial system update via ForcedReplacement.
     * Foundry V14 requires system updates to go through ForcedReplacement when
     * the document type could be reinterpreted; partial dotted updates throw
     * "The type of a Document may only be changed if the system field is also
     * updated with a ForcedReplacement operator." Routed through the parent
     * Actor's updateEmbeddedDocuments with diff:false so name/type stay intact.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry document.update payload
    private _applyForcedSystemUpdate(patch: Record<string, unknown>): Promise<object> | undefined {
        const item = this.parent as UpdatableItem | null;
        if (item === null) return undefined;

        // Different approach: mutate the item's source data directly, then
        // persist via a minimal dotted-path update that doesn't round-trip
        // through schema diff/validation on the whole system object.
        // This sidesteps the V14 "type may only be changed" guard AND the
        // "name: may not be undefined" post-validation failure that fires
        // when Foundry re-validates the full system source during dryRun.
        const actor = item.parent;
        const patchEntries = Object.entries(patch);
        if (patchEntries.length === 0) return undefined;

        // Build a flat dotted-path update for only the fields we care about.
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry document.update payload
        const dottedUpdate: Record<string, unknown> = {};
        for (const [k, v] of patchEntries) {
            dottedUpdate[`system.${k}`] = v;
        }

        // Route via the Actor's DatabaseBackend directly, bypassing the
        // TypeDataField type-change guard. We use updateEmbeddedDocuments
        // with noHook and validate flags disabled.
        if (actor && typeof actor.updateEmbeddedDocuments === 'function') {
            return actor.updateEmbeddedDocuments('Item', [{ _id: item.id, ...dottedUpdate }], { diff: true, recursive: true, render: true });
        }

        return item.update(dottedUpdate);
    }

    /**
     * Toggle the equipped state.
     * @returns {Promise<Item>}
     */
    toggleEquipped(): Promise<object> | undefined {
        return this._applyForcedSystemUpdate({ 'state.equipped': !this.state.equipped });
    }

    /* -------------------------------------------- */

    /**
     * Move to backpack.
     * @returns {Promise<Item>}
     */
    stowInBackpack(): Promise<object> | undefined {
        return this._applyForcedSystemUpdate({
            'state.equipped': false,
            'state.inBackpack': true,
        });
    }

    /* -------------------------------------------- */

    /**
     * Remove from backpack.
     * @returns {Promise<Item>}
     */
    removeFromBackpack(): Promise<object> | undefined {
        return this._applyForcedSystemUpdate({ 'state.inBackpack': false });
    }

    /* -------------------------------------------- */

    /**
     * Move to ship storage.
     * @returns {Promise<Item>}
     */
    stowInShipStorage(): Promise<object> | undefined {
        return this._applyForcedSystemUpdate({
            'state.equipped': false,
            'state.inBackpack': false,
            'state.inShipStorage': true,
        });
    }

    /* -------------------------------------------- */

    /**
     * Remove from ship storage.
     * @returns {Promise<Item>}
     */
    removeFromShipStorage(): Promise<object> | undefined {
        return this._applyForcedSystemUpdate({ 'state.inShipStorage': false });
    }
}
