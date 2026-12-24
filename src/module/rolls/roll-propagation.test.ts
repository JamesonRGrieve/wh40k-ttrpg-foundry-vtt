import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyChosenQualityEffects, bridgeWeaponQualities, selectableQualityIds, toggleQualityChoice, updateAttackSpecials } from '../rules/attack-specials.ts';
import type { DamageProfileContext, DamageProfileProvenance, ResolvedDamageProfile } from '../rules/damage-profile.ts';
import type { DynamicModifierItemLike } from '../rules/dynamic-modifiers.ts';
import { applyModeQualities, type WeaponFiringMode } from '../rules/weapon-modes.ts';
import { modifiedQualities } from '../rules/weapon-modification.ts';
import { collectWeaponQualityDieOps } from '../rules/weapon-quality-effects.ts';
import { chosenQualityEffects, setWeaponQualityPayloadsForTesting } from '../rules/weapon-quality-payloads.ts';
import { hookScale, makeDynamicHook } from '../testing/dynamic-modifier-hook.ts';
import { installFindSplice, uninstallFindSplice } from '../testing/find-splice.ts';
import { packCollection } from '../testing/pack-metadata.ts';
import { type AttackDataLike, Hit } from './damage-data.ts';
import type { ModifierSourcesShape } from './passive-modifiers.ts';
import { PsychicRollData, RollData, WeaponRollData } from './roll-data.ts';

// The ammo and weapon-mod to-hit calculators walk a fully-populated weapon and
// are not under test; the attack-special / weapon-quality calculator IS, so it
// stays real.
vi.mock('../rules/ammo.ts', async (orig) => ({ ...(await orig<object>()), calculateAmmoAttackBonuses: vi.fn() }));
vi.mock('../rules/weapon-modifiers.ts', async (orig) => ({ ...(await orig<object>()), calculateWeaponModifiersAttackBonuses: vi.fn() }));

/**
 * End-to-end propagation of equipment / talent / weapon-quality effects onto a
 * committed roll, through the three sanctioned paths:
 *
 * - Path A — an item's static `modifiers.combat.*`, recorded by `creature.ts` in
 *   `system.modifierSources.combat` and added by the roll / hit.
 * - Path B — roll-time collectors: weapon qualities (`weapon-quality-effects`),
 *   the qualities' data-driven die operations, and dynamic `scale` hooks.
 * - The ±60 aggregate cap and the per-component provenance on the committed roll.
 *
 * Each case runs under two game lines: the plumbing is system-generic, and a
 * DH2-only assumption would surface as a failure on the other line.
 */

const SYSTEMS = ['dh2', 'rt'] as const;

/* -------------------------------------------------------------------------- */
/*  Deterministic dice                                                         */
/* -------------------------------------------------------------------------- */

interface DieResult {
    result: number;
    active: boolean;
    discarded: boolean;
}

/** Scripted d10 results, consumed in order by every die the stub rolls. */
const dieQueue: number[] = [];

/** Stand-in for `foundry.dice.terms.Die`: rolls from {@link dieQueue} and honours `khN`. */
class StubDie {
    modifiers: string[] = [];
    results: DieResult[] = [];
    constructor(public number: number) {}

    roll(): number {
        const rolled = Array.from({ length: this.number }, () => dieQueue.shift() ?? 1);
        const keepModifier = this.modifiers.find((modifier) => modifier.startsWith('kh'));
        const keep = keepModifier === undefined ? rolled.length : Number(keepModifier.slice(2));
        const kept = new Set(
            rolled
                .map((value, index) => ({ value, index }))
                .sort((a, b) => b.value - a.value)
                .slice(0, keep)
                .map((entry) => entry.index),
        );
        this.results = rolled.map((result, index) => ({ result, active: kept.has(index), discarded: !kept.has(index) }));
        return this.results.filter((r) => r.active).reduce((sum, r) => sum + r.result, 0);
    }
}

/** Stand-in for Foundry's `Roll`: `NdX` dice terms and signed integers, nothing else. */
class StubRoll {
    readonly terms: Array<StubDie | number> = [];
    readonly #signs: number[] = [];
    total: number | null = null;

    constructor(formula: string) {
        for (const match of formula.replace(/\s+/g, '').matchAll(/([+-]?)([^+-]+)/g)) {
            const [, sign = '', body = ''] = match;
            const dice = /^(\d*)d\d+$/.exec(body);
            this.terms.push(dice === null ? Number(body) : new StubDie(Number(dice[1] === '' ? 1 : dice[1])));
            this.#signs.push(sign === '-' ? -1 : 1);
        }
    }

    async evaluate(): Promise<this> {
        this.total = this.terms.reduce<number>((sum, term, index) => sum + (this.#signs[index] ?? 1) * (term instanceof StubDie ? term.roll() : term), 0);
        return Promise.resolve(this);
    }
}

/* -------------------------------------------------------------------------- */
/*  Actor / weapon stand-ins                                                   */
/* -------------------------------------------------------------------------- */

/** A Path A provenance entry, as `creature.ts _applyItemModifiers` records it. */
function passive(name: string, value: number): { name: string; type: string; value: number } {
    return { name, type: 'talent', value };
}

type HitActor = AttackDataLike['rollData']['sourceActor'];
/** The hit pipeline's action item, plus the embedded items the quality checks walk. */
type HitWeapon = NonNullable<AttackDataLike['rollData']['weapon']> & { name: string; items: object[] };

/** The acting actor's read-surface for both the to-hit and the damage paths. */
/** The attacker as a roll reads it: the hit surface plus the fatigue time check every roll makes at commit (#772). */
type RollActor = HitActor & { isTaskSlowedByFatigue: (characteristicKey: string) => boolean };

function actor(gameSystem: string, modifierSources: ModifierSourcesShape = {}, items: DynamicModifierItemLike[] = []): RollActor {
    return {
        items,
        system: { gameSystem, modifierSources },
        getCharacteristicFuzzy: (key: string) => ({ bonus: key === 'Strength' ? 4 : 3, effectiveBonus: key === 'Strength' ? 4 : 3 }),
        hasTalent: () => false,
        hasTalentFuzzyWords: () => false,
        isTaskSlowedByFatigue: () => false,
    };
}

/** A weapon carrying its qualities the way compendium weapons do: identifiers in `effectiveSpecial`, no embedded items. */
function weapon(
    opts: { qualities?: string[]; ranged?: boolean; damage?: string; penetration?: number; items?: object[]; addsStrengthBonus?: boolean } = {},
): HitWeapon {
    const ranged = opts.ranged ?? true;
    return {
        name: 'Test Weapon',
        system: {
            effectiveSpecial: new Set(opts.qualities ?? []),
            effectiveDamageFormula: opts.damage ?? '1d10',
            effectivePenetration: opts.penetration ?? 0,
            // WeaponData's rule (#744): melee adds SB; a thrown weapon passes it explicitly.
            addsStrengthBonus: opts.addsStrengthBonus ?? !ranged,
        },
        items: opts.items ?? [],
        isRanged: ranged,
        isMelee: !ranged,
    };
}

/** A weapon roll with only the fields the to-hit assembly reads (bypasses the config-heavy constructor). */
function weaponRoll(sourceActor: HitActor, weaponItem: HitWeapon, action = 'Standard Attack', modifiers: Record<string, number> = {}): WeaponRollData {
    // eslint-disable-next-line no-restricted-syntax -- test: bypass the WH40K-config constructor to exercise the assembly / commit methods
    const rd = Object.create(WeaponRollData.prototype) as WeaponRollData;
    Object.assign(rd, {
        sourceActor,
        targetActor: null,
        weapon: weaponItem,
        action,
        modifiers: { difficulty: 0, modifier: 0, aim: 0, ...modifiers },
        specialModifiers: {},
        weaponModifiers: {},
        dynamicAttackModifiers: {},
        expandedBuckets: {},
        modifierSources: [],
        attackSpecials: [],
        selectedQualities: [],
        chosenQualities: [],
        rangeBracket: '',
        rangeBonus: 0,
        rangeName: '',
    });
    return rd;
}

/** Quality mechanics as the weaponQuality compendium docs author them. */
function seedQualityMechanics(): void {
    setWeaponQualityPayloadsForTesting({
        'accurate': { type: 'attack', aimBonus: 10 },
        'twin-linked': { type: 'attack', attackBonus: 20, bonusHitOnTwoDoS: true },
        'tearing': { type: 'damage', dieOps: [{ op: 'keepHighest', phase: 'preEvaluate', extraDice: 1, modifierKey: 'tearing' }] },
        'proven-x': { type: 'damage', dieOps: [{ op: 'floor', phase: 'postEvaluate', usesLevel: true, modifierKey: 'proven' }] },
        'primitive-x': { type: 'damage', dieOps: [{ op: 'cap', phase: 'postEvaluate', usesLevel: true, modifierKey: 'primitive' }] },
        // The per-attack firing option: content marks it selectable, nothing in src/ names it.
        'maximal': { type: 'damage', selectable: true, maximalDamageDice: '1d10', maximalPenetrationBonus: 2, triggersRecharge: true },
    });
}

beforeEach(() => {
    dieQueue.length = 0;
    seedQualityMechanics();
    vi.stubGlobal('Roll', StubRoll);
    vi.stubGlobal('foundry', { dice: { terms: { Die: StubDie } } });
    vi.stubGlobal('game', { i18n: { localize: (key: string) => key }, wh40k: { log: () => undefined } });
});

afterEach(() => {
    vi.unstubAllGlobals();
    setWeaponQualityPayloadsForTesting({});
});

/* -------------------------------------------------------------------------- */
/*  To-hit                                                                     */
/* -------------------------------------------------------------------------- */

describe.each(SYSTEMS)('to-hit propagation onto the committed roll (%s)', (gameSystem) => {
    it('Path A: a talent / gear combat.attack modifier lands on the committed target with its own provenance row', async () => {
        const sources: ModifierSourcesShape = { combat: { attack: [passive('Battle Drill', 10), passive('Red-Dot Sight', 5)] } };
        const rd = weaponRoll(actor(gameSystem, sources), weapon(), 'Standard Attack', { difficulty: 10 });
        rd.baseTarget = 40;
        await rd.finalize();

        expect(rd.modifiers['Battle Drill']).toBe(10);
        expect(rd.modifiers['Red-Dot Sight']).toBe(5);
        expect(rd.modifierTotal).toBe(25);
        expect(rd.modifiedTarget).toBe(65);
        // Not lumped: each source is its own component on the card.
        expect(rd.modifierSources.map((c) => [c.key, c.value])).toEqual([
            ['difficulty', 10],
            ['Battle Drill', 10],
            ['Red-Dot Sight', 5],
        ]);
    });

    it('Path A: the same to-hit modifier also reaches a psychic attack', async () => {
        // eslint-disable-next-line no-restricted-syntax -- test: bypass the WH40K-config constructor to exercise finalize()
        const rd = Object.create(PsychicRollData.prototype) as PsychicRollData;
        Object.assign(rd, {
            sourceActor: actor(gameSystem, { combat: { attack: [passive('Battle Drill', 10)] } }),
            targetActor: null,
            power: { name: 'Smite', system: {}, items: [], isRanged: true, isMelee: false },
            action: '',
            modifiers: { difficulty: 0, modifier: 0 },
            specialModifiers: {},
            dynamicAttackModifiers: {},
            expandedBuckets: {},
            modifierSources: [],
            attackSpecials: [],
            rangeBracket: '',
        });
        await rd.finalize();

        expect(rd.modifierTotal).toBe(10);
        expect(rd.modifierSources).toEqual([expect.objectContaining({ key: 'Battle Drill', value: 10 })]);
    });

    // Regression: Twin-Linked lived twice — a hardcoded +20 on embedded attack-special
    // items in every mode, and a quality-set copy limited to single shots. A pack
    // weapon (quality only in `effectiveSpecial`) lost the bonus on any burst.
    it.each(['Standard Attack', 'Semi-Auto Burst', 'Full Auto Burst'])('Twin-Linked gives its +20 when fired as %s', (action) => {
        const rd = weaponRoll(actor(gameSystem), weapon({ qualities: ['twin-linked'] }), action);
        expect(rd.assembleFinalModifiers()['Twin-Linked']).toBe(20);
    });

    it('Accurate adds its aim bonus only while aiming', () => {
        const aiming = weaponRoll(actor(gameSystem), weapon({ qualities: ['accurate'] }), 'Standard Attack', { aim: 10 });
        expect(aiming.assembleFinalModifiers()['Accurate']).toBe(10);

        const notAiming = weaponRoll(actor(gameSystem), weapon({ qualities: ['accurate'] }));
        expect(notAiming.assembleFinalModifiers()).not.toHaveProperty('Accurate');
    });

    it('a quality carried both in the set and as a legacy embedded item counts once', () => {
        const embedded = { name: 'Accurate', isAttackSpecial: true, system: { state: { equipped: true } } };
        const rd = weaponRoll(actor(gameSystem), weapon({ qualities: ['accurate'], items: [embedded] }), 'Standard Attack', { aim: 10 });
        const assembled = rd.assembleFinalModifiers();
        const accurateTotal = Object.entries(assembled)
            .filter(([key]) => key.toLowerCase() === 'accurate')
            .reduce((sum, [, value]) => sum + value, 0);
        expect(accurateTotal).toBe(10);
    });

    it('the ±60 cap clamps the committed total, records the raw sum, and keeps every component', async () => {
        const sources: ModifierSourcesShape = { combat: { attack: [passive('Battle Drill', 30)] } };
        const rd = weaponRoll(actor(gameSystem, sources), weapon({ qualities: ['twin-linked'] }), 'Standard Attack', { difficulty: 20, aim: 10 });
        rd.baseTarget = 30;
        await rd.finalize();

        // 20 difficulty + 10 aim + 30 talent + 20 Twin-Linked = 80 raw.
        expect(rd.rawModifierTotal).toBe(80);
        expect(rd.modifierTotal).toBe(60);
        expect(rd.modifierCapFired).toBe(true);
        expect(rd.modifiedTarget).toBe(90);
        expect(rd.modifierSources.reduce((sum, c) => sum + c.value, 0)).toBe(80);
        expect(rd.modifierSources.map((c) => c.key)).toEqual(expect.arrayContaining(['difficulty', 'aim', 'Battle Drill', 'Twin-Linked']));
    });

    it('the negative cap fires symmetrically', async () => {
        const rd = weaponRoll(actor(gameSystem), weapon(), 'Standard Attack', { difficulty: -60, modifier: -15 });
        rd.baseTarget = 50;
        await rd.finalize();

        expect(rd.rawModifierTotal).toBe(-75);
        expect(rd.modifierTotal).toBe(-60);
        expect(rd.modifierCapFired).toBe(true);
    });

    it('the displayed aggregate target equals the committed target (one SSOT)', async () => {
        const sources: ModifierSourcesShape = { combat: { attack: [passive('Battle Drill', 10)] } };
        const rd = weaponRoll(actor(gameSystem, sources), weapon({ qualities: ['twin-linked'] }), 'Standard Attack', { difficulty: 10 });
        rd.baseTarget = 35;
        const displayed = rd.baseTarget + Object.values(rd.assembleFinalModifiers()).reduce((a, b) => a + b, 0);
        await rd.finalize();
        expect(rd.modifiedTarget).toBe(displayed);
    });
});

/* -------------------------------------------------------------------------- */
/*  Damage / penetration                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The roll's attack specials as `updateAttackSpecials` leaves them: any legacy
 * embedded specials first, then the weapon's own quality set bridged in (a
 * selectable quality only when `chosen`). Levels are numeric on the hit's surface.
 */
function rollSpecials(weaponItem: HitWeapon, embedded: readonly string[] = [], chosen: readonly string[] = []): { name: string; level?: number }[] {
    const specials: Parameters<typeof bridgeWeaponQualities>[0] = embedded.map((name) => ({ name }));
    bridgeWeaponQualities(specials, weaponItem.system.effectiveSpecial, new Set(chosen));
    return specials.map((s) => (typeof s.level === 'number' ? { name: s.name, level: s.level } : { name: s.name }));
}

/** An attack against a hit, with only what `Hit.createHit` reads. */
function attack(
    sourceActor: HitActor,
    weaponItem: HitWeapon,
    opts: { dos?: number; specials?: string[]; chosen?: string[]; action?: string; distance?: number } = {},
): AttackDataLike {
    const specials = rollSpecials(weaponItem, opts.specials, opts.chosen);
    return {
        rollData: {
            weapon: weaponItem,
            sourceActor,
            targetActor: null,
            roll: { total: 15 },
            isCalledShot: true,
            calledShotLocation: 'Body',
            action: opts.action ?? 'Standard Attack',
            rangeName: '',
            distance: opts.distance,
            rangeBracket: '',
            modifiers: {},
            attackSpecials: specials,
            dos: opts.dos ?? 1,
            eyeOfVengeance: false,
            hasAttackSpecial: (name: string) => specials.some((s) => s.name === name),
            getAttackSpecial: (name: string) => ({ level: specials.find((s) => s.name === name)?.level ?? 0 }),
            addAttackQualities: (qualityIds: readonly string[]) => {
                bridgeWeaponQualities(specials, qualityIds, new Set());
            },
        },
    };
}

describe('collectWeaponQualityDieOps — die operations come from the bridged attack specials', () => {
    it('resolves Tearing / Proven (X) / Primitive (X) from a pack weapon’s quality ids, with the (X) level', () => {
        const ops = collectWeaponQualityDieOps(rollSpecials(weapon({ qualities: ['tearing', 'proven-3', 'primitive-7', 'reliable'] })));
        expect(ops.map((op) => [op.op, op.extraDice, op.threshold, op.modifierKey])).toEqual([
            ['keepHighest', 1, 0, 'tearing'],
            ['floor', 0, 3, 'proven'],
            ['cap', 0, 7, 'primitive'],
        ]);
    });

    it('collects a quality present both as an embedded attack special and in the set only once', () => {
        expect(collectWeaponQualityDieOps(rollSpecials(weapon({ qualities: ['tearing'] }), ['Tearing']))).toHaveLength(1);
    });
});

describe.each(SYSTEMS)('damage / penetration propagation onto a hit (%s)', (gameSystem) => {
    // Regression: die operations are collected from `rollData.attackSpecials`, which
    // compendium weapons never populated until their `effectiveSpecial` ids were
    // bridged in, so Tearing / Proven / Primitive never touched their damage.
    it('Tearing rolls an extra die and keeps the highest', async () => {
        dieQueue.push(2, 7);
        const hit = await Hit.createHit(attack(actor(gameSystem), weapon({ ranged: false, qualities: ['tearing'] })), 1);
        // 7 (kept) + Strength Bonus 4 for a melee weapon.
        expect(hit.damage).toBe(7);
        expect(hit.totalDamage).toBe(11);
    });

    // #744: the weapon's own rule decides SB, so a thrown knife adds it and a grenade or a firearm doesn't.
    it("adds the wielder's Strength Bonus to a thrown weapon's damage, but not to a grenade's or a firearm's", async () => {
        dieQueue.push(5, 5, 5);
        const knife = await Hit.createHit(attack(actor(gameSystem), weapon({ ranged: true, addsStrengthBonus: true })), 1);
        expect(knife.modifiers['strength bonus']).toBe(4);
        expect(knife.totalDamage).toBe(9);

        const grenade = await Hit.createHit(attack(actor(gameSystem), weapon({ ranged: true, addsStrengthBonus: false })), 1);
        expect(grenade.modifiers['strength bonus']).toBeUndefined();
        expect(grenade.totalDamage).toBe(5);

        const rifle = await Hit.createHit(attack(actor(gameSystem), weapon()), 1);
        expect(rifle.modifiers['strength bonus']).toBeUndefined();
        expect(rifle.totalDamage).toBe(5);
    });

    it('Proven (3) raises a low damage die to 3, as a sourced modifier', async () => {
        dieQueue.push(1);
        const hit = await Hit.createHit(attack(actor(gameSystem), weapon({ qualities: ['proven-3'], damage: '1d10+2' })), 1);
        expect(hit.damage).toBe(3);
        expect(hit.modifiers['proven']).toBe(2);
        expect(hit.totalDamage).toBe(5);
    });

    it('Primitive (7) caps a high damage die at 7', async () => {
        dieQueue.push(9);
        const hit = await Hit.createHit(attack(actor(gameSystem), weapon({ qualities: ['primitive-7'] })), 1);
        expect(hit.modifiers['primitive']).toBe(-2);
        expect(hit.totalDamage).toBe(7);
    });

    it('Razor Sharp doubles penetration at 2+ DoS and not below', async () => {
        const sharp = weapon({ ranged: false, qualities: ['razor-sharp'], penetration: 3 });
        expect((await Hit.createHit(attack(actor(gameSystem), sharp, { dos: 2 }), 1)).totalPenetration).toBe(6);
        expect((await Hit.createHit(attack(actor(gameSystem), sharp, { dos: 1 }), 1)).totalPenetration).toBe(3);
    });

    // Regression: a legacy embedded Lance item ALSO fired an inline `pen × DoS`
    // branch whose 'lance' key then suppressed the collector — Pen × (DoS + 1).
    it('Lance multiplies penetration by DoS exactly once, even with a legacy embedded Lance item', async () => {
        const lanceItem = { name: 'Lance', isAttackSpecial: true, system: { state: { equipped: true } } };
        const lance = weapon({ ranged: false, qualities: ['lance'], penetration: 5, items: [lanceItem] });
        const hit = await Hit.createHit(attack(actor(gameSystem), lance, { dos: 3, specials: ['Lance'] }), 1);
        expect(hit.totalPenetration).toBe(15);
    });

    it('Path A: talent combat.damage / combat.penetration land on the hit, each named by its source', async () => {
        dieQueue.push(5);
        const sources: ModifierSourcesShape = { combat: { damage: [passive('Mighty Grip', 2)], penetration: [passive('Armour-Piercing Drill', 1)] } };
        const hit = await Hit.createHit(attack(actor(gameSystem, sources), weapon({ penetration: 2 })), 1);

        expect(hit.modifiers['mighty grip']).toBe(2);
        expect(hit.totalDamage).toBe(7);
        expect(hit.penetrationModifiers['armour-piercing drill']).toBe(1);
        expect(hit.totalPenetration).toBe(3);
    });

    it('a dynamic hook scaled by the strength bonus is evaluated against the live actor (Crushing Blow shape)', async () => {
        dieQueue.push(5);
        const crushing = {
            name: 'Crushing Blow',
            system: {
                modifiers: { dynamicModifiers: [makeDynamicHook({ condition: 'melee', scale: hookScale({ source: 'ws', factor: 0.5, round: 'up' }) })] },
            },
        };
        const hit = await Hit.createHit(attack(actor(gameSystem, {}, [crushing]), weapon({ ranged: false })), 1);
        // WSB 3 → ceil(1.5) = 2 on top of 5 + SB 4.
        expect(hit.modifiers['crushing blow']).toBe(2);
        expect(hit.totalDamage).toBe(11);
    });

    // Regression: `createHit` ran the dynamic pass BEFORE `_calculatePenetration`, so a
    // penetration hook scaled off (or multiplying) the weapon's penetration read 0.
    it('a penetration hook scaled by the weapon’s penetration reads the resolved value', async () => {
        const piercing = {
            name: 'Piercing Rounds',
            system: {
                modifiers: {
                    dynamicModifiers: [makeDynamicHook({ target: 'penetration', scale: hookScale({ source: 'penetration', factor: 1, round: 'none' }) })],
                },
            },
        };
        const hit = await Hit.createHit(attack(actor(gameSystem, {}, [piercing]), weapon({ penetration: 4 })), 1);
        expect(hit.penetrationModifiers['piercing rounds']).toBe(4);
        expect(hit.totalPenetration).toBe(8);
    });

    it('a multiply-mode penetration hook doubles the resolved penetration (Melta pen×2 shape)', async () => {
        const melta = {
            name: 'Melta Charge',
            system: { modifiers: { dynamicModifiers: [makeDynamicHook({ target: 'penetration', mode: 'multiply', value: 2 })] } },
        };
        const hit = await Hit.createHit(attack(actor(gameSystem, {}, [melta]), weapon({ penetration: 6 })), 1);
        expect(hit.totalPenetration).toBe(12);
    });
});

/* -------------------------------------------------------------------------- */
/*  Damage resolved at attack time (#608)                                      */
/* -------------------------------------------------------------------------- */

/** A resolved profile with neutral defaults. */
function resolvedProfile(provenance: DamageProfileProvenance, overrides: Partial<Omit<ResolvedDamageProfile, 'provenance'>> = {}): ResolvedDamageProfile {
    return { formula: '1d10', type: 'energy', penetration: 0, qualities: [], addsStrengthBonus: false, provenance, ...overrides };
}

/** A weapon whose damage the attack resolves (#608), the way `WeaponData.resolveContextualDamage` answers. */
function contextualWeapon(resolve: (context: DamageProfileContext) => ResolvedDamageProfile | null, opts: { tableUuid?: string } = {}): HitWeapon {
    const base = weapon({ damage: '' });
    return {
        ...base,
        system: {
            ...base.system,
            effectiveDamageFormula: '',
            damage: { type: 'impact' },
            resolveContextualDamage: resolve,
            damageTableUuid: opts.tableUuid ?? '',
        },
    };
}

const BAND_TWO = { kind: 'band', index: 2, count: 3, minRange: 15, maxRange: 50, distance: 30 } as const;

describe.each(SYSTEMS)('a contextual damage profile on the hit (%s)', (gameSystem) => {
    beforeEach(() => {
        vi.stubGlobal('game', {
            i18n: {
                localize: (key: string) => key,
                format: (key: string, data: Record<string, string>) => `${key} ${JSON.stringify(data)}`,
                has: (key: string) => key.startsWith('WH40K.WeaponQuality.'),
            },
            wh40k: { log: () => undefined },
        });
    });

    it('rolls the band the measured distance picked, with its penetration, type, qualities and provenance', async () => {
        const seen: number[] = [];
        const beamer = contextualWeapon((context) => {
            seen.push(context.distance);
            return resolvedProfile(BAND_TWO, { formula: '3d10+9', penetration: 8, qualities: ['felling-1'] });
        });
        dieQueue.push(2, 3, 4);
        const hit = await Hit.createHit(attack(actor(gameSystem), beamer, { distance: 30 }), 1);

        expect(seen).toEqual([30]);
        expect(hit.damage).toBe(18);
        expect(hit.totalDamage).toBe(18);
        expect(hit.totalPenetration).toBe(8);
        expect(hit.damageType).toBe('energy');
        expect(hit.profileLabel).toContain('WH40K.Chat.Damage.ProfileBandUpTo');
        // #693: the tooltip names the weapon and its band rule, then every component the band sets.
        expect(JSON.parse(hit.profileTooltip)).toEqual({
            title: `WH40K.Chat.Damage.ProfileTooltipTitle ${JSON.stringify({ weapon: 'Test Weapon', rule: hit.profileLabel })}`,
            sources: [
                { name: 'WH40K.Chat.Damage.Formula', value: 0, display: '3d10+9' },
                { name: 'WH40K.Chat.Damage.ProfileType', value: 0, display: 'energy' },
                { name: 'WH40K.Chat.Damage.ProfilePenetration', value: 8 },
                { name: 'WH40K.Chat.Damage.ProfileQuality', value: 0, display: 'WH40K.WeaponQuality.Felling' },
            ],
        });
        expect(hit.effects.map((e) => e.name)).toContain('Felling');
    });

    it('a weapon with its own fixed profile records no provenance', async () => {
        dieQueue.push(6);
        const hit = await Hit.createHit(attack(actor(gameSystem), weapon({ damage: '1d10' })), 1);
        expect(hit.profile).toBeNull();
        expect(hit.profileLabel).toBe('');
        expect(hit.totalDamage).toBe(6);
    });

    it('a profile with no dice deals nothing: no roll, no talent bonus, no penetration', async () => {
        const sources: ModifierSourcesShape = { combat: { damage: [passive('Mighty Grip', 2)], penetration: [passive('Armour-Piercing Drill', 1)] } };
        const beamer = contextualWeapon(() => resolvedProfile({ kind: 'out-of-band', distance: 500 }, { formula: '' }));
        const hit = await Hit.createHit(attack(actor(gameSystem, sources), beamer, { distance: 500 }), 1);

        expect(hit.damageRoll).toBeUndefined();
        expect(hit.totalDamage).toBe(0);
        expect(hit.modifiers).toEqual({});
        expect(hit.totalPenetration).toBe(0);
        expect(hit.profileLabel).toContain('WH40K.Chat.Damage.ProfileOutOfBand');
    });

    it('a borrowed melee profile adds the wielder’s Strength Bonus to a ranged attack', async () => {
        const grapple = contextualWeapon(() =>
            resolvedProfile({ kind: 'wielder-melee', weaponName: 'Bloodfist' }, { formula: '2d10', type: 'impact', penetration: 6, addsStrengthBonus: true }),
        );
        dieQueue.push(3, 4);
        const hit = await Hit.createHit(attack(actor(gameSystem), grapple), 1);

        expect(hit.damage).toBe(7);
        expect(hit.modifiers['strength bonus']).toBe(4);
        expect(hit.totalDamage).toBe(11);
        expect(hit.totalPenetration).toBe(6);
        expect(hit.profileLabel).toContain('Bloodfist');
    });

    it('a missing mount deals nothing and says so', async () => {
        const sentry = contextualWeapon(() => resolvedProfile({ kind: 'no-borrowed', from: 'mount' }, { formula: '' }));
        const hit = await Hit.createHit(attack(actor(gameSystem), sentry), 1);
        expect(hit.totalDamage).toBe(0);
        expect(hit.profileLabel).toContain('WH40K.Chat.Damage.ProfileNoMount');
    });

    describe('table damage', () => {
        const TABLE_UUID = 'Compendium.wh40k-rpg.dh1-sample-rolltables.RollTable.15df0cf72c366222';
        const discharge = {
            name: 'Discharge',
            formula: '1d100',
            results: [
                { range: [1, 20], text: '<p>The engine fails to operate.</p>' },
                { range: [21, 100], text: '<p>Warp-lightning.</p>', flags: { 'wh40k-rpg': { damageProfile: { formula: '3d10', bonus: 10, type: 'energy' } } } },
            ],
        };

        /** The weapon answers the draw the way `WeaponData` does: the row's profile, or no dice. */
        const psyEngine = contextualWeapon(
            (context) => {
                const draw = context.tableDraw;
                if (draw === null) return null;
                const provenance = { kind: 'table', tableName: draw.tableName, total: draw.total, text: draw.row.text } as const;
                return resolvedProfile(provenance, { formula: draw.row.profile === null ? '' : `${draw.row.profile.formula}+${draw.row.profile.bonus}` });
            },
            { tableUuid: TABLE_UUID },
        );

        it('draws the table, rolls the result’s damage and shows its text as an effect', async () => {
            const loaded: string[] = [];
            vi.stubGlobal('fromUuid', async (uuid: string) => {
                loaded.push(uuid);
                return Promise.resolve(discharge);
            });
            dieQueue.push(55, 1, 2, 3);
            const hit = await Hit.createHit(attack(actor(gameSystem), psyEngine), 1);

            expect(loaded).toEqual([TABLE_UUID]);
            expect(hit.totalDamage).toBe(16);
            expect(hit.profileLabel).toContain('WH40K.Chat.Damage.ProfileTable');
            expect(hit.effects).toContainEqual({ name: 'Discharge', effect: 'Warp-lightning.' });
        });

        it('a result with no damage profile deals nothing but still shows its effect', async () => {
            vi.stubGlobal('fromUuid', async () => Promise.resolve(discharge));
            dieQueue.push(12);
            const hit = await Hit.createHit(attack(actor(gameSystem), psyEngine), 1);
            expect(hit.totalDamage).toBe(0);
            expect(hit.effects).toContainEqual({ name: 'Discharge', effect: 'The engine fails to operate.' });
        });

        it('a table that cannot be loaded deals nothing and says so', async () => {
            vi.stubGlobal('fromUuid', async () => Promise.resolve(null));
            const hit = await Hit.createHit(attack(actor(gameSystem), psyEngine), 1);
            expect(hit.totalDamage).toBe(0);
            expect(hit.profileLabel).toContain('WH40K.Chat.Damage.ProfileTableMissing');
        });
    });
});

describe('WeaponRollData.bridgeContextualDamageQualities (#608)', () => {
    it('adds the resolved band’s qualities to the attack so its area template sees them', () => {
        const contexts: DamageProfileContext[] = [];
        const beamer = contextualWeapon((context) => {
            contexts.push(context);
            return resolvedProfile(BAND_TWO, { qualities: ['felling-2', 'blast-2'] });
        });
        const rd = weaponRoll(actor('dh1'), beamer);
        rd.distance = 60;
        rd.bridgeContextualDamageQualities();

        expect(contexts).toEqual([{ distance: 60, tableDraw: null }]);
        expect(rd.attackSpecials).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: 'Blast', level: 2 }), expect.objectContaining({ name: 'Felling', level: 2 })]),
        );
    });

    it('adds nothing for a fixed-profile weapon or a table weapon before its draw', () => {
        const fixed = weaponRoll(actor('dh1'), weapon());
        fixed.bridgeContextualDamageQualities();
        expect(fixed.attackSpecials).toEqual([]);

        const table = weaponRoll(
            actor('dh1'),
            contextualWeapon(() => null, { tableUuid: 'x' }),
        );
        table.bridgeContextualDamageQualities();
        expect(table.attackSpecials).toEqual([]);
    });
});

/* -------------------------------------------------------------------------- */
/*  The weapon's quality set → the roll's attack specials                      */
/* -------------------------------------------------------------------------- */

/** A firing-mode profile with only the quality changes set. */
function firingMode(addedQualities: string[], removedQualities: string[]): WeaponFiringMode {
    return {
        label: 'Mode',
        damage: '',
        damageType: '',
        damageBonus: null,
        penetration: null,
        range: null,
        addedQualities,
        removedQualities,
        weaponClass: '',
        attackType: '',
        characteristic: '',
        rateOfFire: null,
        singleUse: false,
        clipMax: 0,
        reload: '',
    };
}

describe.each(SYSTEMS)('a pack weapon’s quality ids reach the roll’s attack specials (%s)', (gameSystem) => {
    // The las-mode and weapon-mod passes prune with Foundry's `Array#findSplice`.
    let installedFindSplice = false;
    beforeAll(() => {
        installedFindSplice = installFindSplice();
    });
    afterAll(() => {
        uninstallFindSplice(installedFindSplice);
    });

    /** A weapon roll whose attack specials are prepared exactly as `WeaponRollData.update()` prepares them. */
    function prepared(weaponItem: HitWeapon, opts: { selected?: string[]; lasMode?: string; rangeName?: string } = {}): WeaponRollData {
        const rd = weaponRoll(actor(gameSystem), weaponItem);
        rd.selectedQualities = opts.selected ?? [];
        if (opts.lasMode !== undefined) rd.lasMode = opts.lasMode;
        if (opts.rangeName !== undefined) rd.rangeName = opts.rangeName;
        updateAttackSpecials(rd);
        return rd;
    }

    it('Twin-Linked, Storm, Reliable, Accurate and Vengeful (9) are on the roll from their ids alone', () => {
        const rd = prepared(weapon({ qualities: ['twin-linked', 'storm', 'reliable', 'accurate', 'vengeful-9'] }));
        for (const name of ['Twin-Linked', 'Storm', 'Reliable', 'Accurate', 'Vengeful']) {
            expect(rd.hasAttackSpecial(name)).toBe(true);
        }
        expect(rd.getAttackSpecial('Vengeful')).toEqual({ name: 'Vengeful', level: 9 });
    });

    it('a bridged Scatter earns its to-hit bonus at point blank through the central assembler', () => {
        const rd = prepared(weapon({ qualities: ['scatter'] }), { rangeName: 'Point Blank' });
        expect(rd.assembleFinalModifiers()['Scatter']).toBe(10);
    });

    it('the Overload las setting strips a bridged Reliable and makes the shot Unreliable', () => {
        const rd = prepared(weapon({ qualities: ['reliable'] }), { lasMode: 'Overload' });
        expect(rd.hasAttackSpecial('Reliable')).toBe(false);
        expect(rd.hasAttackSpecial('Unreliable')).toBe(true);
    });

    it('Accurate adds its extra damage die on 3+ DoS for a pack weapon', async () => {
        dieQueue.push(5, 4);
        const hit = await Hit.createHit(attack(actor(gameSystem), weapon({ qualities: ['accurate'] }), { dos: 3 }), 1);
        expect(hit.modifiers['accurate']).toBe(4);
    });

    it('Vengeful (9) turns a damage 9 into Righteous Fury; without it a 9 does not', async () => {
        // A Righteous Fury looks up the critical-damage table pack; none is loaded here.
        vi.stubGlobal('game', { i18n: { localize: (key: string) => key }, wh40k: { log: () => undefined }, packs: packCollection() });
        dieQueue.push(9, 3);
        expect((await Hit.createHit(attack(actor(gameSystem), weapon({ qualities: ['vengeful-9'] })), 1)).righteousFury).toHaveLength(1);
        dieQueue.push(9);
        expect((await Hit.createHit(attack(actor(gameSystem), weapon()), 1)).righteousFury).toHaveLength(0);
    });

    it('a selectable quality (Maximal) stays off the roll unless the attacker opts in', async () => {
        const plasma = weapon({ qualities: ['maximal', 'overheats'], penetration: 6 });
        expect(selectableQualityIds(plasma.system.effectiveSpecial, gameSystem)).toEqual(['maximal']);

        const standard = prepared(plasma);
        expect(standard.hasAttackSpecial('Maximal')).toBe(false);
        expect(standard.hasAttackSpecial('Overheats')).toBe(true);
        expect(standard.chosenQualities).toEqual([]);

        dieQueue.push(5);
        const standardHit = await Hit.createHit(attack(actor(gameSystem), plasma), 1);
        expect(standardHit.modifiers).not.toHaveProperty('maximal');
        expect(standardHit.totalPenetration).toBe(6);
    });

    it('an opted-in selectable quality is on the roll and recorded as the attacker’s choice', async () => {
        const plasma = weapon({ qualities: ['maximal', 'overheats'], penetration: 6 });
        const maximal = prepared(plasma, { selected: toggleQualityChoice([], 'maximal') });
        expect(maximal.hasAttackSpecial('Maximal')).toBe(true);
        expect(maximal.chosenQualities).toEqual(['maximal']);

        dieQueue.push(5, 7);
        const maximalHit = await Hit.createHit(attack(actor(gameSystem), plasma, { chosen: ['maximal'] }), 1);
        expect(maximalHit.modifiers['maximal']).toBe(7);
        expect(maximalHit.penetrationModifiers['maximal']).toBe(2);
        expect(maximalHit.totalPenetration).toBe(8);
    });

    // Maximal's bonus once lived in damage-data.ts as a literal 1d10 / +2; the
    // quality's authored mechanics are now the only source of those numbers.
    it('reads the chosen quality’s damage dice and penetration from its mechanics, not literals', async () => {
        setWeaponQualityPayloadsForTesting({
            maximal: { type: 'damage', selectable: true, maximalDamageDice: '2d10', maximalPenetrationBonus: 4, triggersRecharge: true },
        });
        const plasma = weapon({ qualities: ['maximal'], penetration: 6 });
        dieQueue.push(5, 3, 4);
        const hit = await Hit.createHit(attack(actor(gameSystem), plasma, { chosen: ['maximal'] }), 1);
        expect(hit.modifiers['maximal']).toBe(7);
        expect(hit.penetrationModifiers['maximal']).toBe(4);
        expect(hit.totalPenetration).toBe(10);
    });

    it('opting into a quality the weapon does not carry changes nothing', () => {
        const rd = prepared(weapon({ qualities: ['overheats'] }), { selected: ['maximal'] });
        expect(rd.hasAttackSpecial('Maximal')).toBe(false);
        expect(rd.chosenQualities).toEqual([]);
    });

    it('toggling an opt-in twice clears it', () => {
        expect(toggleQualityChoice(toggleQualityChoice([], 'maximal'), 'maximal')).toEqual([]);
    });

    it('a quality both embedded and in the id set is one attack special, counted once', () => {
        const embedded = { name: 'Twin-Linked', isAttackSpecial: true, system: { state: { equipped: true } } };
        const rd = prepared(weapon({ qualities: ['twin-linked'], items: [embedded] }));
        expect(rd.attackSpecials.filter((s) => s.name === 'Twin-Linked')).toHaveLength(1);
        expect(rd.assembleFinalModifiers()['Twin-Linked']).toBe(20);
    });

    it('the active firing mode’s added and removed qualities are respected', () => {
        const qualities = applyModeQualities(new Set(['overheats', 'reliable']), firingMode(['scatter'], ['overheats']));
        const rd = prepared(weapon({ qualities: [...qualities] }));
        expect(rd.hasAttackSpecial('Scatter')).toBe(true);
        expect(rd.hasAttackSpecial('Reliable')).toBe(true);
        expect(rd.hasAttackSpecial('Overheats')).toBe(false);
    });

    // Regression: the die-op merge re-read `effectiveSpecial`, resurrecting a quality a
    // weapon modification had removed from the roll (Mono strips Primitive). A fitted
    // modification's removed qualities now leave the weapon's own effective qualities,
    // as WeaponData derives them, so the roll never sees Primitive at all.
    it('a quality a weapon mod removed contributes no die operation', () => {
        const qualities = modifiedQualities(new Set(['primitive-7']), { addedQualities: [], removedQualities: ['primitive'] });
        const rd = prepared(weapon({ ranged: false, qualities: [...qualities] }));
        expect(rd.hasAttackSpecial('Primitive')).toBe(false);
        expect(collectWeaponQualityDieOps(rd.attackSpecials)).toEqual([]);
    });
});

describe('RollData.testedCharacteristicKey (#785)', () => {
    it('asks the actor which characteristic a skill calls on, so an NPC with no skills map rolls', () => {
        // eslint-disable-next-line no-restricted-syntax -- test: bypass the WH40K-config constructor to exercise one method
        const rd = Object.create(RollData.prototype) as RollData;
        const asked: string[] = [];
        const npc = {
            system: { trainedSkills: {} },
            skillCharacteristicKey: (skillKey: string): string => {
                asked.push(skillKey);
                return 'perception';
            },
        };
        Object.assign(rd, { characteristicOverride: '', baseCharacteristicKey: '', type: 'Skill', rollKey: 'awareness', sourceActor: npc });
        expect(rd.testedCharacteristicKey()).toBe('perception');
        expect(asked).toEqual(['awareness']);
        // The characteristic picked in its place (#61) wins, and the actor is not asked again.
        rd.characteristicOverride = 'intelligence';
        expect(rd.testedCharacteristicKey()).toBe('intelligence');
        expect(asked).toEqual(['awareness']);
    });
});

describe('RollData.passiveAttackModifiers', () => {
    it('sums two sources sharing a name and drops zero-valued entries', () => {
        // eslint-disable-next-line no-restricted-syntax -- test: bypass the WH40K-config constructor to exercise one method
        const rd = Object.create(RollData.prototype) as RollData;
        Object.assign(rd, { sourceActor: actor('dh2', { combat: { attack: [passive('Drill', 5), passive('Drill', 5), passive('Inert', 0)] } }) });
        expect(rd.passiveAttackModifiers()).toEqual({ Drill: 10 });
    });
});

// Maximal's range (+10 m), ammo (×3), Blast (+2) and Deathwatch's added Overheats
// were literals or missing; each line now authors them on the quality.
describe('while-chosen effects of a selectable quality (authored per line)', () => {
    beforeEach(() => {
        setWeaponQualityPayloadsForTesting({
            maximal: {
                type: 'damage',
                selectable: true,
                chosenRangeBonus: 10,
                chosenAmmoMultiplier: 3,
                chosenBlastBonus: 2,
                chosenAddedQualities: ['overheats'],
            },
        });
    });

    it('folds range, ammo, Blast and added qualities from the chosen quality’s mechanics', () => {
        expect(chosenQualityEffects(['maximal'])).toEqual({ rangeBonus: 10, ammoMultiplier: 3, blastBonus: 2, addedQualities: ['overheats'] });
    });

    it('changes nothing when no quality is chosen', () => {
        expect(chosenQualityEffects([])).toEqual({ rangeBonus: 0, ammoMultiplier: 1, blastBonus: 0, addedQualities: [] });
    });

    it('raises an existing Blast rating and adds the qualities the choice brings', () => {
        const specials = [{ name: 'Blast', level: 3 }];
        applyChosenQualityEffects(specials, ['maximal']);
        expect(specials).toEqual([
            { name: 'Blast', level: 5 },
            { name: 'Overheats', level: true },
        ]);
    });

    it('adds no Blast to a weapon that has none', () => {
        const specials: Array<{ name: string; level?: number | boolean }> = [];
        applyChosenQualityEffects(specials, ['maximal']);
        expect(specials.map((s) => s.name)).toEqual(['Overheats']);
    });
});
