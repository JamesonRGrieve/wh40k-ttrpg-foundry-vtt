/**
 * Shared actor-stat schema-field builders.
 *
 * `CreatureTemplate` (the PC / detailed-actor path, inherited by
 * `CharacterData`) and `NpcData` (which extends `ActorDataModel` directly,
 * not `CreatureTemplate`) previously hand-rolled near-identical characteristic
 * / wounds / size / initiative / movement SchemaFields that differed only in
 * default values and, for characteristics, whether the advancement triplet
 * (advance / cost / damage) is present. These builders centralise the field
 * construction so the two models stay structurally homologated; per-model
 * divergence is now explicit via options rather than copy-paste.
 *
 * Every option reproduces the exact field config the call sites used, so
 * adopting these builders is behaviour-preserving (no schema/migration change).
 */

const { BooleanField, NumberField, SchemaField, StringField } = foundry.data.fields;

type DataField = foundry.data.fields.DataField.Any;

export interface CharacteristicFieldOptions {
    /** Initial `base` value (0 for PCs/creatures, 30 for NPCs). */
    base: number;
    /** Initial derived `total`. */
    total: number;
    /** Initial derived `bonus`. */
    bonus: number;
    /**
     * Include the advancement triplet (`advance`, `cost`, `damage`). PCs /
     * creatures track XP advancement and recoverable characteristic damage;
     * NPCs use flat stat blocks and omit them.
     */
    advancement: boolean;
    /**
     * Include the vehicle-profile `source` marker (`fixed` / `pilot` / `na`).
     * Animate craft (Dreadnoughts, daemon-engines) have a mixed profile: some
     * characteristics are fixed by the chassis (Strength, Agility), some come
     * from the interred/crewing pilot (`pilot`, printed `*`), and some do not
     * apply to a vehicle at all (`na`, printed `—`, e.g. a Dreadnought's
     * Toughness). Without the marker a pilot/N-A characteristic is stored as `0`
     * and mis-renders as a real zero. Only the vehicle path sets this.
     */
    withSource?: boolean;
}

/** How a vehicle-profile characteristic is sourced (drives its display). */
export const CHARACTERISTIC_SOURCE_CHOICES = ['fixed', 'pilot', 'na'] as const;
export type CharacteristicSource = (typeof CHARACTERISTIC_SOURCE_CHOICES)[number];

/** A single characteristic (WS / BS / S / …) sub-schema. */
export function characteristicField(label: string, short: string, opts: CharacteristicFieldOptions): DataField {
    const schema: Record<string, DataField> = {
        label: new StringField({ required: true, initial: label }),
        short: new StringField({ required: true, initial: short }),
        base: new NumberField({ required: true, initial: opts.base, integer: true }),
    };

    if (opts.advancement) {
        schema['advance'] = new NumberField({ required: true, initial: 0, min: 0, integer: true });
    }

    schema['modifier'] = new NumberField({ required: true, initial: 0, integer: true });
    schema['unnatural'] = new NumberField({ required: true, initial: 0, min: 0, integer: true });

    if (opts.withSource === true) {
        // Vehicle profile only: `fixed` (chassis stat), `pilot` (uses the crewing
        // character's characteristic, printed `*`), or `na` (does not apply to a
        // vehicle, printed `—`). Defaults to `fixed` so an unmarked profile stat is
        // a plain number, matching the pre-marker behaviour.
        schema['source'] = new StringField({ required: false, initial: 'fixed', blank: false, choices: [...CHARACTERISTIC_SOURCE_CHOICES] });
    }

    if (opts.advancement) {
        schema['cost'] = new NumberField({ required: true, initial: 0, min: 0, integer: true });
        /**
         * Recoverable characteristic damage (the "Characteristic Damage" rules).
         * Subtracted from the effective value and bonus during data prep so a
         * 30-WS character with `damage: 10` rolls against 20-WS. Restored by
         * rest and certain Medicae actions. Always ≥ 0.
         */
        schema['damage'] = new NumberField({ required: true, initial: 0, min: 0, integer: true });
    }

    // Derived values. `total`/`bonus` are the effective value and base bonus;
    // the effective* fields name the base-vs-effective split explicitly (#415)
    // and carry the bonus-only modifier channel. All are recomputed each prepare.
    schema['total'] = new NumberField({ required: true, initial: opts.total, integer: true });
    schema['bonus'] = new NumberField({ required: true, initial: opts.bonus, integer: true });
    // Post-modifier characteristic value (alias of `total`), read by outcome math.
    schema['effectiveValue'] = new NumberField({ required: true, initial: opts.total, integer: true });
    // Sum of bonus-only modifiers ("+X Bonus" effects); 0 unless an item adds one.
    schema['bonusModifier'] = new NumberField({ required: true, initial: 0, integer: true });
    // base bonus + bonusModifier — the bonus damage / carry / movement consume.
    schema['effectiveBonus'] = new NumberField({ required: true, initial: opts.bonus, integer: true });

    return new SchemaField(schema);
}

/** `wounds` sub-schema. `nullable: false` for the strict creature path. */
export function woundsField(opts: { max: number; value: number; critical?: number; nullable: boolean }): DataField {
    const n = (initial: number): DataField => new NumberField({ required: true, initial, min: 0, integer: true, nullable: opts.nullable });
    return new SchemaField({
        max: n(opts.max),
        value: n(opts.value),
        critical: n(opts.critical ?? 0),
    });
}

/**
 * `fatigue` sub-schema (#114, #420): the level, its threshold (0 = derive it from
 * the line's model each prep) and the derived test modifier. PCs and NPCs both
 * carry it — every line's Fatigue sources (unarmed hits, Critical Effects, Shocking,
 * grapples) strike any target.
 */
export function fatigueField(): DataField {
    return new SchemaField({
        max: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
        value: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
        // Derived each prep (#114); non-negative min omitted as it is a penalty.
        testModifier: new NumberField({ required: true, initial: 0, integer: true }),
    });
}

/** The psyker state every actor with a stat block stores, as declared on its model. */
export interface PsyData {
    rating: number;
    sustained: number;
    class: 'unbound' | 'bound' | 'ascended';
    hasFocus: boolean;
    /** Derived: the rating less the powers being sustained. */
    currentRating: number;
}

/**
 * The `psy` fields the Combat tab's psyker controls edit. PCs and NPCs share that panel
 * and the psychic roll, so both store every field it offers.
 */
export function psyFields(): Record<keyof PsyData, DataField> {
    return {
        rating: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
        sustained: new NumberField({ required: true, initial: 0, min: 0, integer: true }),
        class: new StringField({ required: true, initial: 'bound', choices: ['unbound', 'bound', 'ascended'] }),
        hasFocus: new BooleanField({ required: true, initial: false }),
        currentRating: new NumberField({ required: true, initial: 0, integer: true }),
    };
}

/** `size` field (1–10, default 4). */
export function sizeField(opts: { nullable: boolean }): DataField {
    return new NumberField({ required: true, initial: 4, min: 1, max: 10, integer: true, nullable: opts.nullable });
}

/** `initiative` sub-schema. */
export function initiativeField(opts: { nullable: boolean }): DataField {
    return new SchemaField({
        characteristic: new StringField({ required: true, initial: 'agility' }),
        base: new StringField({ required: true, initial: '1d10' }),
        bonus: new NumberField({ required: true, initial: 0, integer: true, nullable: opts.nullable }),
    });
}

export interface MovementFieldOptions {
    half: number;
    full: number;
    charge: number;
    run: number;
    /** Include Strength-Bonus-derived leap/jump fields (creature path only). */
    withLeap: boolean;
}

/** `movement` sub-schema. */
export function movementField(opts: MovementFieldOptions): DataField {
    const n = (initial: number): DataField => new NumberField({ required: true, initial, min: 0 });
    const schema: Record<string, DataField> = {
        half: n(opts.half),
        full: n(opts.full),
        charge: n(opts.charge),
        run: n(opts.run),
    };
    if (opts.withLeap) {
        // Leap/Jump based on Strength Bonus
        schema['leapVertical'] = n(0);
        schema['leapHorizontal'] = n(0);
        schema['jump'] = n(0);
    }
    return new SchemaField(schema);
}
