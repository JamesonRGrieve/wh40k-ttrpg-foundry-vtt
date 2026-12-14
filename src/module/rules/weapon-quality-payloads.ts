/**
 * @file Weapon-quality mechanical payload index (#303).
 *
 * Replaces the hardcoded `WEAPON_QUALITY_EFFECTS` registry: the structured
 * payloads now live on the weaponQuality compendium documents (`system.mechanics`,
 * see `data/item/weapon-quality.ts`), and this module builds a by-identifier index
 * from that pack at `ready` so the resolvers in `weapon-quality-effects.ts` can read
 * a quality's mechanics without an in-`src/` content table (Direction #7).
 *
 * Docs store only the keys a quality sets; `weaponQualityMechanicsFromRaw` merges
 * each over the all-absent default so consumers always get a fully-shaped payload.
 */

import type { WeaponQualityDieOp, WeaponQualityMechanics, WeaponQualityTemplate } from '../data/item/weapon-quality-mechanics.ts';
import { loadLinePackIndex } from '../utils/line-pack-docs.ts';
import type { IndexablePack } from '../utils/pack-index.ts';
import { buildQualityLabel, parseQualityLevel } from '../utils/quality-id.ts';
import { type HitTestData, hitTestFromRaw } from './hit-test.ts';

/** All-absent payload: scalars `null`, flags `false`, strings `''`. */
function defaultWeaponQualityMechanics(): WeaponQualityMechanics {
    return {
        type: '',
        selectable: false,
        noAttackRoll: false,
        chosenRangeBonus: null,
        chosenAmmoMultiplier: null,
        chosenBlastBonus: null,
        chosenAddedQualities: [],
        aimBonus: null,
        parryBonus: null,
        enemyParryPenalty: null,
        parryPenalty: null,
        attackBonus: null,
        rfThreshold: null,
        razorSharpDoubleOnDoS: null,
        haywireRadiusPerLevel: null,
        maximalPenetrationBonus: null,
        cannotParry: false,
        cannotBeParried: false,
        requiresPsyker: false,
        requiresEldar: false,
        bonusVsDaemons: false,
        ignoresNonWardedArmor: false,
        cancelsAim: false,
        bonusHitOnTwoDoS: false,
        doublesAdditionalHits: false,
        reliable: false,
        unreliable: false,
        destroyOnCriticalFail: false,
        ignoresDaemonResistance: false,
        powerFieldDestroysOnParry: false,
        overheats: false,
        recharge: false,
        triggersRecharge: false,
        cripplingPenaltyPerActionVariable: false,
        gravitonAddsArmourAsDamage: false,
        allowsIndirectFire: false,
        indirectPenaltyVariable: false,
        corrosiveArmourDice: '',
        maximalDamageDice: '',
        sprayAvoidanceCharacteristic: '',
        hitTests: [],
        template: {
            shape: '',
            angle: null,
            distanceSource: '',
            anchor: '',
            resolution: '',
            avoidModifier: null,
            avoidUntrainedBonus: null,
            avoidUnbracedHeavyBonus: null,
            hitLocation: '',
            blocksSight: false,
            sizeFormula: '',
            measure: '',
            duration: '',
        },
        rangeBands: { pointBlank: null, shortRange: null, standardRange: null, longRange: null, extremeRange: null },
        dieOps: [],
    };
}

/** All-absent die operation: the shape a partial `dieOps` entry is merged over. */
function defaultWeaponQualityDieOp(): WeaponQualityDieOp {
    return { op: 'keepHighest', phase: 'postEvaluate', extraDice: null, threshold: null, usesLevel: false, modifierKey: '' };
}

/**
 * Merge a (possibly partial) raw `dieOps` array over the per-entry default. Tolerates
 * a missing / non-array value (returns an empty list) and skips non-object entries.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the untyped `system.mechanics.dieOps` payload off a pack document, validated and merged over the default here
function weaponQualityDieOpsFromRaw(raw: unknown): WeaponQualityDieOp[] {
    if (!Array.isArray(raw)) return [];
    const ops: WeaponQualityDieOp[] = [];
    for (const entry of raw) {
        if (entry === null || typeof entry !== 'object') continue;
        ops.push({ ...defaultWeaponQualityDieOp(), ...(entry as Partial<WeaponQualityDieOp>) });
    }
    return ops;
}

/** A quality doc's own `system.hitTests` (#769), each merged over the absent test; [] for anything else. */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the untyped stored `system.hitTests` off a pack document
export function weaponQualityHitTestsFromRaw(raw: unknown): HitTestData[] {
    return Array.isArray(raw) ? raw.map(hitTestFromRaw) : [];
}

/**
 * Merge a (possibly partial) raw `system.mechanics` payload over the all-absent
 * default, deep-merging the three nested sub-objects. Tolerates `null`/non-object
 * input (returns the default).
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw is the untyped `system.mechanics` payload off a pack document, validated and merged over the default here
export function weaponQualityMechanicsFromRaw(raw: unknown): WeaponQualityMechanics {
    const base = defaultWeaponQualityMechanics();
    if (raw === null || typeof raw !== 'object') return base;
    const r = raw as Partial<WeaponQualityMechanics>;
    // Spreading a possibly-undefined/null nested object is a no-op, so the
    // deep-merge tolerates partial or absent sub-objects without a guard.
    return {
        ...base,
        ...r,
        // A line's tests are its own doc's `system.hitTests`, joined by the index (#769).
        hitTests: [],
        template: { ...base.template, ...r.template },
        rangeBands: { ...base.rangeBands, ...r.rangeBands },
        dieOps: weaponQualityDieOpsFromRaw(r.dieOps),
        chosenAddedQualities: [...(r.chosenAddedQualities ?? [])],
    };
}

/* -------------------------------------------- */
/*  Index                                        */
/* -------------------------------------------- */

/**
 * The index row of a weapon quality this module reads. A canonical doc carries its own
 * `mechanics` and a blank (or null) `mechanicsRef`; a per-system stub leaves `mechanics`
 * unset and points `mechanicsRef` at the canonical doc's UUID.
 */
interface WeaponQualityPackDoc {
    uuid?: string;
    // An index row is the stored source (#706): `mechanics` is null on a stub that borrows them.
    // `hitTests` is the line's own (#769), never borrowed through the ref.
    // eslint-disable-next-line no-restricted-syntax -- boundary: hitTests is the untyped stored array off the pack index row, merged per entry by hitTestFromRaw
    system?: { identifier?: string | null; mechanics?: WeaponQualityMechanics | null; mechanicsRef?: string | null; hitTests?: unknown };
}
interface PackGameLike {
    packs?: Iterable<IndexablePack<WeaponQualityPackDoc>>;
}

/** Per-system map (systemId → identifier → mechanics) plus a cross-system flat fallback. */
let payloadBySystem: Map<string, Map<string, WeaponQualityMechanics>> | null = null;
let payloadFlat: Map<string, WeaponQualityMechanics> | null = null;
/** Parallel per-system / flat maps of the definition's `hasLevel` flag (content off the pack doc). */
let hasLevelBySystem: Map<string, Map<string, boolean>> | null = null;
let hasLevelFlat: Map<string, boolean> | null = null;

/**
 * Build the per-system payload index from every line's weapon-qualities
 * compendiums. Call once on `ready`; idempotent (rebuilds the cache).
 *
 * Two passes: canonical docs (blank `mechanicsRef`) seed a `uuid → mechanics` table
 * and their own per-system entries; stub docs (`mechanicsRef` set) resolve their
 * mechanics by following the ref into that table, so the shared FFG RAW values stay
 * authored once on the Rogue Trader docs.
 */
export async function buildWeaponQualityPayloadIndex(): Promise<void> {
    const bySystem = new Map<string, Map<string, WeaponQualityMechanics>>();
    const flat = new Map<string, WeaponQualityMechanics>();
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry `game` is a runtime global with no shipped type at this seam
    const packGame = (globalThis as unknown as { game?: PackGameLike }).game;
    // Read every pack concurrently, then gather all docs up front so refs resolve
    // regardless of pack order.
    const perPack = await loadLinePackIndex(packGame?.packs ?? [], 'weapon-qualities');

    const docs: Array<{ systemId: string; doc: WeaponQualityPackDoc }> = [];
    const canonicalByUuid = new Map<string, WeaponQualityMechanics>();
    for (const { line: systemId, entries: packDocs } of perPack) {
        for (const doc of packDocs) {
            docs.push({ systemId, doc });
            const ref = doc.system?.mechanicsRef;
            if ((ref == null || ref === '') && doc.uuid !== undefined) {
                canonicalByUuid.set(doc.uuid, weaponQualityMechanicsFromRaw(doc.system?.mechanics));
            }
        }
    }

    for (const { systemId, doc } of docs) {
        const identifier = doc.system?.identifier;
        if (typeof identifier !== 'string' || identifier === '') continue;
        const ref = doc.system?.mechanicsRef;
        const shared =
            ref != null && ref !== '' ? canonicalByUuid.get(ref) ?? defaultWeaponQualityMechanics() : weaponQualityMechanicsFromRaw(doc.system?.mechanics);
        const mechanics = { ...shared, hitTests: weaponQualityHitTestsFromRaw(doc.system?.hitTests) };
        const key = identifier.toLowerCase();
        let systemMap = bySystem.get(systemId);
        if (systemMap === undefined) {
            systemMap = new Map<string, WeaponQualityMechanics>();
            bySystem.set(systemId, systemMap);
        }
        systemMap.set(key, mechanics);
        if (!flat.has(key)) flat.set(key, mechanics);
    }

    // hasLevel is modelled in the packs as a sibling `<id>-x` doc (blast + blast-x,
    // proven + proven-x, …), not the per-doc `hasLevel` flag (uniformly false); derive it.
    const levelBySystem = new Map<string, Map<string, boolean>>();
    for (const [systemId, systemMap] of bySystem) {
        const levels = new Map<string, boolean>();
        for (const key of systemMap.keys()) levels.set(key, systemMap.has(`${key}-x`));
        levelBySystem.set(systemId, levels);
    }
    const levelFlat = new Map<string, boolean>();
    for (const key of flat.keys()) levelFlat.set(key, flat.has(`${key}-x`));

    payloadBySystem = bySystem;
    payloadFlat = flat;
    hasLevelBySystem = levelBySystem;
    hasLevelFlat = levelFlat;
}

/**
 * Look up a quality's mechanics by identifier (case-insensitive), optionally scoped
 * to a game system. Falls back to the cross-system value when no system is given or
 * the system carries no entry (the FFG family's values are identical today). `null`
 * until the index is built.
 */
export function getWeaponQualityMechanics(identifier: string, systemId?: string): WeaponQualityMechanics | null {
    const key = identifier.toLowerCase();
    if (systemId !== undefined) {
        const scoped = payloadBySystem?.get(systemId)?.get(key);
        if (scoped !== undefined) return scoped;
    }
    return payloadFlat?.get(key) ?? null;
}

/**
 * Look up the mechanics for a quality as a weapon carries it — a bare id
 * (`tearing`), a rated one (`proven-3`, `blast-10+1d10`) or a `(X)` id
 * (`primitive-x`). The rating is stripped, and a levelled quality authored only
 * as its sibling `<id>-x` doc resolves through that doc.
 */
export function getWeaponQualityMechanicsForId(qualityId: string, systemId?: string): WeaponQualityMechanics | null {
    const { baseId } = parseQualityLevel(qualityId);
    return getWeaponQualityMechanics(baseId, systemId) ?? getWeaponQualityMechanics(`${baseId}-x`, systemId);
}

/** The combined while-chosen effects of an attack's chosen (selectable) qualities. */
export interface ChosenQualityEffects {
    /** Metres added to the weapon's range. */
    rangeBonus: number;
    /** Factor on rounds spent per shot (1 = unchanged). */
    ammoMultiplier: number;
    /** Added to the rating of a Blast quality the attack already has. */
    blastBonus: number;
    /** Quality ids that join the attack. */
    addedQualities: string[];
}

/**
 * Fold the `chosen*` mechanics of every quality the attacker chose for this
 * attack (in the actor's line). Nothing chosen → no change.
 */
export function chosenQualityEffects(chosenQualityIds: Iterable<string>, systemId?: string): ChosenQualityEffects {
    const effects: ChosenQualityEffects = { rangeBonus: 0, ammoMultiplier: 1, blastBonus: 0, addedQualities: [] };
    for (const id of chosenQualityIds) {
        const mechanics = getWeaponQualityMechanicsForId(id, systemId);
        if (mechanics === null) continue;
        effects.rangeBonus += mechanics.chosenRangeBonus ?? 0;
        effects.ammoMultiplier *= mechanics.chosenAmmoMultiplier ?? 1;
        effects.blastBonus += mechanics.chosenBlastBonus ?? 0;
        effects.addedQualities.push(...mechanics.chosenAddedQualities);
    }
    return effects;
}

/**
 * A `system.mechanics` payload in its AUTHORED shape: every field optional,
 * including the die-op entries. Pack docs author exactly this — `tearing` sets only
 * `{op, phase, extraDice, modifierKey}` and omits `threshold`/`usesLevel` — and
 * `weaponQualityMechanicsFromRaw` merges each entry over `defaultWeaponQualityDieOp()`.
 * A plain `Partial<WeaponQualityMechanics>` cannot express this: it makes the
 * top-level keys optional but still demands COMPLETE `WeaponQualityDieOp` entries,
 * which is stricter than what the merge actually accepts.
 */
export type WeaponQualityMechanicsInput = Partial<Omit<WeaponQualityMechanics, 'dieOps' | 'template'>> & {
    dieOps?: Array<Partial<WeaponQualityDieOp>>;
    /** Authored with only the keys a quality sets; merged over the all-absent template. */
    template?: Partial<WeaponQualityTemplate>;
};

/** Seed the index directly (unit tests / stories — no Foundry pack available there). Populates the flat fallback. */
export function setWeaponQualityPayloadsForTesting(entries: Record<string, WeaponQualityMechanicsInput>): void {
    payloadBySystem = null;
    payloadFlat = new Map(Object.entries(entries).map(([id, partial]) => [id.toLowerCase(), weaponQualityMechanicsFromRaw(partial)]));
    hasLevelBySystem = null;
    hasLevelFlat = new Map();
}

/* -------------------------------------------- */
/*  Definition metadata (#303 — replaces the in-src WH40K.weaponQualities table) */
/* -------------------------------------------- */

/** Does the quality take an `(X)` level? Read from the pack doc via the index; `false` until built. */
export function getWeaponQualityHasLevel(identifier: string, systemId?: string): boolean {
    const key = identifier.toLowerCase();
    if (systemId !== undefined) {
        const scoped = hasLevelBySystem?.get(systemId)?.get(key);
        if (scoped !== undefined) return scoped;
    }
    return hasLevelFlat?.get(key) ?? false;
}

/** Pascal-case a quality identifier for langpack-key derivation (`razor-sharp` → `RazorSharp`, `unreliable-2` → `Unreliable2`). */
function pascalIdentifier(identifier: string): string {
    return identifier
        .split('-')
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');
}

/** Langpack key for a quality's display label (`accurate` → `WH40K.WeaponQuality.Accurate`). */
export function weaponQualityLabelKey(identifier: string): string {
    return `WH40K.WeaponQuality.${pascalIdentifier(identifier)}`;
}

/**
 * A quality's display label from its identifier (`felling-2` → "Felling (2)",
 * `blast-10+1d10` → "Blast (10+1d10)"). An identifier the langpack does not name
 * is returned as written.
 */
export function weaponQualityLabel(identifier: string, level: number | null = null): string {
    const { baseId, formula } = parseQualityLevel(identifier);
    const labelKey = weaponQualityLabelKey(baseId);
    if (!game.i18n.has(labelKey)) return identifier;
    return buildQualityLabel(game.i18n.localize(labelKey), getWeaponQualityHasLevel(baseId), level, formula);
}

/** Langpack key for a quality's description (`accurate` → `WH40K.WeaponQuality.AccurateDesc`). */
export function weaponQualityDescKey(identifier: string): string {
    return `${weaponQualityLabelKey(identifier)}Desc`;
}
