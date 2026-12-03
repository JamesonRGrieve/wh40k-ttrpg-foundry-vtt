import type { ReloadResult } from '../../actions/reload-action-manager.ts';
import { SYSTEM_ID } from '../../constants.ts';
import type { WH40KItem } from '../../documents/item.ts';
import { capitalize } from '../../handlebars/handlebars-helpers.ts';
import { t } from '../../i18n/t.ts';
import {
    type BorrowCandidate,
    type BorrowedDamageSource,
    bandPenetrationLabel,
    bandProvenance,
    type DamageProfileContext,
    type DamageTableDraw,
    damageTypeAbbreviation,
    pickBorrowedWeapon,
    type ResolvedDamageProfile,
    selectDamageBand,
} from '../../rules/damage-profile.ts';
import type { GrenadeRiderData } from '../../rules/grenade-rider.ts';
import { consumeRounds, frontSegment, type MagazineSegment, magazineFromLegacy, magazineTotal } from '../../rules/magazine.ts';
import {
    classifyDamageProfile,
    type DamageProfileKind,
    isContextualDamage,
    ownDamageFormula,
    ownProfileDealsDamage,
    profileDealsDamage,
} from '../../rules/no-damage.ts';
import { weaponAddsStrengthBonus } from '../../rules/strength-bonus-damage.ts';
import { applyDeactivationQualities, deactivationStatDeltas, isDeactivated, type WeaponActivationConfig } from '../../rules/weapon-activation.ts';
import {
    activeFiringMode,
    applyModeQualities,
    hasFiringModes,
    modeAttackType,
    modeCharacteristic,
    modeDamageBonus,
    modeDamageFormula,
    modeDamageType,
    modeIsSingleUse,
    modePenetration,
    modeRange,
    modeRateOfFire,
    modeReload,
    modeWeaponClass,
    type WeaponFiringMode,
} from '../../rules/weapon-modes.ts';
import {
    type CachedModificationModifiers,
    fittedModifiers,
    modificationConditionalToHits,
    type ModificationModifiersSource,
    modificationToHits,
    modifiedClip,
    modifiedQualities,
    modifiedRange,
    modifiedRateOfFire,
    sumModificationModifiers,
    TO_HIT_TRIGGERS,
    type ToHitTrigger,
} from '../../rules/weapon-modification.ts';
import type { RechargeMark } from '../../rules/weapon-recharge.ts';
import {
    inferActiveGameLine,
    isLineVariantContainer,
    resolveLineVariant,
    type SupportedLineKey,
    tryResolveLineVariant,
} from '../../utils/item-variant-utils.ts';
import { buildQualityLabel, parseQualityLevel, withoutRatingPlaceholder } from '../../utils/quality-id.ts';
import ItemDataModel from '../abstract/item-data-model.ts';
import { identifierField } from '../fields/identifier-field.ts';
import { type AttackCueData, attackCueField, migrateLegacyAttackSounds } from '../shared/attack-cue-field.ts';
import AttackTemplate from '../shared/attack-template.ts';
import DamageTemplate, { type DamageProfileData } from '../shared/damage-template.ts';
import DescriptionTemplate from '../shared/description-template.ts';
import EquippableTemplate, { type EquippableState } from '../shared/equippable-template.ts';
import { grenadeRiderField } from '../shared/grenade-rider-field.ts';
import { renameKeys } from '../shared/migrate-rename.ts';
import PhysicalItemTemplate from '../shared/physical-item-template.ts';
import SubtletyAdjusterTemplate from '../shared/subtlety-adjuster-template.ts';
import type { SubtletyAdjusterKind } from '../shared/subtlety-adjuster.ts';
import { WEAPON_FACING_CHOICES, WEAPON_MOUNTING_CHOICES, type WeaponFacing, type WeaponMounting } from '../shared/vehicle-mounting.ts';
import { classHasRange, isFirearmClass, isThrownClass, isWeaponClass, WEAPON_CLASS_CHOICES } from '../shared/weapon-class.ts';

/** Weapons already reported this session, so a re-render doesn't re-nag the GM. */
const reportedUnresolvedVariants = new Set<string>();

/**
 * Resolve a boolean per-line variant, treating an unresolved container as an
 * ERROR rather than coercing it (#503).
 *
 * `Boolean(unresolvedContainer)` is `true`, so the old code turned "I could not
 * work out which line this weapon belongs to" into "this weapon is melee" — the
 * one answer that unlocks Charge and WS-based attacks. An unresolved flag now
 * falls back to `false` (the inert answer) and is surfaced to the GM naming the
 * weapon and its actor.
 * @param {unknown} value  Scalar boolean, or a per-line variant container.
 * @param {SupportedLineKey} lineKey  Active game line.
 * @param {unknown} parent  Owning item, for the report.
 * @param {string} field  Field name, for the report.
 * @returns {boolean}  The resolved flag, or `false` when unresolved.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: `value` is a schema field that may still be an unresolved per-line container (tryResolveLineVariant narrows it on the next line); `parent` is the owning Foundry Item, read only for its name/uuid in the report
function resolveFlagVariant(value: unknown, lineKey: SupportedLineKey, parent: unknown, field: string): boolean {
    const outcome = tryResolveLineVariant(value, lineKey);
    if (outcome.resolved) return outcome.value === true;

    const item = parent as { name?: string | null; uuid?: string; actor?: { name?: string | null } | null } | null;
    const itemName = item?.name ?? 'Unknown weapon';
    const key = `${item?.uuid ?? itemName}|${field}`;
    if (!reportedUnresolvedVariants.has(key)) {
        reportedUnresolvedVariants.add(key);
        const actorName = item?.actor?.name ?? 'no actor';
        console.error(`${SYSTEM_ID} | weapon: could not resolve per-line '${field}' for "${itemName}" (${actorName}); treating as false rather than guessing.`);
        if (typeof ui !== 'undefined' && typeof game !== 'undefined') {
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- boundary: `ui.notifications` is undefined until Foundry's `setup` phase
            ui.notifications?.warn(game.i18n.format('WH40K.Warning.UnresolvedWeaponVariant', { item: itemName, field, actor: actorName }));
        }
    }
    return false;
}
/** Weapons whose missing damage profile was already reported this session. */
/**
 * A fitted modification's current modifier block, when its document is loaded (a
 * world or owned item): so a GM's edit after fitting applies (#740). A compendium
 * source resolves to an index entry with no `system`, and answers null; the
 * weapon then uses the block cached when the modification was fitted.
 */
function liveModificationModifiers(uuid: string): ModificationModifiersSource | null {
    if (typeof fromUuidSync !== 'function' || uuid === '') return null;
    const doc = fromUuidSync(uuid, { strict: false });
    if (doc === null || !(doc instanceof Item) || doc.type !== 'weaponModification') return null;
    // A weaponModification's schema requires its modifiers block and quality sets.
    const system = doc.system as { modifiers: ModificationModifiersSource; addedQualities: Set<string>; removedQualities: Set<string> };
    return { ...system.modifiers, addedQualities: system.addedQualities, removedQualities: system.removedQualities };
}

const reportedMissingDamageProfiles = new Set<string>();

/**
 * Tell the GM, once per weapon, that it has no damage profile (#601). It deals no
 * damage rather than rolling dice no book printed; the cure is authoring one.
 */
function reportMissingDamageProfile(item: WH40KItem): void {
    // An unsaved item has no uuid yet; its name identifies it for the report.
    const key = item.uuid ?? item.name;
    if (reportedMissingDamageProfiles.has(key)) return;
    reportedMissingDamageProfiles.add(key);
    console.warn(`${SYSTEM_ID} | weapon: "${item.name}" (${key}) has no damage profile; it deals no damage.`);
    if (typeof ui === 'undefined' || typeof game === 'undefined') return;
    // `game.user` and `ui.notifications` exist only on a booted client (not during
    // data preparation in tooling or before `setup`), hence the widened locals.
    const session: { user?: { isGM?: boolean } | null } = game;
    const notifier: { notifications?: { warn: (message: string) => void } } = ui;
    if (session.user?.isGM !== true) return;
    notifier.notifications?.warn(t('WH40K.Warning.MissingDamageProfile', { item: item.name }));
}

const WEAPON_TYPE_CHOICES = [
    'primitive',
    'las',
    'solid-projectile',
    'bolt',
    'melta',
    'plasma',
    'flame',
    'launcher',
    'explosive',
    // The DH1 / DH2 packs type every grenade `grenade` (RT / DW use `explosive`); the
    // grenade classifier reads it (#619).
    'grenade',
    'power',
    'chain',
    'shock',
    'force',
    'exotic',
    'xenos',
] as const;

// Valid `reload` choices — the `reload` field's and each firing mode's choices, and
// what #coerceEnums normalises legacy/typographic values to.
const WEAPON_RELOAD_CHOICES = ['-', 'free', 'half', 'full', '2-full', '3-full', '4-full', '5-full', '6-full'] as const;

// Loose dictionary used as a structural shape for both pre-migration source data
// and the data dictionaries passed to Foundry's update/create APIs.
type DataDict = { [key: string]: SerializableValue };
type SerializableValue = string | number | boolean | null | undefined | SerializableValue[] | DataDict | Set<string>;

/** Minimal shape of an ammunition Item passed to loadAmmo(). */
interface AmmoItemLike {
    type: string;
    name: string;
    uuid: string;
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Item.update return type is opaque; Promise<unknown> is the honest type here
    update: (data: DataDict) => Promise<unknown>;
    system: {
        clipModifier?: number;
        quantity?: number;
        modifiers?: { damage?: number; penetration?: number; range?: number; attack?: number };
        addedQualities?: Set<string>;
        removedQualities?: Set<string>;
        fireRateOverride?: number | null;
        hitEffect?: string;
        damage?: { formula?: string; type?: string; bonus?: number; penetration?: number; none?: boolean };
    };
}

/**
 * Extract the cached effect fields an ammunition item contributes to a magazine
 * segment (#ammo-system). Shared by `loadAmmo` and `buildClip` so the segment shape
 * is populated identically. `damageOverride` is set only for a full-profile round
 * (a warhead / sniper round with its own `formula`, or a payload round that deals
 * no damage, #601); a delta round leaves it absent and carries its numbers in `modifiers`.
 */
function ammoSegmentEffects(
    system: AmmoItemLike['system'],
): Pick<
    MagazineSegment,
    'modifiers' | 'clipModifier' | 'addedQualities' | 'removedQualities' | 'attack' | 'damageType' | 'damageOverride' | 'fireRateOverride' | 'hitEffect'
> {
    const {
        clipModifier = 0,
        modifiers = {},
        addedQualities = new Set<string>(),
        removedQualities = new Set<string>(),
        fireRateOverride = null,
        hitEffect = '',
        damage,
    } = system;
    const { damage: damageMod = 0, penetration: penMod = 0, range: rangeMod = 0, attack: attackMod = 0 } = modifiers;
    const formula = damage?.formula ?? '';
    const base = {
        modifiers: { damage: damageMod, penetration: penMod, range: rangeMod },
        clipModifier,
        addedQualities: Array.from(addedQualities),
        removedQualities: Array.from(removedQualities),
        attack: attackMod,
        damageType: damage?.type ?? '',
        fireRateOverride,
        hitEffect,
    };
    // `damageOverride` is present ONLY for a full-profile round (formula set, or a
    // "no damage" round whose profile replaces the weapon's with none); an absent key
    // (not `undefined`) keeps the segment delta-mode under exactOptionalPropertyTypes.
    const none = damage?.none === true;
    return formula !== '' || none ? { ...base, damageOverride: { formula, bonus: damage?.bonus ?? 0, penetration: damage?.penetration ?? 0, none } } : base;
}

/** Minimal shape of an inventory ammunition item used by _returnRoundsToInventory(). */
interface InventoryAmmoItem {
    uuid: string;
    type: string;
    name: string;
    system: { quantity: number };
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Item.update return type is opaque; Promise<unknown> is the honest type here
    update: (d: DataDict) => Promise<unknown>;
}

/**
 * The schema field `reload` collides with the `reload()` method on this class. At runtime
 * the instance property (schema field) shadows the prototype method, but TS sees the method
 * type. These helpers route field access through `Reflect.get` / `Reflect.set` with a typed
 * narrow result so no `as unknown` cast is required at the call site.
 */
interface ReloadFieldHost {
    reload?: string;
}
function getReloadField(weapon: object): string {
    const value = (weapon as ReloadFieldHost).reload;
    return typeof value === 'string' ? value : '-';
}
function setReloadField(weapon: object, value: string): void {
    (weapon as ReloadFieldHost).reload = value;
}

/** Result of `fromUuid()` narrowed for ammo restock fallback. */
interface SourceItemLike {
    toObject: () => { system: { quantity: number } } & DataDict;
}

/** Minimal shape of the owning actor used by ammo helpers. */
interface AmmoActorLike {
    items: {
        find: (pred: (i: InventoryAmmoItem) => boolean) => InventoryAmmoItem | undefined;
    };
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry Actor.createEmbeddedDocuments return type is opaque; Promise<unknown> is the honest type here
    createEmbeddedDocuments: (type: string, data: DataDict[]) => Promise<unknown>;
}

/**
 * Data model for Weapon items.
 * @extends ItemDataModel
 * @mixes DescriptionTemplate
 * @mixes PhysicalItemTemplate
 * @mixes EquippableTemplate
 * @mixes AttackTemplate
 * @mixes DamageTemplate
 * @mixes SubtletyAdjusterTemplate
 */
export default class WeaponData extends ItemDataModel.mixin(
    DescriptionTemplate,
    PhysicalItemTemplate,
    EquippableTemplate,
    AttackTemplate,
    DamageTemplate,
    SubtletyAdjusterTemplate,
) {
    // Narrow the foundry-typed `parent` to our concrete document for downstream access.
    declare parent: WH40KItem;
    // Typed property declarations matching defineSchema()
    declare identifier: string;
    // From SubtletyAdjusterTemplate (mixin static type does not surface it).
    declare subtletyAdjuster?: { kind: SubtletyAdjusterKind; delta: number; minAbsoluteDelta: number; requiresEquipped: boolean };
    declare class: string;
    declare secondaryClass: string | null;
    declare type: string;
    declare twoHanded: boolean;
    declare melee: boolean;
    /** Vehicle weapon mounting; blank on a personal-scale weapon. */
    declare mounting: WeaponMounting;
    /** Facing the mounted weapon's fire arc is measured from; blank when unmounted. */
    declare facing: WeaponFacing;
    /**
     * Vehicle hardpoint category this weapon is eligible to occupy (a
     * content-authored tag matched against a hardpoint's `accepts` list, e.g.
     * `dread-weapon` / `dread-auxiliary`). Blank on a personal-scale weapon.
     * Content-agnostic: the string vocabulary lives in the compendium, never here.
     */
    declare mountCategory: string;
    /**
     * Id of the vehicle hardpoint this weapon is currently installed in; blank
     * means available/unmounted. The craft sheet toggles this to mount/unmount a
     * weapon into one of the owning vehicle's declared hardpoints.
     */
    declare hardpoint: string;
    /**
     * Always-on weapon that is not mounted into a hardpoint and cannot be
     * unmounted (e.g. a Dreadnought's innate Basic Melee Attack). Content-declared.
     */
    declare innate: boolean;
    /**
     * When `true`, this weapon is granted to every newly-created creature actor
     * (character / npc) by the default-grant hook, so e.g. an Unarmed strike is
     * always present. Content-declared policy (read by `default-grants.ts`); the
     * system code never name-matches the item (Direction #7).
     */
    declare grantedByDefault: boolean;
    /** The bearer's bare hands: attacks with it are unarmed attacks (content-declared). */
    declare unarmed: boolean;
    declare clip: { max: number; value: number; type: string; magazine: MagazineSegment[] };
    // Per-weapon jam state (#411). May be undefined at runtime when the schema
    // fails to initialise (mirrors loadedAmmo), so consumers guard via isJammed.
    declare jammed: boolean | undefined;
    // Recharge state (rules/weapon-recharge.ts): where it last fired a recharging shot.
    declare rechargeMark: RechargeMark;
    // Combi-weapon single-use secondary spent state (#ammo-system): true once the
    // active single-use mode has fired, until the weapon reloads. May be undefined
    // if the schema failed to initialise, so consumers guard.
    declare secondaryUsed: boolean | undefined;
    // Note: 'reload' schema field accessed via [key: string]: any; to avoid conflict with reload() method.
    // `loadedAmmo` is no longer a stored field — it is a derived getter over the
    // chambered (front) magazine segment (#ammo-system); see `get loadedAmmo()`.
    declare modifications: Array<{
        uuid: string;
        name: string;
        active: boolean;
        category: string;
        /** The values were edited on this weapon and win over the modification document's. */
        own: boolean;
        cachedModifiers: CachedModificationModifiers;
    }>;
    // `required: false` schema field — absent on weapons authored without an
    // activation block, so optional at runtime. The live on/off toggle is
    // `state.activated` (EquippableState), not part of this config.
    declare activation: WeaponActivationConfig | undefined;
    declare requiredTraining: string;
    declare notes: string;

    // Derived in prepareDerivedData()
    declare _modificationModifiers: CachedModificationModifiers;
    /** Each active fitted modification's to-hit, by name, for the attack's modifier rows. */
    declare _modificationToHits: Array<{ name: string; toHit: number }>;
    /** Each active fitted modification's to-hit that applies only to some attacks, by name. */
    declare _modificationConditionalToHits: Array<{ name: string; trigger: ToHitTrigger; value: number }>;
    /** Each fitted modification's modifiers as this weapon applies them, by index into `modifications`. */
    declare _fittedModifiers: CachedModificationModifiers[];

    // Properties from PhysicalItemTemplate
    declare craftsmanship: string;
    declare weight: number;

    // equipped / inShipStorage are runtime state — inherited via EquippableTemplate's system.state.
    declare state: EquippableState;

    // Properties from DamageTemplate
    declare damage: DamageProfileData;
    declare special: Set<string>;
    declare modes: WeaponFiringMode[];
    declare activeMode: number;
    /** Content-authored attack cue (#594): procedural look, tint, animation and sound files per cue event. */
    declare cue: AttackCueData;
    /** Content-authored grenade rider (#135): the save-or-suffer payload, or null for none. */
    declare rider: GrenadeRiderData | null;

    // Properties from AttackTemplate
    declare attack: {
        type: string;
        characteristic: string;
        modifier: number;
        range: { value: number; units: string; special: string };
        rateOfFire: { single: boolean; semi: number; full: number };
    };

    // Getters from DamageTemplate
    declare damageLabel: string;

    // Getters from AttackTemplate
    declare rangeLabel: string;
    declare rateOfFireLabel: string;

    /** @inheritdoc */
    static override defineSchema(): Record<string, foundry.data.fields.DataField.Any> {
        const fields = foundry.data.fields;
        return {
            ...super.defineSchema(),

            identifier: identifierField({ required: true, blank: true }),

            // Weapon classification (usage pattern only)
            class: new fields.StringField({
                required: true,
                initial: 'melee',
                choices: [...WEAPON_CLASS_CHOICES],
            }),

            // Second printed class for dual-class weapons ("Melee/ Thrown"); null otherwise.
            secondaryClass: new fields.StringField({
                required: false,
                nullable: true,
                blank: false,
                initial: null,
                choices: [...WEAPON_CLASS_CHOICES],
            }),

            type: new fields.StringField({
                required: true,
                initial: 'primitive',
                choices: [...WEAPON_TYPE_CHOICES],
            }),

            // Weapon properties
            twoHanded: new fields.BooleanField({ required: true, initial: false }),
            melee: new fields.BooleanField({ required: true, initial: false }),

            // Content-declared policy: grant this weapon to every new creature
            // actor (see default-grants.ts). Shared (never variantized) — the
            // grant decision is line-agnostic; per-line stats still resolve from
            // the variant containers when owned.
            grantedByDefault: new fields.BooleanField({ required: false, initial: false }),

            // Content-declared: this "weapon" is the bearer's bare hands, so an attack
            // with it is an unarmed attack (the only attack a grapple may start from,
            // rules/grapple.ts). Shared, like grantedByDefault.
            unarmed: new fields.BooleanField({ required: false, initial: false }),

            // Ammunition. `magazine` is the ordered clip loadout (#ammo-system): a
            // list of round-segments fired front-first, each a run of one ammo type
            // (empty `ammoUuid` = generic/standard rounds). `value` is the derived
            // total (Σ segment counts), synced in prepareDerivedData; `max`/`type`
            // are the base clip size and ammo family.
            clip: new fields.SchemaField({
                max: new fields.NumberField({ required: true, initial: 0, min: 0 }),
                value: new fields.NumberField({ required: true, initial: 0, min: 0 }),
                type: new fields.StringField({ required: false, blank: true }),
                magazine: new fields.ArrayField(
                    new fields.SchemaField({
                        ammoUuid: new fields.StringField({ required: true, blank: true, initial: '' }),
                        ammoName: new fields.StringField({ required: true, blank: true, initial: '' }),
                        count: new fields.NumberField({ required: true, initial: 0, min: 0, integer: true }),
                        modifiers: new fields.SchemaField({
                            damage: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            penetration: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            range: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        }),
                        clipModifier: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        addedQualities: new fields.ArrayField(new fields.StringField({ required: true }), { required: false, initial: [] }),
                        removedQualities: new fields.ArrayField(new fields.StringField({ required: true }), { required: false, initial: [] }),
                        // Structured ammo effects (#ammo-system) cached from the ammo item so
                        // the sync effective-stat getters read them without an async lookup.
                        // Optional with defaults: segments persisted before this model default cleanly.
                        attack: new fields.NumberField({ required: false, initial: 0, integer: true }),
                        damageType: new fields.StringField({ required: false, blank: true, initial: '' }),
                        damageOverride: new fields.SchemaField(
                            {
                                formula: new fields.StringField({ required: false, blank: true, initial: '' }),
                                bonus: new fields.NumberField({ required: false, initial: 0, integer: true }),
                                penetration: new fields.NumberField({ required: false, initial: 0, integer: true }),
                                none: new fields.BooleanField({ required: false, initial: false }),
                            },
                            { required: false },
                        ),
                        fireRateOverride: new fields.NumberField({ required: false, nullable: true, initial: null, integer: true }),
                        hitEffect: new fields.StringField({ required: false, blank: true, initial: '' }),
                    }),
                    { required: false, initial: [] },
                ),
            }),
            reload: new fields.StringField({
                required: true,
                initial: '-',
                choices: [...WEAPON_RELOAD_CHOICES],
            }),

            // Jam state (#411). Persisted PER-WEAPON transient runtime state, not
            // per-combatant: a jam belongs to this specific weapon instance and
            // travels with the item. Set when the firing-resolution path detects a
            // jam (rules/weapon-jam.ts trigger); a jammed weapon cannot fire until
            // cleared via the Unjam action (`clearJam()`). Like `clip.value`, it is
            // written to the owned item's per-actor overlay so it survives across
            // turns and the compendium→world resync.
            jammed: new fields.BooleanField({ required: false, initial: false }),
            // Recharge state (rules/weapon-recharge.ts): the combat and round in which
            // the weapon fired a recharging shot (Recharge quality, or a chosen Maximal).
            // Per-weapon transient runtime state, like `jammed`; an empty combatId = ready.
            rechargeMark: new fields.SchemaField({
                combatId: new fields.StringField({ required: true, blank: true, initial: '' }),
                round: new fields.NumberField({ required: true, nullable: true, initial: null, integer: true }),
            }),
            // Combi-weapon single-use secondary spent state (#ammo-system).
            secondaryUsed: new fields.BooleanField({ required: false, initial: false }),

            // Firing modes (#430) — multiple named firing profiles on ONE weapon
            // (e.g. a mining melta's Focused vs Broad beam), each overriding a
            // subset of the base stats; empty/null fields inherit the base attack.
            // Line-authored content (variantizable). A weapon with no modes behaves
            // exactly as before (the base attack IS the single profile). Distinct
            // from the RoF `availableFireModes` (single/semi/full) axis.
            modes: new fields.ArrayField(
                new fields.SchemaField({
                    label: new fields.StringField({ required: true, blank: false }),
                    damage: new fields.StringField({ required: false, blank: true, initial: '' }),
                    damageType: new fields.StringField({ required: false, blank: true, initial: '' }),
                    damageBonus: new fields.NumberField({ required: false, nullable: true, initial: null, integer: true }),
                    penetration: new fields.NumberField({ required: false, nullable: true, initial: null, integer: true }),
                    range: new fields.NumberField({ required: false, nullable: true, initial: null, integer: true }),
                    addedQualities: new fields.SetField(new fields.StringField({ required: true }), { required: false, initial: () => new Set() }),
                    removedQualities: new fields.SetField(new fields.StringField({ required: true }), { required: false, initial: () => new Set() }),
                    // Melee↔ranged switch: a mode may override the weapon's class /
                    // attack type / characteristic / rate-of-fire so one dual-natured
                    // weapon (Burna, Necron Staff of Light) carries a melee and a
                    // ranged profile. Empty '' / null inherit the base attack.
                    weaponClass: new fields.StringField({ required: false, blank: true, initial: '' }),
                    attackType: new fields.StringField({ required: false, blank: true, initial: '' }),
                    characteristic: new fields.StringField({ required: false, blank: true, initial: '' }),
                    rateOfFire: new fields.SchemaField(
                        {
                            single: new fields.BooleanField({ required: true, initial: false }),
                            semi: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            full: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        },
                        { required: false, nullable: true, initial: null },
                    ),
                    // Combi-weapon secondary (#ammo-system): a single-use mode fires once
                    // then is spent until reload (RAW clip of 1). `clipMax` is the mode's
                    // own clip size (0 = share the weapon's clip).
                    singleUse: new fields.BooleanField({ required: false, initial: false }),
                    clipMax: new fields.NumberField({ required: false, initial: 0, min: 0, integer: true }),
                    // The mode's own reload time ('' inherits the weapon's `reload`).
                    reload: new fields.StringField({ required: false, blank: true, initial: '', choices: ['', ...WEAPON_RELOAD_CHOICES] }),
                }),
                { required: false, initial: [] },
            ),
            // Live selected firing-mode index — per-weapon transient state, like `jammed`.
            activeMode: new fields.NumberField({ required: false, initial: 0, min: 0, integer: true }),

            // Attack cue (#594, content-driven, Direction #7): how this weapon's
            // attacks look and sound on the canvas. Authored in the compendium
            // `_source`; `rules/attack-cue.ts` maps the resolved outcome onto it.
            cue: attackCueField(),

            // Grenade rider (#135, content-driven, Direction #7): the save-or-suffer
            // payload a grenade carries (a Photon Flash's blinding, a Smoke grenade's
            // screen). Authored in the compendium `_source`; null on every other weapon.
            rider: grenadeRiderField(),

            // (Loaded ammunition is no longer stored — the chambered round is the
            // front of `clip.magazine`; `loadedAmmo` is a derived getter.)

            // Activation mode CONFIG — the powered ↔ deactivated toggle (chainsword,
            // shock whip, power weapons). Line-authored rules content: `activatable`
            // marks the weapon as having a state; `deactivated` is the profile of
            // qualities/stats lost (or gained) while off. The live on/off value is
            // transient state under `system.state.activated` (not here), per the
            // pack "Stateful Fields Live Under system.state" convention. Applied in
            // effectiveSpecial / effective damage / penetration (rules/weapon-activation.ts)
            // so the attack + damage rolls respect it.
            activation: new fields.SchemaField(
                {
                    activatable: new fields.BooleanField({ required: true, initial: false }),
                    deactivated: new fields.SchemaField(
                        {
                            addedQualities: new fields.SetField(new fields.StringField({ required: true }), { required: false, initial: () => new Set() }),
                            removedQualities: new fields.SetField(new fields.StringField({ required: true }), { required: false, initial: () => new Set() }),
                            damage: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            penetration: new fields.NumberField({ required: true, initial: 0, integer: true }),
                        },
                        { required: false },
                    ),
                },
                { required: false },
            ),

            // Modifications (references to weaponModification items)
            modifications: new fields.ArrayField(
                new fields.SchemaField({
                    uuid: new fields.StringField({ required: true }),
                    name: new fields.StringField({ required: true }),
                    active: new fields.BooleanField({ required: true, initial: true }),
                    category: new fields.StringField({ required: false, initial: 'accessory' }),
                    // True once the values below were edited on this weapon: they then
                    // win over the modification document's own (a per-weapon override).
                    own: new fields.BooleanField({ required: true, initial: false }),
                    // Cached modifier values for display and aggregation. `required: true`
                    // (matching armour.ts and the `declare modifications` type above): a
                    // non-required SchemaField whose source object omits the key stays
                    // `undefined` after cleaning, so a modification authored before this
                    // block existed (or imported without it) left `cachedModifiers`
                    // undefined and crashed the aggregation in prepareDerivedData and the
                    // weapon sheet with "Cannot read properties of undefined (reading
                    // 'damage')". Required-with-initial backfills a zeroed block instead.
                    // The leaves are `required: true` too so a partially-authored block
                    // cannot fold an `undefined` into the running sum as `NaN`.
                    cachedModifiers: new fields.SchemaField(
                        {
                            damage: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            penetration: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            toHit: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            range: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            weight: new fields.NumberField({ required: true, initial: 0 }),
                            // #740: the clip, range-multiplier and rate-of-fire deltas reach the weapon too.
                            clip: new fields.NumberField({ required: true, initial: 0, integer: true }),
                            rangeMultiplier: new fields.NumberField({ required: true, initial: 1, min: 0 }),
                            clipMultiplier: new fields.NumberField({ required: true, initial: 1, min: 0 }),
                            weightMultiplier: new fields.NumberField({ required: true, initial: 1, min: 0 }),
                            rateOfFire: new fields.SchemaField(
                                {
                                    single: new fields.NumberField({ required: true, initial: 0, integer: true }),
                                    semi: new fields.NumberField({ required: true, initial: 0, integer: true }),
                                    full: new fields.NumberField({ required: true, initial: 0, integer: true }),
                                },
                                { required: true },
                            ),
                            // To-hit that applies only to some attacks, and the qualities the
                            // modification gives or takes away (cached like the numbers above).
                            toHitWhen: new fields.ArrayField(
                                new fields.SchemaField({
                                    trigger: new fields.StringField({ required: true, initial: 'singleShot', choices: [...TO_HIT_TRIGGERS] }),
                                    value: new fields.NumberField({ required: true, initial: 0, integer: true }),
                                }),
                                { required: true, initial: [] },
                            ),
                            addedQualities: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),
                            removedQualities: new fields.ArrayField(new fields.StringField({ required: true }), { required: true, initial: [] }),
                        },
                        { required: true },
                    ),
                }),
                { required: true, initial: [] },
            ),

            // Required training (for future talent integration)
            requiredTraining: new fields.StringField({ required: false, blank: true }),

            // === Vehicle mounting (OW; printed on every line's
            // vehicle weapon lines as e.g. "Turret-mounted", "Front Facing") ===
            // Per-installation, not per-weapon-type: the same Heavy Bolter is
            // hull-mounted on one tank and sponson-mounted on the next. The
            // canonical compendium record leaves both blank and the embedded copy
            // on the craft sets them, exactly like `specialization` on a talent.
            // The mounting fixes the fire arc; the facing is what that arc is
            // measured from.
            mounting: new fields.StringField({
                required: false,
                initial: '',
                blank: true,
                choices: [...WEAPON_MOUNTING_CHOICES],
                label: 'WH40K.Weapon.Mounting',
            }),
            facing: new fields.StringField({
                required: false,
                initial: '',
                blank: true,
                choices: [...WEAPON_FACING_CHOICES],
                label: 'WH40K.Weapon.Facing',
            }),

            // === Vehicle hardpoint loadout (named-hardpoint mount model) ===
            // A vehicle declares hardpoints (`system.hardpoints`), each accepting
            // one or more mount categories up to a capacity. A weapon is eligible
            // for a hardpoint when its `mountCategory` is in that hardpoint's
            // `accepts` list; `hardpoint` records which one it is installed in
            // (blank = available). `innate` weapons are always-on and never occupy
            // a hardpoint. Vocabulary is content-authored (Direction #7).
            mountCategory: new fields.StringField({ required: false, initial: '', blank: true, label: 'WH40K.Weapon.MountCategory' }),
            hardpoint: new fields.StringField({ required: false, initial: '', blank: true }),
            innate: new fields.BooleanField({ required: false, initial: false }),

            // Notes
            notes: new fields.StringField({ required: false, blank: true }),
        };
    }

    /* -------------------------------------------- */
    /*  Data Migration                              */
    /* -------------------------------------------- */

    /**
     * Migrate weapon data.
     * @param {object} source  The source data
     * @protected
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry DataModel override; source mirrors parent _migrateData signature
    static override _migrateData(source: Record<string, unknown>): void {
        super._migrateData(source);
        WeaponData.#migrateSpecial(source);
        WeaponData.#migrateClass(source);
        WeaponData.#coerceEnums(source);
        WeaponData.#migrateMagazine(source);
        migrateLegacyAttackSounds(source);
        // Legacy field rename (overwrite if source present): proficiency→requiredTraining.
        renameKeys(source, { proficiency: 'requiredTraining' }, { guard: 'overwrite' });
    }

    /**
     * Migrate the pre-#ammo-system single `loadedAmmo` + `clip.value` shape into an
     * ordered `clip.magazine` (one segment for the loaded special ammo). Generic
     * rounds (no `loadedAmmo`) stay tracked by `clip.value` with an empty magazine.
     * Idempotent: a source that already has a magazine array is left alone.
     * @param {object} source  The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors _migrateData source signature for internal migration helpers
    static #migrateMagazine(source: Record<string, unknown>): void {
        const clip = source['clip'];
        if (typeof clip !== 'object' || clip === null) return;
        // eslint-disable-next-line no-restricted-syntax -- boundary: raw pre-validation source object
        const clipObj = clip as Record<string, unknown>;
        if (Array.isArray(clipObj['magazine'])) return; // already migrated
        const loaded = source['loadedAmmo'];
        const clipValue = typeof clipObj['value'] === 'number' ? clipObj['value'] : 0;
        if (typeof loaded === 'object' && loaded !== null) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: raw pre-validation legacy loadedAmmo object
            const l = loaded as {
                uuid?: string;
                name?: string;
                modifiers?: { damage?: number; penetration?: number; range?: number };
                clipModifier?: number;
                addedQualities?: Iterable<string>;
                removedQualities?: Iterable<string>;
            };
            clipObj['magazine'] = magazineFromLegacy(
                {
                    uuid: typeof l.uuid === 'string' ? l.uuid : '',
                    name: typeof l.name === 'string' ? l.name : '',
                    modifiers: {
                        damage: Number(l.modifiers?.damage ?? 0),
                        penetration: Number(l.modifiers?.penetration ?? 0),
                        range: Number(l.modifiers?.range ?? 0),
                    },
                    clipModifier: Number(l.clipModifier ?? 0),
                    addedQualities: l.addedQualities ?? [],
                    removedQualities: l.removedQualities ?? [],
                },
                clipValue,
            );
        }
        delete source['loadedAmmo']; // drop the retired legacy field
    }

    /**
     * Coerce an invalid/legacy `class` or `type` to the schema default so a
     * corrupt value (e.g. an imported `"low-tech"` type) doesn't fail strict
     * validation and drop the whole item from its owning actor. Runs after
     * `#migrateClass` (which remaps tech-type values) and after super (which
     * flattens any per-line variant container to a scalar).
     * @param {object} source  The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors _migrateData source signature for internal migration helpers
    static #coerceEnums(source: Record<string, unknown>): void {
        // An unresolved variant CONTAINER reaches here as an object and used to
        // slip past both guards untouched (they only fired for strings), then
        // rode through to `prepareBaseData` still shaped as an object (#503).
        // A container is left alone for `prepareBaseData` to resolve per line;
        // anything else non-string is genuinely corrupt and is normalised.
        const rawClass = source['class'];
        if (typeof rawClass === 'string') {
            if (!isWeaponClass(rawClass)) source['class'] = 'exotic';
        } else if (rawClass !== undefined && rawClass !== null && !isLineVariantContainer(rawClass)) {
            source['class'] = 'exotic';
        }
        const rawType = source['type'];
        if (typeof rawType === 'string') {
            if (!(WEAPON_TYPE_CHOICES as readonly string[]).includes(rawType)) source['type'] = 'primitive';
        } else if (rawType !== undefined && rawType !== null && !isLineVariantContainer(rawType)) {
            source['type'] = 'primitive';
        }
        // `reload` is a strict choice field, but legacy/compendium data is messy:
        // typographic dashes (–, —), capitalised/spaced spellings ("Full", "2 Full",
        // "2Full"), "Rld …" prefixes, etc. An out-of-choice value fails validation
        // and drops the whole weapon from its owning actor (and breaks token/
        // ActorDelta creation on drop). Normalise the recoverable forms to their
        // canonical choice, falling back to the '-' default for anything unparseable
        // (prose, "N/A", "Special", bare numbers, fractional/dice reloads).
        if (typeof source['reload'] === 'string') {
            let v = source['reload']
                .trim()
                .toLowerCase()
                .replace(/[‒–—―−]/g, '-') // figure/en/em/horizontal-bar/minus → hyphen
                .replace(/^(?:rld|reload)\s+/, '') // strip "Rld "/"Reload " prefix
                .replace(/\s+/g, '-') // "2 full" → "2-full"
                .replace(/(\d)-?full/, '$1-full'); // "2full" → "2-full"
            if (v === '1-full' || v === '1') v = 'full'; // 1 full action == full
            if (!(WEAPON_RELOAD_CHOICES as readonly string[]).includes(v)) v = '-';
            source['reload'] = v;
        }
    }

    /**
     * Ensure special is an array for SetField compatibility. Foundry migrates the
     * partial `system` of every update too, so an absent `special` stays absent:
     * defaulting it to `[]` wiped a weapon's own qualities on any update that
     * didn't carry them, the identifier stamped at create among them (#745).
     * @param {object} source  The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors _migrateData source signature for internal migration helpers
    static #migrateSpecial(source: Record<string, unknown>): void {
        if (!('special' in source)) return;
        const special = source['special'];
        if (Array.isArray(special)) return;
        if (special !== null && special !== undefined && typeof special === 'object' && Symbol.iterator in special) {
            source['special'] = Array.from(special as Iterable<string>);
        } else {
            source['special'] = [];
        }
    }

    /**
     * Migrate old class values (chain, power, shock, force) to type field.
     * @param {object} source  The source data
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors _migrateData source signature for internal migration helpers
    static #migrateClass(source: Record<string, unknown>): void {
        const techTypeValues = ['chain', 'power', 'shock', 'force'];
        const cls = source['class'];
        if (typeof cls === 'string' && techTypeValues.includes(cls)) {
            source['type'] = cls;
            source['class'] = 'melee';
        }
    }

    /* -------------------------------------------- */
    /*  Data Preparation                            */
    /* -------------------------------------------- */

    /** @inheritdoc */
    override prepareDerivedData(): void {
        super.prepareDerivedData();

        // #265: for PCs, `state.equipped` is authoritative persisted state — a weapon
        // must be drawn/equipped before it can make a combat action, and the Combat tab
        // marks the equipped set. Do NOT force-derive it for them; doing so clobbered the
        // stored toggle on every prepare, leaving every weapon permanently "equipped"
        // (uniform highlight, dead attack gate). Ship-storage stow is handled by the
        // EquippableTemplate stow helpers, which already clear `state.equipped`.
        //
        // NPCs, however, wield intrinsic weapons and have no per-weapon draw-state UI, so
        // their weapons are ALWAYS equipped. Without this, removing the blanket auto-derive
        // left NPC weapons unequipped and silently dropped their equip-conditional
        // contributions — item Active Effects (#333) and `requiresEquipped` Subtlety
        // passives (#391) no longer surfaced for NPC carriers. There is no stored toggle to
        // clobber on an NPC, so deriving equipped here is safe.
        // eslint-disable-next-line no-restricted-syntax -- boundary: this.parent is the untyped Foundry Item; its `.actor.type` is runtime-only and not on the DataModel surface
        const ownerType = (this.parent as { actor?: { type?: string } } | null | undefined)?.actor?.type;
        if (typeof ownerType === 'string' && ownerType.endsWith('-npc')) {
            this.state.equipped = true;
        }

        // Auto-derive twoHanded for heavy weapons (if not explicitly set)
        // This provides a sensible default while allowing manual override
        if (this.class === 'heavy' && !this.twoHanded) {
            // Note: This is derived at runtime, not stored in source data
            // Heavy weapons are typically two-handed unless explicitly marked otherwise
        }

        // Aggregate modifiers from modifications (when they're active)
        this._aggregateModificationModifiers();
    }

    /** @inheritdoc */
    override prepareBaseData(): void {
        super.prepareBaseData();

        const lineKey = inferActiveGameLine(this.parent);
        this.class = resolveLineVariant(this.class, lineKey);
        this.type = resolveLineVariant(this.type, lineKey);
        this.twoHanded = resolveFlagVariant(this.twoHanded, lineKey, this.parent, 'twoHanded');
        // NEVER `Boolean(resolveLineVariant(...))`: an unresolved container is
        // handed back as-is, and `Boolean({dh1: false, dh2: false})` is `true` —
        // a weapon authored non-melee in every line became melee, which is what
        // offered Charge with an autogun (#503).
        this.melee = resolveFlagVariant(this.melee, lineKey, this.parent, 'melee');
        this.clip = foundry.utils.mergeObject({ max: 0, value: 0, type: '', magazine: [] }, resolveLineVariant(this.clip, lineKey), { inplace: false });
        // `clip.value` is the authoritative round count; when a magazine (special /
        // mixed ammo, #ammo-system) is loaded it mirrors the segment total.
        if (this.clip.magazine.length > 0) this.clip.value = magazineTotal(this.clip.magazine);
        setReloadField(this, resolveLineVariant(getReloadField(this), lineKey));
        this.requiredTraining = resolveLineVariant(this.requiredTraining, lineKey);
        this.notes = resolveLineVariant(this.notes, lineKey);
    }

    /**
     * Aggregate cached modifiers from active modifications.
     * @private
     */
    _aggregateModificationModifiers(): void {
        // Sum the active modifications (#740). A fitted modification whose document is
        // loaded (a world item) is read live, so an edit after fitting applies; a
        // compendium source answers with the block cached when it was fitted.
        // Values edited on the weapon itself win over both.
        this._modificationModifiers = sumModificationModifiers(this.modifications, liveModificationModifiers);
        this._modificationToHits = modificationToHits(this.modifications, liveModificationModifiers);
        this._modificationConditionalToHits = modificationConditionalToHits(this.modifications, liveModificationModifiers);
        this._fittedModifiers = this.modifications.map((entry) => fittedModifiers(entry, liveModificationModifiers));

        // Add loaded ammunition modifiers (loadedAmmo may be undefined if the
        // schema failed to initialize due to upstream validation errors). A
        // full-profile OVERRIDE round (warhead / sniper round) replaces the damage
        // and penetration outright — its delta `modifiers` do NOT stack on top of the
        // replacement (they are 0 by authoring convention, but the guard makes it
        // robust); the orthogonal range delta always applies.
        if (this.loadedAmmo !== undefined && this.loadedAmmo.uuid !== '') {
            if (this.loadedAmmo.damageOverride === null) {
                this._modificationModifiers.damage += this.loadedAmmo.modifiers.damage;
                this._modificationModifiers.penetration += this.loadedAmmo.modifiers.penetration;
            }
            this._modificationModifiers.range += this.loadedAmmo.modifiers.range;
        }
    }

    /* -------------------------------------------- */
    /*  Properties                                  */
    /* -------------------------------------------- */

    /** @override */
    get isRollable(): boolean {
        return true;
    }

    /**
     * The weapon's class for the active firing mode (#430). A dual-natured weapon
     * (Burna, Necron Staff of Light) carries a `melee` mode and a `basic`/`heavy`
     * mode; this returns the active mode's `weaponClass` override, else the base
     * `class`. Every melee↔ranged decision routes through this so a mode toggle
     * flips `isMeleeWeapon`/`isRangedWeapon` (and the WS↔BS characteristic).
     */
    get effectiveClass(): string {
        return modeWeaponClass(this.activeFiringModeProfile, this.class);
    }

    /** The active firing mode's attack type ('melee'|'ranged'), else the base attack type. */
    get effectiveAttackType(): string {
        return modeAttackType(this.activeFiringModeProfile, this.attack.type);
    }

    /** The active firing mode's test characteristic, else the base attack characteristic. */
    get effectiveCharacteristic(): string {
        return modeCharacteristic(this.activeFiringModeProfile, this.attack.characteristic);
    }

    /** The active firing mode's rate of fire, else the base attack rate of fire. */
    get effectiveRateOfFire(): { single: boolean; semi: number; full: number } {
        return modifiedRateOfFire(modeRateOfFire(this.activeFiringModeProfile, this.attack.rateOfFire), this._modificationModifiers.rateOfFire);
    }

    /**
     * Is this a ranged weapon? When a firing mode overrides the class (a dual
     * weapon's ranged mode), that wins; otherwise the base class decides (behaviour
     * unchanged for weapons without modes).
     * @type {boolean}
     */
    get isRangedWeapon(): boolean {
        // `launcher` is a weapon *type*, not a class — grenade/missile launchers are
        // class basic/heavy (already covered). The old 'launcher' class-check was dead.
        return isFirearmClass(this.effectiveWeaponClass);
    }

    /**
     * Does this weapon have a range and a rate of fire to show? A firearm does, and so
     * does a thrown weapon (#699: the Bolas, Thrown 10m, showed none).
     * @type {boolean}
     */
    get hasRange(): boolean {
        return classHasRange(this.effectiveWeaponClass);
    }

    /** The class that decides ranged / melee: the active firing mode's override, else the base class. */
    get effectiveWeaponClass(): string {
        const mode = this.activeFiringModeProfile;
        return mode !== null && mode.weaponClass !== '' ? mode.weaponClass : this.class;
    }

    /**
     * Is this a melee weapon? A firing mode's class override wins (a dual weapon's
     * melee mode); otherwise the base class / legacy `melee` flag decides (behaviour
     * unchanged for weapons without modes).
     * @type {boolean}
     */
    get isMeleeWeapon(): boolean {
        const mode = this.activeFiringModeProfile;
        if (mode !== null && mode.weaponClass !== '') return mode.weaponClass === 'melee';
        return this.class === 'melee' || this.melee;
    }

    /**
     * Is this a primitive weapon?
     * @type {boolean}
     */
    get isPrimitive(): boolean {
        return this.type === 'primitive';
    }

    /**
     * Alias for isPrimitive (for consistency with armour API).
     * @type {boolean}
     */
    get primitive(): boolean {
        return this.isPrimitive;
    }

    /** True when this weapon has a powered ↔ deactivated toggle (rules/weapon-activation.ts). */
    get isActivatable(): boolean {
        return this.activation?.activatable === true;
    }

    /** True when this weapon has more than one authored firing mode (#430). */
    get hasFiringModes(): boolean {
        return hasFiringModes(this.modes);
    }

    /** The active firing mode's profile, or null when the weapon has no modes (#430). */
    get activeFiringModeProfile(): WeaponFiringMode | null {
        return activeFiringMode(this.modes, this.activeMode);
    }

    /** True when the active mode is a single-use combi secondary (#ammo-system). */
    get activeModeSingleUse(): boolean {
        return modeIsSingleUse(this.activeFiringModeProfile);
    }

    /** The active single-use secondary's remaining shots (0 once spent, else its clipMax / 1). */
    get secondaryRemaining(): number {
        if (!this.activeModeSingleUse) return 0;
        if (this.secondaryUsed === true) return 0;
        const mode = this.activeFiringModeProfile;
        return mode !== null && mode.clipMax > 0 ? mode.clipMax : 1;
    }

    /** True when the weapon is currently powered/active. Always true for a weapon with no toggle. */
    get powered(): boolean {
        return !isDeactivated(this.activation, this.state.activated);
    }

    /**
     * Does this weapon use ammunition? A single-use combi secondary counts as
     * ammo-using even if the base bolter had no clip.
     * @type {boolean}
     */
    get usesAmmo(): boolean {
        return this.clip.max > 0 || this.activeModeSingleUse;
    }

    /**
     * Does the sheet show Clip and Reload tiles? Only for a weapon that uses ammunition
     * and is not thrown: a thrown weapon is the round itself (#701: the Bolas showed both).
     * @type {boolean}
     */
    get showsAmmoTiles(): boolean {
        return this.usesAmmo && !isThrownClass(this.effectiveWeaponClass);
    }

    /**
     * Is the weapon jammed or out of ammo? A single-use combi secondary is "out"
     * once it has been fired (spent until reload); otherwise the shared clip decides.
     * @type {boolean}
     */
    get isOutOfAmmo(): boolean {
        if (this.activeModeSingleUse) return this.secondaryRemaining <= 0;
        return this.clip.max > 0 && this.clip.value <= 0;
    }

    /** Alias of {@link isOutOfAmmo} — the conceptual name used by chat / sheet templates. */
    get isEmpty(): boolean {
        return this.isOutOfAmmo;
    }

    /**
     * Is this weapon currently jammed (#411)? A jammed weapon cannot fire until
     * cleared with the Unjam action ({@link clearJam}). Melee weapons never jam.
     * Guards the (schema-optional) `jammed` field, which may be undefined if the
     * schema failed to initialise.
     * @type {boolean}
     */
    get isJammed(): boolean {
        return this.jammed === true && !this.isMeleeWeapon;
    }

    /**
     * Get effective qualities (base + craftsmanship-derived + ammo).
     * Applies WH40K RPG craftsmanship rules for ranged weapons:
     * - Poor: Gain Unreliable (or jam on any miss if already Unreliable)
     * - Good: Gain Reliable (or cancel Unreliable)
     * - Best: Never jams or overheats (gain Reliable, remove Overheats)
     * - Exceptional (Astartes): Gain Reliable (or cancel Unreliable)
     * - Master (Astartes): Never jams or overheats (like Best)
     *
     * @type {Set<string>}
     */
    get effectiveSpecial(): Set<string> {
        const qualities = new Set<string>(this.special);

        // Add craftsmanship-derived qualities for RANGED weapons only
        // Melee weapons get toHit/damage modifiers instead
        if (!this.melee && !this.isMeleeWeapon) {
            const hasUnreliable = qualities.has('unreliable');

            const craft = this.craftsmanship;
            if (craft === 'poor') {
                // Poor: Gain Unreliable quality
                // NOTE: If already Unreliable, jams on any miss (handled in roll logic, not here)
                qualities.add('unreliable');
            } else if (craft === 'good' || craft === 'exceptional') {
                // Good / Exceptional (Astartes): Gain Reliable OR cancel Unreliable
                if (hasUnreliable) {
                    qualities.delete('unreliable');
                } else {
                    qualities.add('reliable');
                }
            } else if (craft === 'best' || craft === 'master') {
                // Best / Master (Astartes): Never jams or overheats
                qualities.add('reliable');
                qualities.delete('unreliable');
                qualities.delete('overheats');
            }
        }

        // Fitted modifications' qualities: a mono blade loses Primitive.
        modifiedQualities(qualities, this._modificationModifiers);

        // Apply loaded ammunition quality modifications
        if (this.loadedAmmo?.uuid !== undefined && this.loadedAmmo.uuid !== '') {
            // Add qualities from ammo
            for (const quality of this.loadedAmmo.addedQualities) {
                qualities.add(quality);
            }
            // Remove qualities blocked by ammo
            for (const quality of this.loadedAmmo.removedQualities) {
                qualities.delete(quality);
            }
        }

        // Apply the deactivated-mode quality profile (powered ↔ off). No-op for
        // non-activatable or currently-active weapons (rules/weapon-activation.ts).
        const powered = applyDeactivationQualities(qualities, this.activation, this.state.activated);

        // Apply the active firing mode's quality add/remove (#430). No-op when the
        // weapon has no modes.
        return applyModeQualities(powered, this.activeFiringModeProfile);
    }

    /**
     * Get craftsmanship-derived stat modifiers.
     * Applies WH40K RPG craftsmanship rules:
     *
     * MELEE WEAPONS:
     * - Poor: -10 to attack and parry
     * - Good: +5 to attack
     * - Best: +10 to attack, +1 damage
     * - Exceptional (Astartes): +5 to attack, +1 damage
     * - Master (Astartes): +10 to attack, +2 damage
     *
     * RANGED WEAPONS:
     * - Qualities handled in effectiveSpecial getter
     * - Exceptional (Astartes): Gain Reliable (or cancel Unreliable)
     * - Master (Astartes): Never jams or overheats (like Best)
     *
     * @type {object}
     */
    get craftsmanshipModifiers(): { toHit: number; damage: number; weight: number } {
        const mods = {
            toHit: 0, // WS/BS modifier
            damage: 0, // Damage bonus
            weight: 1.0, // Weight multiplier (for future use)
        };

        // Apply modifiers for MELEE weapons only
        // Ranged weapons get quality changes instead (see effectiveSpecial)
        if (this.melee || this.isMeleeWeapon) {
            const MELEE_CRAFT_MODS: Record<string, { toHit: number; damage: number }> = {
                poor: { toHit: -10, damage: 0 }, // -10 to attack and parry
                good: { toHit: 5, damage: 0 }, // +5 to attack
                best: { toHit: 10, damage: 1 }, // +10 to attack, +1 damage
                exceptional: { toHit: 5, damage: 1 }, // Astartes-grade: +5 attack, +1 damage
                master: { toHit: 10, damage: 2 }, // Master-crafted Astartes: +10 attack, +2 damage
            };
            if (Object.hasOwn(MELEE_CRAFT_MODS, this.craftsmanship)) {
                const meleeMods = MELEE_CRAFT_MODS[this.craftsmanship];
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- tsconfig.test.json lacks noUncheckedIndexedAccess; main tsconfig requires this guard
                if (meleeMods !== undefined) {
                    mods.toHit = meleeMods.toHit;
                    mods.damage = meleeMods.damage;
                }
            }
        }

        return mods;
    }

    /**
     * Check if weapon has any craftsmanship-derived qualities.
     * Only ranged weapons with non-common craftsmanship.
     * @type {boolean}
     */
    get hasCraftsmanshipQualities(): boolean {
        if (this.melee || this.isMeleeWeapon) return false;
        return ['poor', 'good', 'best', 'exceptional', 'master'].includes(this.craftsmanship);
    }

    /**
     * Does an attack with this weapon roll damage? False for a "no damage" profile
     * (stun / smoke / web grenades and the like, #601), whose attack resolves on its
     * qualities alone. A firing mode with its own dice, or a chambered full-profile
     * round, decides in place of the weapon's own profile.
     * @type {boolean}
     */
    get dealsDamage(): boolean {
        const kind = this.damageProfileKind;
        if (kind === 'missing') reportMissingDamageProfile(this.parent);
        return profileDealsDamage({
            none: !ownProfileDealsDamage(kind),
            override: this.loadedAmmo?.damageOverride ?? null,
            modeDamage: this.activeFiringModeProfile?.damage ?? '',
        });
    }

    /**
     * What the weapon's own damage profile is made of, for the line it resolves to
     * (#601, #608). An unauthored profile is `missing` and deals no damage, except on
     * the lines kept on the old default dice.
     */
    get damageProfileKind(): DamageProfileKind {
        return classifyDamageProfile(this.damage, inferActiveGameLine(this.parent));
    }

    /**
     * The damage of this attack depends on the attack itself — its range band, a
     * table draw or a borrowed weapon (#608) — and is resolved by
     * {@link resolveContextualDamage} at attack time. A chambered full-profile round
     * or a firing mode with its own dice replaces it, like any profile.
     * @type {boolean}
     */
    get hasContextualDamage(): boolean {
        if (!isContextualDamage(this.damageProfileKind)) return false;
        return this.loadedAmmo?.damageOverride == null && (this.activeFiringModeProfile?.damage ?? '') === '';
    }

    /** UUID of the RollTable this weapon draws its damage from, or '' (#608). */
    get damageTableUuid(): string {
        return this.hasContextualDamage ? this.damage.table : '';
    }

    /**
     * Get effective damage formula (base + modifications).
     * NOTE: This does NOT include Strength Bonus, which is added dynamically at roll time.
     * Strength Bonus is applied in the actor's rollWeaponDamage() method.
     * Empty for a no-damage profile and for damage resolved at attack time (#608).
     * @type {string}
     */
    get effectiveDamageFormula(): string {
        // A loaded warhead / sniper round OVERRIDES the dice + bonus outright
        // (#ammo-system); otherwise the weapon's own profile is the base and the
        // ammo's delta is folded via `_modificationModifiers`.
        if (!this.dealsDamage || this.hasContextualDamage) return '';
        const override = this.loadedAmmo?.damageOverride ?? null;
        if (override !== null) return this.#composeDamageFormula(override.formula, override.bonus);
        return this.#composeDamageFormula(ownDamageFormula(this.damageProfileKind, this.damage.formula), this.damage.bonus || 0);
    }

    /**
     * Fold the active firing mode, craftsmanship, modifications and the activation
     * toggle into a base profile's dice and flat bonus — for the weapon's own profile
     * and for a range band alike (#608).
     */
    #composeDamageFormula(formula: string, bonus: number): string {
        const baseDamage = modeDamageFormula(this.activeFiringModeProfile, formula);
        const baseBonus = modeDamageBonus(this.activeFiringModeProfile, bonus);
        const craftBonus = this.craftsmanshipModifiers.damage;
        const modBonus = this._modificationModifiers.damage;
        const deactBonus = deactivationStatDeltas(this.activation, this.state.activated).damage;

        const totalBonus = baseBonus + craftBonus + modBonus + deactBonus;

        if (totalBonus === 0) return baseDamage;
        return `${baseDamage}${totalBonus > 0 ? '+' : ''}${totalBonus}`;
    }

    /** Fold the active firing mode, modifications and the activation toggle into a base penetration. */
    #composePenetration(penetration: number): number {
        const basePen = modePenetration(this.activeFiringModeProfile, penetration);
        const modPen = this._modificationModifiers.penetration;
        return basePen + modPen + deactivationStatDeltas(this.activation, this.state.activated).penetration;
    }

    /**
     * Resolve damage that depends on the attack (#608): the range band the measured
     * distance falls in, the drawn table result, or the profile of the weapon this
     * one borrows from. Null when the weapon's damage is its own fixed profile (the
     * `effective*` getters apply), and for a table weapon before its draw.
     *
     * An empty `formula` on the result means the hit deals no damage: beyond every
     * band, a table result that only does something else, no weapon to borrow from.
     */
    resolveContextualDamage(context: DamageProfileContext): ResolvedDamageProfile | null {
        if (!this.hasContextualDamage) return null;
        const kind = this.damageProfileKind;
        if (kind === 'bands') return this.#bandDamage(context.distance);
        if (kind === 'table') return context.tableDraw === null ? null : this.#tableDamage(context.tableDraw);
        if (kind === 'mount' || kind === 'wielder-melee') return this.#borrowedDamage(kind);
        return null;
    }

    #bandDamage(distance: number): ResolvedDamageProfile {
        const bands = this.damage.bands;
        const selected = selectDamageBand(bands, distance);
        if (selected === null) {
            return {
                formula: '',
                type: this.damage.type,
                penetration: 0,
                qualities: [],
                addsStrengthBonus: false,
                provenance: { kind: 'out-of-band', distance },
            };
        }
        const { band, index } = selected;
        return {
            formula: this.#composeDamageFormula(band.formula, band.bonus),
            type: band.type,
            penetration: this.#composePenetration(band.penetration),
            qualities: band.qualities,
            addsStrengthBonus: false,
            provenance: bandProvenance(bands, index, distance),
        };
    }

    #tableDamage(draw: DamageTableDraw): ResolvedDamageProfile {
        const profile = draw.row.profile;
        const provenance = { kind: 'table' as const, tableName: draw.tableName, total: draw.total, text: draw.row.text };
        if (profile === null) {
            return { formula: '', type: this.damage.type, penetration: 0, qualities: [], addsStrengthBonus: false, provenance };
        }
        return {
            formula: this.#composeDamageFormula(profile.formula, profile.bonus),
            type: profile.type,
            penetration: this.#composePenetration(profile.penetration),
            qualities: profile.qualities,
            addsStrengthBonus: false,
            provenance,
        };
    }

    /**
     * The profile of the weapon this one borrows from. A mount lends its whole firing
     * profile, qualities included (a Tarantula fires the pair installed on it); the
     * wielder's melee weapon lends its damage — dice, type, penetration and, as in
     * hand, the wielder's Strength Bonus — but not its qualities.
     */
    #borrowedDamage(source: BorrowedDamageSource): ResolvedDamageProfile {
        const lender = this.#borrowedWeapon(source);
        if (lender === null) {
            return {
                formula: '',
                type: this.damage.type,
                penetration: 0,
                qualities: [],
                addsStrengthBonus: false,
                provenance: { kind: 'no-borrowed', from: source },
            };
        }
        const system = lender.weapon;
        return {
            formula: system.effectiveDamageFormula,
            type: system.effectiveDamageType,
            penetration: system.effectivePenetration,
            qualities: source === 'mount' ? [...system.effectiveSpecial] : [],
            addsStrengthBonus: source === 'wielder-melee' && system.isMeleeWeapon,
            provenance: { kind: source, weaponName: lender.name },
        };
    }

    /** The owning actor's weapon this one borrows from, chosen by {@link pickBorrowedWeapon}. */
    #borrowedWeapon(source: BorrowedDamageSource): (BorrowCandidate & { name: string; weapon: WeaponData }) | null {
        const actor = this.parent.actor;
        if (actor === null) return null;
        const candidates: Array<BorrowCandidate & { name: string; weapon: WeaponData }> = [];
        for (const item of actor.items) {
            const weapon = item.system;
            if (!(weapon instanceof WeaponData)) continue;
            candidates.push({
                id: item.id,
                name: item.name,
                weapon,
                hardpoint: weapon.hardpoint,
                innate: weapon.innate,
                isMelee: weapon.isMeleeWeapon,
                inUse: weapon.state.equipped || weapon.hardpoint !== '',
                borrowsDamage: weapon.damage.from !== '',
            });
        }
        return pickBorrowedWeapon(source, { id: this.parent.id ?? '', identifier: this.identifier }, candidates);
    }

    /**
     * The damage type for the active firing mode (#430), else the base damage type.
     * A beam-vs-blade weapon (a Necron Staff of Light) deals Energy at range and
     * Impact in melee — the active mode's `damageType` override selects which.
     * @type {string}
     */
    get effectiveDamageType(): string {
        // A loaded round's damage type overrides the weapon's (a needle round → Rending,
        // an Explosive Arrow → Explosive); the active firing mode overrides both.
        const ammoType = this.loadedAmmo?.damageType ?? '';
        const base = ammoType !== '' ? ammoType : this.damage.type;
        return modeDamageType(this.activeFiringModeProfile, base);
    }

    /** Damage-type abbreviation for the active mode (shadows the DamageTemplate getter). */
    get damageTypeAbbr(): string {
        return damageTypeAbbreviation(this.effectiveDamageType);
    }

    /** Localized damage-type label for the active mode (shadows the DamageTemplate getter). */
    get damageTypeLabel(): string {
        return game.i18n.localize(`WH40K.DamageType.${this.effectiveDamageType.capitalize()}`);
    }

    /** Whether this weapon's damage adds the wielder's Strength Bonus: melee, or thrown but not a grenade (#744). */
    get addsStrengthBonus(): boolean {
        return weaponAddsStrengthBonus(this);
    }

    /**
     * Get full damage formula for display, including the +SB indicator when the damage
     * adds the wielder's Strength Bonus (#744).
     * This is intended for UI display to show users what the complete damage formula will be.
     * @type {string}
     */
    get fullDamageFormula(): string {
        if (!this.dealsDamage) return '';
        // Resolved at attack time (#608): show what it depends on.
        if (this.hasContextualDamage) return this.damageLabel;
        const baseFormula = this.effectiveDamageFormula;
        return this.addsStrengthBonus ? `${baseFormula}+SB` : baseFormula;
    }

    /**
     * Get effective penetration (base + modifications).
     * @type {number}
     */
    get effectivePenetration(): number {
        // An OVERRIDE round replaces base penetration; a delta round's Pen delta is
        // folded via `_modificationModifiers` (#ammo-system).
        const override = this.loadedAmmo?.damageOverride ?? null;
        return this.#composePenetration(override !== null ? override.penetration : this.damage.penetration || 0);
    }

    /**
     * The penetration the sheet shows (#614). A weapon whose damage comes in range
     * bands (#608) has no penetration of its own: it shows each band's, folded
     * through the firing mode and modifications as the attack resolves it.
     */
    get penetrationLabel(): string {
        if (this.damageProfileKind !== 'bands') return String(this.effectivePenetration);
        return bandPenetrationLabel(this.damage.bands.map((band) => this.#composePenetration(band.penetration)));
    }

    /**
     * Get effective to-hit modifier (craftsmanship + modifications).
     * @type {number}
     */
    get effectiveToHit(): number {
        const craftMod = this.craftsmanshipModifiers.toHit;
        const modMod = this._modificationModifiers.toHit;
        return craftMod + modMod;
    }

    /**
     * Get effective range (base + modifications).
     * For ranged weapons only.
     * @type {object}
     */
    get effectiveRange(): { value: number; units: string; special: string } {
        const baseRange = modeRange(this.activeFiringModeProfile, this.attack.range.value || 0);
        return {
            value: modifiedRange(baseRange, this._modificationModifiers),
            units: this.attack.range.units || 'm',
            special: this.attack.range.special || '',
        };
    }

    /**
     * Get effective weight (base + modifications).
     * @type {number}
     */
    get effectiveWeight(): number {
        const baseWeight = this.weight || 0;
        const { weight, weightMultiplier } = this._modificationModifiers;
        return (baseWeight + weight) * weightMultiplier;
    }

    /**
     * Check if actor has the required training for this weapon.
     * @param {Actor} actor - The actor to check
     * @returns {boolean} - True if actor has required training (or no training required)
     */
    hasRequiredTraining(_actor: object | null): boolean {
        // If no training requirement, always return true
        if (!this.requiredTraining) return true;

        // TODO: Implement talent-based training check when talent integration is ready
        // For now, return true to not block usage
        // Future implementation should check actor.items for matching talent
        // e.g., "Weapon Training (Las)" talent

        return true;
    }

    /**
     * Get available fire modes for this weapon.
     * Returns an array of {mode, label, rof, modifier, description} objects.
     * @type {Array<{mode: string, label: string, rof: number, modifier: number, description: string, actionType: string}>}
     */
    get availableFireModes(): Array<{ mode: string; label: string; rof: number; modifier: number; description: string; actionType: string }> {
        if (!this.isRangedWeapon) return [];

        const modes: Array<{ mode: string; label: string; rof: number; modifier: number; description: string; actionType: string }> = [];
        const rof = this.effectiveRateOfFire;
        const hasStorm = this.effectiveSpecial.has('storm');

        // Single Shot - always available for ranged weapons
        if (rof.single) {
            modes.push({
                mode: 'single',
                label: t('WH40K.Weapon.FireMode.Single'),
                rof: 1,
                modifier: 0,
                description: t('WH40K.Weapon.FireMode.SingleDescription'),
                actionType: 'half',
            });
        }

        // Semi-Auto - available if semi > 0
        if (rof.semi > 0) {
            const semiRof = hasStorm ? rof.semi * 2 : rof.semi;
            modes.push({
                mode: 'semi',
                label: t('WH40K.Weapon.FireMode.Semi', { rof: semiRof }),
                rof: semiRof,
                modifier: 0,
                description: t('WH40K.Weapon.FireMode.SemiDescription'),
                actionType: 'half',
            });
        }

        // Full-Auto - available if full > 0
        if (rof.full > 0) {
            const fullRof = hasStorm ? rof.full * 2 : rof.full;
            modes.push({
                mode: 'full',
                label: t('WH40K.Weapon.FireMode.Full', { rof: fullRof }),
                rof: fullRof,
                modifier: -10,
                description: t('WH40K.Weapon.FireMode.FullDescription'),
                actionType: 'half',
            });
        }

        return modes;
    }

    /**
     * Get the effective RoF for a fire mode (accounting for Storm quality).
     * @param {string} mode - Fire mode: 'single', 'semi', or 'full'
     * @returns {number} - Effective rate of fire
     */
    getEffectiveRoF(mode: string): number {
        const rof = this.effectiveRateOfFire;
        const hasStorm = this.effectiveSpecial.has('storm');

        if (mode === 'semi') return hasStorm ? rof.semi * 2 : rof.semi;
        if (mode === 'full') return hasStorm ? rof.full * 2 : rof.full;
        // 'single' or unknown
        return 1;
    }

    /**
     * Get the reload time label.
     * @type {string}
     */
    get reloadLabel(): string {
        const labels: Record<string, string> = {
            '-': '-',
            'free': game.i18n.localize('WH40K.Reload.Free'),
            'half': game.i18n.localize('WH40K.Reload.Half'),
            'full': game.i18n.localize('WH40K.Reload.Full'),
            '2-full': game.i18n.localize('WH40K.Reload.2Full'),
            '3-full': game.i18n.localize('WH40K.Reload.3Full'),
            '4-full': game.i18n.localize('WH40K.Reload.4Full'),
            '5-full': game.i18n.localize('WH40K.Reload.5Full'),
            '6-full': game.i18n.localize('WH40K.Reload.6Full'),
        };
        // Access schema field via the typed helper — at runtime the instance property
        // (schema field) shadows the prototype method, but TS sees the method.
        const reloadTime = this.activeReload;
        return labels[reloadTime] ?? reloadTime;
    }

    /**
     * Reload time of the active firing mode — its own override, else the weapon's
     * `reload` (a sub-profile such as the Kroot Rifle's Pulse Round prints its own Rld).
     * @type {string}
     */
    get activeReload(): string {
        // Access schema field via the typed helper — see reloadLabel comment
        return modeReload(this.activeFiringModeProfile, getReloadField(this));
    }

    /**
     * Get effective reload time accounting for Customised quality.
     * Customised quality halves reload time.
     * @type {string}
     */
    get effectiveReloadTime(): string {
        const baseReload = this.activeReload;

        // Check for Customised quality
        if (!this.effectiveSpecial.has('customised')) {
            return baseReload;
        }

        // Customised halves reload time
        const reloadMap: Record<string, string> = {
            '3-full': '2-full',
            '2-full': 'full',
            'full': 'half',
            'half': 'half', // Already minimum
            'free': 'free',
            '-': '-',
        };

        return reloadMap[baseReload] || baseReload;
    }

    /**
     * Get effective reload time label.
     * @type {string}
     */
    get effectiveReloadLabel(): string {
        const labels: Record<string, string> = {
            '-': '-',
            'free': game.i18n.localize('WH40K.Reload.Free'),
            'half': game.i18n.localize('WH40K.Reload.Half'),
            'full': game.i18n.localize('WH40K.Reload.Full'),
            '2-full': game.i18n.localize('WH40K.Reload.2Full'),
            '3-full': game.i18n.localize('WH40K.Reload.3Full'),
            '4-full': game.i18n.localize('WH40K.Reload.4Full'),
            '5-full': game.i18n.localize('WH40K.Reload.5Full'),
            '6-full': game.i18n.localize('WH40K.Reload.6Full'),
        };
        return labels[this.effectiveReloadTime] ?? this.effectiveReloadTime;
    }

    /**
     * Get the weapon class label.
     * @type {string}
     */
    get classLabel(): string {
        return game.i18n.localize(`WH40K.WeaponClass.${capitalize(this.class)}`);
    }

    /**
     * Get the weapon type label.
     * @type {string}
     */
    get typeLabel(): string {
        return game.i18n.localize(
            `WH40K.WeaponType.${this.type
                .split('-')
                .map((s) => capitalize(s))
                .join('')}`,
        );
    }

    /* -------------------------------------------- */
    /*  Display Properties                          */
    /* -------------------------------------------- */

    /**
     * Get icon class for weapon class.
     * @type {string}
     */
    get classIcon(): string {
        const icons: Record<string, string> = {
            melee: 'fa-sword',
            pistol: 'fa-gun',
            basic: 'fa-crosshairs',
            heavy: 'fa-bullseye',
            thrown: 'fa-hand',
            exotic: 'fa-atom',
        };
        return icons[this.class] ?? 'fa-crosshairs';
    }

    /**
     * Get icon class for weapon type.
     * @type {string}
     */
    get typeIcon(): string {
        const icons: Record<string, string> = {
            'primitive': 'fa-axe',
            'las': 'fa-laser-pointer',
            'solid-projectile': 'fa-crosshairs',
            'bolt': 'fa-meteor',
            'melta': 'fa-fire-flame-curved',
            'plasma': 'fa-sun',
            'flame': 'fa-fire',
            'launcher': 'fa-rocket',
            'explosive': 'fa-bomb',
            'grenade': 'fa-bomb',
            'power': 'fa-bolt-lightning',
            'chain': 'fa-link-slash',
            'shock': 'fa-bolt',
            'force': 'fa-wand-magic-sparkles',
            'exotic': 'fa-alien',
            'xenos': 'fa-alien',
        };
        return icons[this.type] ?? 'fa-crosshairs';
    }

    /** The clip a full load holds: the weapon's clip and its fitted modifications' clip change (#740). A weapon with no clip gains none. */
    get clipCapacity(): number {
        return modifiedClip(this.clip.max, this._modificationModifiers);
    }

    /**
     * Get effective clip max, accounting for loaded ammo's clip modifier.
     * @type {number}
     */
    get effectiveClipMax(): number {
        // A single-use combi secondary shows its own clip (1), not the bolter's.
        if (this.activeModeSingleUse) {
            const mode = this.activeFiringModeProfile;
            return mode !== null && mode.clipMax > 0 ? mode.clipMax : 1;
        }
        const ammoMod = this.loadedAmmo?.clipModifier ?? 0;
        return Math.max(1, this.clipCapacity + ammoMod);
    }

    /** The clip count for display — the active single-use secondary's remaining shots
     *  (#ammo-system), else the shared clip count. */
    get effectiveClipValue(): number {
        return this.activeModeSingleUse ? this.secondaryRemaining : this.clip.value;
    }

    /**
     * Get ammunition percentage for visual display.
     * @type {number}
     */
    get ammoPercentage(): number {
        if (!this.usesAmmo) return 100;
        if (!this.activeModeSingleUse && this.clip.max === 0) return 100;
        return Math.round((this.effectiveClipValue / this.effectiveClipMax) * 100);
    }

    /**
     * Get ammunition status class for styling.
     * @type {string}
     */
    get ammoStatus(): string {
        const pct = this.ammoPercentage;
        if (pct === 0) return 'empty';
        if (pct <= 25) return 'critical';
        if (pct <= 50) return 'low';
        return 'good';
    }

    /**
     * Get jam threshold for ranged weapons.
     * @type {number|null}
     */
    get jamThreshold(): number | null {
        if (this.isMeleeWeapon) return null;

        const qualities = this.effectiveSpecial;
        if (qualities.has('never-jam')) return null;
        if (qualities.has('reliable')) return 100; // Only jams on natural 100
        if (qualities.has('unreliable-2')) return 91; // Jams on 91+
        if (qualities.has('unreliable')) return 96; // Jams on 96+
        if (qualities.has('overheats')) return 91; // Overheats on 91+
        return 96; // Default jam on 96+
    }

    /**
     * Get a compact summary string for compendium/list display.
     * @type {string}
     */
    get compendiumSummary(): string {
        const parts: string[] = [];
        parts.push(this.damageLabel || '-');
        if (this.damage.penetration > 0) parts.push(`Pen ${this.damage.penetration}`);
        if (this.isRangedWeapon && this.rangeLabel !== '-') parts.push(this.rangeLabel);
        return parts.join(' • ');
    }

    /**
     * Get full stat line for display.
     * @type {string}
     */
    get statLine(): string {
        const parts: string[] = [];
        parts.push(`${this.classLabel}`);
        if (this.isRangedWeapon) {
            parts.push(`${this.rangeLabel}`);
            parts.push(`RoF: ${this.rateOfFireLabel}`);
        }
        parts.push(`${this.damageLabel}`);
        parts.push(`Pen: ${this.damage.penetration}`);
        if (this.usesAmmo) parts.push(`Clip: ${this.effectiveClipMax}`);
        return parts.join(' | ');
    }

    /**
     * Get qualities as array of objects with labels and descriptions.
     * @type {Array<{id: string, label: string, description: string, level: number|null}>}
     */
    get qualitiesArray(): Array<{ id: string; baseId: string; label: string; description: string; level: number | null; hasLevel: boolean }> {
        const qualities: Array<{ id: string; baseId: string; label: string; description: string; level: number | null; hasLevel: boolean }> = [];
        for (const qualityId of this.effectiveSpecial) {
            const { baseId, level, formula } = parseQualityLevel(qualityId);

            // Definition (label/description langpack keys + hasLevel) resolves from the
            // weaponQuality compendium via the boot index (#303); null → humanized fallback.
            const definition = CONFIG.wh40k.getQualityDefinition(qualityId);

            const fallbackLabel = qualityId.replace(/-/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
            const name = definition !== null ? game.i18n.localize(definition.label) : fallbackLabel;
            qualities.push({
                id: qualityId,
                baseId: baseId,
                // A dice rating has no numeric `level` slot, so it travels in the label. A numeric
                // level is appended by the templates, so the name drops the book's "(X)" for it
                // (the weapon card read "Snare (X) (1)").
                label: buildQualityLabel(level !== null ? withoutRatingPlaceholder(name) : name, false, null, formula),
                description: definition !== null ? game.i18n.localize(definition.description) : '',
                level: level,
                hasLevel: definition !== null ? definition.hasLevel : false,
            });
        }

        return qualities;
    }

    /**
     * Check if weapon is two-handed.
     * @type {boolean}
     */
    get isTwoHanded(): boolean {
        return this.twoHanded || this.class === 'heavy';
    }

    /**
     * Get hands required string.
     * @type {string}
     */
    get handsLabel(): string {
        return this.isTwoHanded ? game.i18n.localize('WH40K.Weapon.TwoHanded') : game.i18n.localize('WH40K.Weapon.OneHanded');
    }

    /**
     * The chambered ammunition (#ammo-system): the front `clip.magazine` segment
     * mapped to the legacy loaded-ammo shape, or `undefined` when no *special* ammo
     * is chambered (an empty magazine, or a generic/standard front segment with no
     * ammo item — `ammoUuid === ''`). This is the single derivation every legacy
     * `loadedAmmo` consumer reads unchanged (modifiers, qualities, clip modifier).
     * @type {object|undefined}
     */
    get loadedAmmo():
        | {
              uuid: string;
              name: string;
              modifiers: { damage: number; penetration: number; range: number };
              clipModifier: number;
              addedQualities: Set<string>;
              removedQualities: Set<string>;
              attack: number;
              damageType: string;
              damageOverride: { formula: string; bonus: number; penetration: number; none?: boolean } | null;
              fireRateOverride: number | null;
              hitEffect: string;
          }
        | undefined {
        const front = frontSegment(this.clip.magazine);
        if (front === null || front.ammoUuid === '') return undefined;
        const override = front.damageOverride;
        return {
            uuid: front.ammoUuid,
            name: front.ammoName,
            modifiers: { damage: front.modifiers.damage, penetration: front.modifiers.penetration, range: front.modifiers.range },
            clipModifier: front.clipModifier,
            addedQualities: new Set(front.addedQualities),
            removedQualities: new Set(front.removedQualities),
            attack: front.attack ?? 0,
            damageType: front.damageType ?? '',
            damageOverride: override !== undefined && (override.formula !== '' || override.none === true) ? override : null,
            fireRateOverride: front.fireRateOverride ?? null,
            hitEffect: front.hitEffect ?? '',
        };
    }

    /**
     * Check if weapon has loaded (special) ammunition chambered.
     * @type {boolean}
     */
    get hasLoadedAmmo(): boolean {
        return this.loadedAmmo?.uuid !== undefined && this.loadedAmmo.uuid !== '';
    }

    /**
     * Get loaded ammunition display name.
     * @type {string}
     */
    get loadedAmmoLabel(): string {
        if (!this.hasLoadedAmmo) return 'Standard';
        return this.loadedAmmo?.name !== undefined && this.loadedAmmo.name !== '' ? this.loadedAmmo.name : game.i18n.localize('WH40K.Common.Unknown');
    }

    /* -------------------------------------------- */
    /*  Actions                                     */
    /* -------------------------------------------- */

    /**
     * Fire the weapon, consuming ammunition.
     * @param {number} [shots=1]   Number of shots to fire.
     * @returns {Promise<Item>}
     */
    fire(shots = 1): WH40KItem | null | Promise<WH40KItem | undefined> {
        if (!this.usesAmmo) return this.parent;
        const newValue = Math.max(0, this.clip.value - shots);
        // eslint-disable-next-line no-restricted-syntax -- boundary: weapon.update accepts a loose document update payload
        const update: Record<string, unknown> = { 'system.clip.value': newValue };
        if (this.clip.magazine.length > 0) update['system.clip.magazine'] = consumeRounds(this.clip.magazine, shots).magazine;
        return this.parent.update(update);
    }

    /**
     * Mark this weapon as jammed (#411). Persisted on the item so the jam is
     * per-weapon and survives across turns. Called from the firing-resolution
     * path when the rulebook jam trigger fires (rules/weapon-jam.ts).
     * @returns {Promise<Item>}
     */
    async jam(): Promise<WH40KItem | undefined> {
        return this.parent.update({ 'system.jammed': true });
    }

    /**
     * Record that this weapon fired a recharging shot in the given combat round,
     * so it cannot fire again next round (rules/weapon-recharge.ts).
     * @returns {Promise<Item>}
     */
    async markRecharging(combatId: string, round: number): Promise<WH40KItem | undefined> {
        return this.parent.update({ 'system.rechargeMark': { combatId, round } });
    }

    /**
     * Clear a jam (#411 — the Unjam action). Per DH2 RAW the Unjam action is a
     * Full Action + BS test; on success the jam clears but any loaded rounds are
     * lost and the weapon must be reloaded. The action-economy spend + skill
     * test are owned by the action-economy layer (#264) — this method performs
     * only the state mutation it should call once the action resolves.
     *
     * @param {object} [options]
     * @param {boolean} [options.loseAmmo=true]  Empty the clip on clear (DH2 RAW).
     *   Systems whose unjam rules retain the loaded rounds pass `false`.
     * @returns {Promise<Item>}
     */
    async clearJam({ loseAmmo = true }: { loseAmmo?: boolean } = {}): Promise<WH40KItem | undefined> {
        if (loseAmmo && this.usesAmmo) {
            return this.parent.update({ 'system.jammed': false, 'system.clip.value': 0, 'system.clip.magazine': [] });
        }
        return this.parent.update({ 'system.jammed': false });
    }

    /**
     * Mark this weapon broken/destroyed. Persisted on the shared equippable state
     * (`system.state.broken`) — the same flag the critical-damage applier sets and
     * the Repair action clears, so the break is reversible. Called from the
     * firing-resolution path when a `destroyOnCriticalFail` quality fires on an
     * unmodified 00 (rules/weapon-destroy.ts trigger).
     * @returns {Promise<Item>}
     */
    async markBroken(): Promise<WH40KItem | undefined> {
        return this.parent.update({ 'system.state.broken': true });
    }

    /**
     * Select the active firing mode by index (#430). Clamps to a valid mode;
     * no-op for a weapon without modes or when already active. The chosen mode's
     * stats flow through the effective getters into attack, damage, and range.
     * @param {number} index - Firing-mode index
     */
    async setActiveMode(index: number): Promise<WH40KItem | undefined> {
        if (!this.hasFiringModes) return undefined;
        const clamped = Math.min(Math.max(Math.trunc(index), 0), this.modes.length - 1);
        if (clamped === this.activeMode) return undefined;
        return this.parent.update({ 'system.activeMode': clamped });
    }

    /** Advance to the next firing mode, wrapping around (#430). */
    async cycleFiringMode(): Promise<WH40KItem | undefined> {
        if (!this.hasFiringModes) return undefined;
        const next = (this.activeMode + 1) % this.modes.length;
        return this.parent.update({ 'system.activeMode': next });
    }

    /**
     * Reload the weapon using the ReloadActionManager.
     * This method validates action economy and handles Customised quality.
     * @param {object} options - Reload options
     * @param {boolean} options.skipValidation - Skip action economy validation
     * @param {boolean} options.force - Force reload even if already full
     * @returns {Promise<{success: boolean, message: string, actionsSpent: object}>}
     */
    async reload(options: { skipValidation?: boolean; force?: boolean } = {}): Promise<ReloadResult> {
        // Dynamic import to avoid circular dependency
        const { ReloadActionManager } = await import('../../actions/reload-action-manager.ts');
        return ReloadActionManager.reloadWeapon(this.parent, options);
    }

    /**
     * Load ammunition into the weapon.
     * @param {Item} ammoItem - The ammunition item to load
     * @returns {Promise<Item>} - The updated weapon
     */
    async loadAmmo(ammoItem: AmmoItemLike): Promise<WH40KItem | null> {
        if (ammoItem.type !== 'ammunition') {
            ui.notifications.warn(t('WH40K.Warning.InvalidAmmunition'));
            return this.parent;
        }

        const actor: AmmoActorLike | null = (this.parent.actor as AmmoActorLike | null | undefined) ?? null;

        // Eject current ammo first (return remaining rounds to inventory)
        if (this.clip.value > 0 && this.hasLoadedAmmo && actor !== null) {
            await this._returnRoundsToInventory(actor, this.clip.value);
        }

        // Cache ammunition effects into the segment (#ammo-system) via the shared
        // extractor, so the sync effective-stat getters read them without an async lookup.
        const effects = ammoSegmentEffects(ammoItem.system);
        const quantity = ammoItem.system.quantity;
        const effectiveMax = Math.max(1, this.clipCapacity + effects.clipModifier);

        // Deduct rounds from inventory
        const availableQuantity = quantity ?? effectiveMax;
        const roundsToLoad = actor !== null ? Math.min(effectiveMax, availableQuantity) : effectiveMax;
        if (actor !== null && quantity !== undefined) {
            await ammoItem.update({ 'system.quantity': quantity - roundsToLoad });
        }

        // Load as a single-segment magazine (#ammo-system): the whole clip is this
        // one ammo type until fired down / reloaded.
        const segment: MagazineSegment = {
            ammoUuid: ammoItem.uuid,
            ammoName: ammoItem.name,
            count: roundsToLoad,
            ...effects,
        };
        await this.parent.update({
            'system.clip.magazine': [segment],
            'system.clip.value': roundsToLoad,
        });

        ui.notifications.info(
            game.i18n.format('WH40K.Notify.Weapon.AmmoLoaded', { ammo: ammoItem.name, weapon: this.parent.name, rounds: String(roundsToLoad) }),
        );
        return this.parent;
    }

    /**
     * Eject loaded ammunition from the weapon.
     * @returns {Promise<Item>} - The updated weapon
     */
    async ejectAmmo(): Promise<WH40KItem | null> {
        if (!this.hasLoadedAmmo) {
            ui.notifications.warn(t('WH40K.Warning.NoAmmunitionLoaded'));
            return this.parent;
        }

        // Return remaining rounds to inventory
        const actor: AmmoActorLike | null = (this.parent.actor as AmmoActorLike | null | undefined) ?? null;
        if (this.clip.value > 0 && actor !== null) {
            await this._returnRoundsToInventory(actor, this.clip.value);
        }

        await this.parent.update({
            'system.clip.magazine': [],
            'system.clip.value': 0,
        });

        ui.notifications.info(game.i18n.format('WH40K.Notify.Weapon.AmmoEjected', { weapon: this.parent.name }));
        return this.parent;
    }

    /**
     * Build an ordered magazine from a sequence of `{ammoUuid, count}` segments —
     * the mixed-clip loadout (#ammo-system). The rounds fire front-first in the
     * given order, each using its own ammo profile. Returns any currently-loaded
     * special rounds to inventory first, then deducts each requested ammo type
     * from the owning actor's inventory (clamped to availability and the clip's
     * base max), and writes the resulting ordered magazine. Unresolvable / empty
     * segments are skipped.
     * @param {ReadonlyArray<{ammoUuid: string, count: number}>} segments - Ordered load
     * @returns {Promise<Item|null>}
     */
    async buildClip(segments: ReadonlyArray<{ ammoUuid: string; count: number }>): Promise<WH40KItem | null> {
        const actor: AmmoActorLike | null = (this.parent.actor as AmmoActorLike | null | undefined) ?? null;

        // Return the currently-chambered special rounds to inventory first.
        if (this.clip.value > 0 && this.hasLoadedAmmo && actor !== null) {
            await this._returnRoundsToInventory(actor, this.clip.value);
        }

        const max = this.clipCapacity;
        const magazine: MagazineSegment[] = [];
        let loaded = 0;
        for (const { ammoUuid, count } of segments) {
            if (count <= 0 || loaded >= max) continue;
            // eslint-disable-next-line no-restricted-syntax -- boundary: actor.items members are Foundry Items; narrow to the ammo shape we read
            const ammoItem = actor?.items.find((i) => (i as unknown as { uuid: string }).uuid === ammoUuid) as AmmoItemLike | undefined;
            if (ammoItem?.type !== 'ammunition') continue;
            const quantity = ammoItem.system.quantity;
            const available = quantity ?? count;
            const take = Math.min(count, max - loaded, available);
            if (take <= 0) continue;
            if (actor !== null && quantity !== undefined) {
                // eslint-disable-next-line no-await-in-loop -- sequential: parallel inventory writes to distinct ammo items still must not race the shared clamp accounting
                await ammoItem.update({ 'system.quantity': available - take });
            }
            magazine.push({
                ammoUuid,
                ammoName: ammoItem.name,
                count: take,
                ...ammoSegmentEffects(ammoItem.system),
            });
            loaded += take;
        }

        await this.parent.update({ 'system.clip.magazine': magazine, 'system.clip.value': magazineTotal(magazine) });
        return this.parent;
    }

    /**
     * Return remaining rounds to the actor's inventory.
     * Finds the ammo item by UUID, then by name as fallback.
     * @param {Actor} actor - The owning actor
     * @param {number} rounds - Number of rounds to return
     * @returns {Promise<void>}
     * @private
     */
    async _returnRoundsToInventory(actor: AmmoActorLike, rounds: number): Promise<void> {
        const loaded = this.loadedAmmo;
        if (rounds <= 0 || loaded === undefined || loaded.uuid === '') return;

        // Try to find the ammo item by UUID first, then fall back to name+type.
        const ammoItem = actor.items.find((i) => i.uuid === loaded.uuid) ?? actor.items.find((i) => i.type === 'ammunition' && i.name === loaded.name);

        if (ammoItem) {
            await ammoItem.update({ 'system.quantity': ammoItem.system.quantity + rounds });
        } else {
            // Last resort: create a new ammo item with the returned rounds
            try {
                const sourceItem = (await fromUuid(loaded.uuid)) as SourceItemLike | null;
                if (sourceItem) {
                    const itemData = sourceItem.toObject();
                    itemData.system.quantity = rounds;
                    await actor.createEmbeddedDocuments('Item', [itemData]);
                }
            } catch {
                console.warn(`wh40k-rpg | Could not return ${rounds} rounds of ${loaded.name} to inventory`);
            }
        }
    }
}
