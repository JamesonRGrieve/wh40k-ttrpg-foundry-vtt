import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFoundryDataStub } from '../../../testing/foundry-data-stub.ts';

/**
 * Path A end to end: an owned item's static `modifiers` block (ModifiersTemplate)
 * → `CreatureTemplate._computeItemModifiers` / `_applyItemModifiers` → the actor's
 * characteristic totals, skill targets and combat totals, with a provenance entry
 * per contributing item in `system.modifierSources`.
 *
 * `creature.ts` only needs `foundry.abstract` + `foundry.data.fields` at module
 * evaluation, so a stub is installed BEFORE a dynamic import (a static import
 * would hoist above it). The DataModel base is an empty class, which lets the
 * template be constructed and its preparation methods driven on hand-set data —
 * the same methods `prepareEmbeddedData` runs, in the same order.
 *
 * Every positive assertion pins a value that must be PRESENT: the failure mode
 * guarded here is a modifier silently dropped on its way to the target number.
 */

// The shared Foundry data stub; ActorDataModel merges its metadata through its
// `utils.mergeObject` at class-definition time.
afterAll(installFoundryDataStub());

const { default: CreatureTemplate } = await import('./creature.ts');

/** The two game lines every case runs under — the aggregation is system-generic. */
const SYSTEMS = ['dh2', 'rt'] as const;

/** Item-modifier block as an author writes it on a compendium item. */
interface ModifiersBlock {
    characteristics?: Record<string, number>;
    skills?: Record<string, number>;
    combat?: Record<string, number>;
    resources?: { wounds?: number; fate?: number };
}

/** The structural slice of a `WH40KItem` the aggregator reads. */
interface FakeItem {
    name: string;
    type: string;
    id: string;
    uuid: string;
    isOriginPath: boolean;
    isTalent: boolean;
    isTrait: boolean;
    isCondition: boolean;
    isSpecialAbility: boolean;
    system: { modifiers: ModifiersBlock; state?: { equipped: boolean } };
}

function makeItem(name: string, type: string, modifiers: ModifiersBlock, equipped?: boolean): FakeItem {
    return {
        name,
        type,
        id: `${name}-id`,
        uuid: `Actor.a.Item.${name}-id`,
        isOriginPath: type === 'originPath',
        isTalent: type === 'talent',
        isTrait: type === 'trait',
        isCondition: type === 'condition',
        isSpecialAbility: type === 'specialAbility',
        system: { modifiers, ...(equipped === undefined ? {} : { state: { equipped } }) },
    };
}

/** The stored (pre-preparation) slice of a characteristic the aggregator reads. */
interface StoredCharacteristic {
    label: string;
    short: string;
    base: number;
    advance: number;
    modifier: number;
    unnatural: number;
    damage: number;
    total: number;
    bonus: number;
}

/** The stored slice of a standard skill the aggregator reads. */
interface StoredSkill {
    label: string;
    characteristic: string;
    advanced: boolean;
    basic: boolean;
    advance: number;
    bonus: number;
    current: number;
}

/** A characteristic as the schema stores it before preparation. */
function characteristic(base: number, short: string): StoredCharacteristic {
    return { label: short, short, base, advance: 0, modifier: 0, unnatural: 0, damage: 0, total: base, bonus: Math.floor(base / 10) };
}

/** A trained (rank 1) standard skill, so its target is exactly the characteristic total. */
function trainedSkill(characteristicShort: string): StoredSkill {
    return { label: characteristicShort, characteristic: characteristicShort, advanced: false, basic: true, advance: 1, bonus: 0, current: 0 };
}

type Creature = InstanceType<typeof CreatureTemplate>;

/** Base value of each characteristic before any override. */
const DEFAULT_BASES: Record<string, [number, string]> = {
    weaponSkill: [40, 'WS'],
    ballisticSkill: [35, 'BS'],
    strength: [30, 'S'],
    toughness: [30, 'T'],
    agility: [30, 'Ag'],
    intelligence: [40, 'Int'],
    perception: [30, 'Per'],
    willpower: [30, 'WP'],
    fellowship: [30, 'Fel'],
};

/**
 * Build a creature owning `items`, then run the item-modifier half of
 * `prepareEmbeddedData` (`_computeItemModifiers` → characteristics → skills).
 * `bases` overrides a characteristic's stored base (e.g. one the Origin Path
 * Builder already raised).
 */
function prepare(gameSystem: string, items: FakeItem[], bases: Record<string, number> = {}, originGrantsApplied = false, fatigue = 0): Creature {
    // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry's TypeDataModel constructor demands (data, options), which the stubbed base ignores; the instance is populated by hand below
    const creature = new (CreatureTemplate as unknown as new () => Creature)();
    // A character's DataModel answers this from its stored mark (#793); a creature never carries one.
    Object.defineProperty(creature, '_originGrantsApplied', { value: () => originGrantsApplied });
    Object.assign(creature, {
        gameSystem,
        characteristics: Object.fromEntries(Object.entries(DEFAULT_BASES).map(([key, [base, short]]) => [key, characteristic(bases[key] ?? base, short)])),
        skills: { medicae: trainedSkill('Int'), awareness: trainedSkill('Per') },
        initiative: { characteristic: 'agility', base: 0, bonus: 0 },
        fatigue: { value: fatigue, max: 0 },
    });
    Object.defineProperty(creature, 'parent', { value: { items: { filter: (fn: (i: FakeItem) => boolean) => items.filter(fn) } } });
    creature._initializeModifierTracking();
    creature._computeItemModifiers();
    creature._applyModifiersToCharacteristics();
    creature._applyModifiersToSkills();
    return creature;
}

beforeEach(() => {
    // WH40KSettings.getFatigueMode reads a world setting; 'auto' keeps the line's RAW model.
    vi.stubGlobal('game', { settings: { get: () => 'auto' } });
});

describe.each(SYSTEMS)('Path A — static item modifiers reach the computed target (%s)', (gameSystem) => {
    it('an equipped gear item raises the characteristic total and records its provenance', () => {
        const scope = makeItem('Bionic Eye', 'gear', { characteristics: { perception: 10 } }, true);
        const { characteristics, modifierSources } = prepare(gameSystem, [scope]);

        expect(characteristics.perception.total).toBe(40);
        expect(characteristics.perception.itemModifier).toBe(10);
        expect(modifierSources.characteristics['perception']).toEqual([
            expect.objectContaining({ name: 'Bionic Eye', type: 'gear', id: 'Bionic Eye-id', value: 10 }),
        ]);
    });

    it('a special ability (a Mark of Distinction) raises the characteristic total with provenance (#171)', () => {
        const mark = makeItem('Watcher', 'specialAbility', { characteristics: { perception: 10 } });
        const { characteristics, modifierSources } = prepare(gameSystem, [mark]);

        expect(characteristics.perception.total).toBe(40);
        expect(modifierSources.characteristics['perception']).toEqual([expect.objectContaining({ name: 'Watcher', type: 'specialAbility', value: 10 })]);
    });

    it('an equipped armour and cybernetic each contribute, stacking with their own provenance rows', () => {
        const armour = makeItem('Carapace', 'armour', { characteristics: { agility: -10 } }, true);
        const cyber = makeItem('Bionic Legs', 'cybernetic', { characteristics: { agility: 5 } }, true);
        const { characteristics, modifierSources } = prepare(gameSystem, [armour, cyber]);

        expect(characteristics.agility.total).toBe(25);
        expect(modifierSources.characteristics['agility']?.map((s) => [s.name, s.value])).toEqual([
            ['Carapace', -10],
            ['Bionic Legs', 5],
        ]);
    });

    it('an equipped item modifies a skill target and the derived characteristic flows into it', () => {
        const kit = makeItem('Medi-kit', 'gear', { skills: { medicae: 20 }, characteristics: { intelligence: 5 } }, true);
        const { skills, modifierSources } = prepare(gameSystem, [kit]);

        // Int 40 + 5 (item) = 45 → trained Medicae 45, + 20 skill modifier = 65.
        expect(skills.medicae.current).toBe(65);
        expect(skills.medicae.itemModifier).toBe(20);
        expect(modifierSources.skills['medicae']).toEqual([expect.objectContaining({ name: 'Medi-kit', value: 20 })]);
    });

    it('an UNEQUIPPED gear / armour / cybernetic contributes nothing and leaves no provenance', () => {
        const items = [
            makeItem('Stowed Scope', 'gear', { characteristics: { perception: 10 } }, false),
            makeItem('Stowed Carapace', 'armour', { characteristics: { agility: -10 } }, false),
            makeItem('Spare Bionic', 'cybernetic', { skills: { awareness: 10 } }, false),
        ];
        const { characteristics, skills, modifierSources } = prepare(gameSystem, items);

        expect(characteristics.perception.total).toBe(30);
        expect(characteristics.agility.total).toBe(30);
        expect(skills.awareness.current).toBe(30);
        expect(modifierSources.characteristics).toEqual({});
        expect(modifierSources.skills).toEqual({});
    });

    it('a weapon never contributes its modifiers block, equipped or not (it is not a passive item)', () => {
        const { characteristics } = prepare(gameSystem, [makeItem('Lasgun', 'weapon', { characteristics: { ballisticSkill: 10 } }, true)]);
        expect(characteristics.ballisticSkill.total).toBe(35);
    });

    it('a talent and a trait apply with no equip state at all', () => {
        const talent = makeItem('Sound Constitution', 'talent', { characteristics: { toughness: 5 } });
        const trait = makeItem('Unnatural Senses', 'trait', { skills: { awareness: 10 } });
        const { characteristics, skills, modifierSources } = prepare(gameSystem, [talent, trait]);

        expect(characteristics.toughness.total).toBe(35);
        expect(skills.awareness.current).toBe(40);
        expect(modifierSources.characteristics['toughness']).toEqual([expect.objectContaining({ name: 'Sound Constitution', type: 'talent' })]);
        expect(modifierSources.skills['awareness']).toEqual([expect.objectContaining({ name: 'Unnatural Senses', type: 'trait' })]);
    });

    it('a condition item applies its modifiers (penalties are modifiers too)', () => {
        const { characteristics } = prepare(gameSystem, [makeItem('Blinded', 'condition', { characteristics: { ballisticSkill: -30 } })]);
        expect(characteristics.ballisticSkill.total).toBe(5);
    });

    // The condition packs author characteristics by SHORT key (`ws: -30` on Blinded).
    // The buckets are keyed by the full key the totals read, so a short key landed in
    // its own `ws` bucket and never applied.
    it('a short-key characteristic modifier (ws) applies to its full characteristic', () => {
        const { characteristics } = prepare(gameSystem, [makeItem('Blinded', 'condition', { characteristics: { ws: -30, BS: -10 } })]);
        expect(characteristics.weaponSkill.total).toBe(10); // WS 40 − 30
        expect(characteristics.ballisticSkill.total).toBe(25); // BS 35 − 10
    });

    // Regression: the Origin Path Builder bakes origin characteristic bonuses into
    // `base` on commit, and `_registerOriginPathModifierSources` ALSO lists them in
    // `modifierSources.characteristics` for the tooltip. `_getTotalCharacteristicModifier`
    // summed that bucket wholesale, so every origin bonus landed twice (+5 Fel → +10).
    it('an origin-path bonus (already baked into base) is listed as provenance but never re-applied', () => {
        const origin = makeItem('Imperial World', 'originPath', { characteristics: { fellowship: 5 } });
        // The builder committed base 30 + 5 origin = 35.
        const { characteristics, modifierSources } = prepare(gameSystem, [origin], { fellowship: 35 });

        expect(characteristics.fellowship.total).toBe(35);
        expect(characteristics.fellowship.itemModifier).toBe(0);
        expect(modifierSources.characteristics['fellowship']).toEqual([expect.objectContaining({ name: 'Imperial World', type: 'originPath', value: 5 })]);
    });

    // #688: an origin's flat wound bonus has one home, `modifiers.resources.wounds`.
    // The origin getter read a `modifiers.wounds` path the schema never had, so the
    // bonus was lost whenever a rolled wounds formula rebuilt the maximum.
    it('an origin’s modifiers.resources.wounds reaches the wounds total exactly once', () => {
        const origin = makeItem('Feral World', 'originPath', { resources: { wounds: 2 } });
        const talent = makeItem('Hardy Stock', 'talent', { resources: { wounds: 3 } });
        const creature = prepare(gameSystem, [origin, talent]);

        expect(creature.modifierSources.wounds).toEqual([expect.objectContaining({ name: 'Hardy Stock', type: 'talent', value: 3 })]);
        expect(creature._getOriginPathWoundsModifier()).toBe(2);
    });

    // #688: the fate getter read a `modifiers.fate` path no origin has, so an
    // origin's Fate (RT Fortune's +1) never reached the fate total.
    it('an origin’s modifiers.resources.fate reaches the fate total exactly once', () => {
        const origin = makeItem('Fortune', 'originPath', { resources: { fate: 1 } });
        const talent = makeItem('Blessed', 'talent', { resources: { fate: 2 } });
        const creature = prepare(gameSystem, [origin, talent]);

        expect(creature.modifierSources.fate).toEqual([expect.objectContaining({ name: 'Blessed', type: 'talent', value: 2 })]);
        expect(creature._getOriginPathFateModifier()).toBe(1);
    });

    // #689: the Fate breakdown names each origin's Fate after the origin: its
    // rolled or printed Fate plus its modifiers.resources.fate.
    it('lists each origin’s Fate with the origin’s provenance', () => {
        const fortune = makeItem('Fortune', 'originPath', { resources: { fate: 1 } });
        const homeWorld = makeItem('Agri-World', 'originPath', {});
        const rolled = { ...homeWorld, system: { ...homeWorld.system, grants: { fateFormula: '2 (+1 on 1d10 >= 7)' }, rollResults: { fate: { rolled: 3 } } } };
        const plain = makeItem('Hive World', 'originPath', {});
        const creature = prepare(gameSystem, [fortune, rolled, plain]);

        expect(creature.originFateSources()).toEqual([
            expect.objectContaining({ name: 'Fortune', type: 'originPath', uuid: 'Actor.a.Item.Fortune-id', value: 1 }),
            expect.objectContaining({ name: 'Agri-World', type: 'originPath', value: 3 }),
        ]);
    });

    // #793: an imported character's sheet already carries what its origins grant
    // (its build's skills, wounds, Fate and characteristics). With the mark set its
    // origins are provenance only: they add no skill rank, wounds or Fate.
    it('an origin whose grants the sheet already carries adds no skill rank, wounds or Fate', () => {
        const voidborn = makeItem('Voidborn', 'originPath', {
            characteristics: { intelligence: 5 },
            skills: { awareness: 10 },
            resources: { wounds: 2, fate: 1 },
        });
        const granting = { ...voidborn, system: { ...voidborn.system, grants: { skills: [{ name: 'Awareness', level: 'trained' }] } } };

        const builderMade = prepare(gameSystem, [granting]);
        builderMade._registerOriginPathSkillSources();
        expect(builderMade._getOriginPathSkillRank('awareness')).toBe(1);
        expect(builderMade._getOriginPathWoundsModifier()).toBe(2);
        expect(builderMade._getOriginPathFateModifier()).toBe(1);
        expect(builderMade.modifierSources.skills['awareness']?.map((s) => s.value)).toEqual([1, 10]);

        const imported = prepare(gameSystem, [granting], {}, true);
        imported._registerOriginPathSkillSources();
        expect(imported._getOriginPathSkillRank('awareness')).toBe(0);
        expect(imported._getOriginPathWoundsModifier()).toBe(0);
        expect(imported._getOriginPathFateModifier()).toBe(0);
        expect(imported.modifierSources.skills['awareness'] ?? []).toEqual([]);
        // Its characteristic stays listed as included in the base.
        expect(imported.modifierSources.characteristics['intelligence']).toEqual([expect.objectContaining({ name: 'Voidborn', type: 'originPath', value: 5 })]);
    });

    it('an origin-path bonus does not mask a real item bonus on the same characteristic', () => {
        const origin = makeItem('Imperial World', 'originPath', { characteristics: { fellowship: 5 } });
        const talent = makeItem('Peer', 'talent', { characteristics: { fellowship: 10 } });
        const { characteristics } = prepare(gameSystem, [origin, talent], { fellowship: 35 });

        expect(characteristics.fellowship.itemModifier).toBe(10);
        expect(characteristics.fellowship.total).toBe(45);
    });

    it('re-running preparation does not accumulate (totals are rebuilt from base each pass)', () => {
        const scope = makeItem('Bionic Eye', 'gear', { characteristics: { perception: 10 } }, true);
        const creature = prepare(gameSystem, [scope]);
        creature._initializeModifierTracking();
        creature._computeItemModifiers();
        creature._applyModifiersToCharacteristics();

        expect(creature.characteristics.perception.total).toBe(40);
        expect(creature.modifierSources.characteristics['perception']).toHaveLength(1);
    });

    // Regression: the combat bucket was seeded with `toHit` / `defence`, while the
    // schema, the talent editor and the compendium author `attack` / `defense`. An
    // unknown combat key is deliberately dropped, so every authored to-hit and
    // defence modifier vanished without a trace — and `combatModifiers.attack` /
    // `.defense` read buckets that could never be filled.
    it('records every schema combat key (attack / damage / penetration / defense / initiative / speed) with provenance', () => {
        const talent = makeItem('Battle Drill', 'talent', {
            combat: { attack: 10, damage: 2, penetration: 1, defense: 10, initiative: 1, speed: 2 },
        });
        const { combatModifiers, modifierSources } = prepare(gameSystem, [talent]);

        expect(combatModifiers).toEqual({ attack: 10, damage: 2, penetration: 1, defense: 10, initiative: 1, speed: 2 });
        const recorded = Object.fromEntries(Object.entries(modifierSources.combat).map(([key, list]) => [key, list?.map((s) => [s.name, s.value])]));
        expect(recorded).toEqual({
            attack: [['Battle Drill', 10]],
            damage: [['Battle Drill', 2]],
            penetration: [['Battle Drill', 1]],
            defense: [['Battle Drill', 10]],
            initiative: [['Battle Drill', 1]],
            speed: [['Battle Drill', 2]],
        });
    });

    it('folds the initiative combat modifier into the initiative bonus', () => {
        const { initiative } = prepare(gameSystem, [makeItem('Lightning Reflexes', 'talent', { combat: { initiative: 3 } })]);
        // Agility 30 → bonus 3, + 3 from the talent.
        expect(initiative.bonus).toBe(6);
        expect(initiative.itemModifier).toBe(3);
    });
});

describe('Fatigue halves a characteristic for its tests in structured time (#114, #772)', () => {
    /** A creature with Agility 40 and Intelligence 40, at `level` levels of Fatigue. */
    function fatigued(gameSystem: string, level: number, started: boolean): Creature {
        vi.stubGlobal('game', { combat: { started }, settings: { get: () => 'auto' }, i18n: { localize: (key: string) => key } });
        const talent = makeItem('Lightning Reflexes', 'talent', { characteristics: { intelligence: 10 } });
        return prepare(gameSystem, [talent], { intelligence: 40 }, false, level);
    }

    it('halves the total, the skills on it and the effective bonus, and records what was taken off', () => {
        const { characteristics, skills, modifierSources, _getTotalCharacteristicModifier } = fatigued('dh2', 6, true);
        const intelligence = characteristics['intelligence'];
        // 40 + 10 from the talent = 50, bonus 5 < 6 levels: 25.
        expect([intelligence?.total, intelligence?.effectiveValue, intelligence?.effectiveBonus]).toEqual([25, 25, 2]);
        expect(intelligence?.bonus, 'fatigue is compared with its own bonus').toBe(5);
        expect(skills['medicae']?.current).toBe(25);
        const rows = modifierSources.characteristics['intelligence']?.map((row) => [row.name, row.type, row.value]);
        expect(rows).toEqual([
            ['Lightning Reflexes', 'talent', 10],
            ['WH40K.Fatigue.Halved', 'fatigue', -25],
        ]);
        expect(_getTotalCharacteristicModifier.call({ modifierSources }, 'intelligence'), 'no item gave the fatigue').toBe(10);
    });

    it('keeps the value while the bonus is not below the level, in narrative time, and on a flat-penalty line', () => {
        expect(fatigued('dh2', 5, true).characteristics['intelligence']?.total).toBe(50);
        expect(fatigued('dh2', 6, false).characteristics['intelligence']?.total).toBe(50);
        expect(fatigued('rt', 6, true).characteristics['intelligence']?.total).toBe(50);
    });

    it('takes the threshold from the own bonuses, so fatigue in combat does not lower it', () => {
        const creature = fatigued('dh2', 5, true);
        creature._prepareFatigue();
        // Toughness 30 and Willpower 30, both halved to 15: still 3 + 3.
        expect(creature.characteristics['toughness']?.total).toBe(15);
        expect(creature.fatigue.max).toBe(6);
    });
});
