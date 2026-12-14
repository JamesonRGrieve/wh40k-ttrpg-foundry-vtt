/**
 * Per-quality unit tests for the weapon-quality mechanical payloads (#57 / #303).
 * The payloads now live on the weaponQuality compendium docs (`system.mechanics`)
 * rather than the former in-`src/` WEAPON_QUALITY_EFFECTS registry, so the
 * "registry-content" assertions read the real pack `_source` (via
 * `weaponQualityMechanicsFromRaw`, the same default-merge the boot index uses) and
 * the resolver helpers run against the index seeded from that same pack data.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { readDeclaredPacks } from '../../../scripts/lib/pack-manifest.mjs';
import type { WeaponQualityMechanics } from '../data/item/weapon-quality-mechanics.ts';
import { HAS_PRIVATE_CONTENT } from '../testing/private-content.ts';
import { lineCategoryPack } from '../utils/line-packs.ts';
import { durationRounds, type HitTestData, hitTestComponents } from './hit-test.ts';
import { weaponDestroysOnCriticalFail } from './weapon-destroy.ts';
import {
    applyKeepHighestToDie,
    collectWeaponQualityDieOps,
    type DieTermLike,
    resolveCripplingTickDamage,
    resolveGravitonBonusDamage,
    resolveHaywireRadius,
    resolveIndirectPenalty,
    resolveLanceBonus,
    resolveMaximalEffect,
    resolvePowerFieldParryDestroys,
    resolvePrimitiveDamageAdjust,
    resolveProvenDamageAdjust,
    resolveDieOpDamageAdjust,
    resolveScatterRangeBand,
    resolveTemplateRadius,
    weaponQualityIdentifierFromName,
} from './weapon-quality-effects.ts';
import {
    setWeaponQualityPayloadsForTesting,
    type WeaponQualityMechanicsInput,
    weaponQualityHitTestsFromRaw,
    weaponQualityMechanicsFromRaw,
} from './weapon-quality-payloads.ts';

type QualityWeapon = Parameters<typeof resolvePowerFieldParryDestroys>[0];

function weaponWith(qualities: ReadonlyArray<string>): QualityWeapon {
    return { system: { special: new Set(qualities) } };
}

// Read the real weaponQuality pack `_source` and build the by-identifier mechanics
// map the boot index would build, then seed the resolver index from it.
// The packs are found by their manifest flags; without the private content none is
// declared, so the directories are '' and the guarded reads below find nothing.
const REPO_ROOT = resolve(__dirname, '../../..');
function qualitySourceDir(line: string): string {
    const pack = lineCategoryPack(
        readDeclaredPacks(REPO_ROOT).packs.map((metadata) => ({ metadata })),
        line,
        'weapon-qualities',
    )?.metadata;
    return pack === undefined ? '' : resolve(REPO_ROOT, 'src/packs-private', pack.path.replace(/^packs\//, ''), '_source');
}
// RT's weapon-qualities pack holds the canonical docs.
const PACK_DIR = qualitySourceDir('rt');
const mechanicsById = new Map<string, WeaponQualityMechanics>();
if (existsSync(PACK_DIR)) {
    for (const file of readdirSync(PACK_DIR).filter((f) => f.endsWith('.json'))) {
        const doc = JSON.parse(readFileSync(resolve(PACK_DIR, file), 'utf8')) as { system?: { identifier?: string; mechanics?: WeaponQualityMechanics } };
        const id = doc.system?.identifier;
        if (typeof id === 'string' && id !== '') mechanicsById.set(id.toLowerCase(), weaponQualityMechanicsFromRaw(doc.system?.mechanics));
    }
}

function mech(identifier: string): WeaponQualityMechanics {
    const m = mechanicsById.get(identifier);
    if (m === undefined) throw new Error(`weaponQuality pack has no doc for identifier "${identifier}"`);
    return m;
}

beforeAll(() => {
    setWeaponQualityPayloadsForTesting(Object.fromEntries(mechanicsById));
});

/** One line's own tests for a quality doc, merged as the boot index joins them (#769). */
function hitTestsOf(line: string, identifier: string): HitTestData[] {
    const dir = qualitySourceDir(line);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
        const doc = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as {
            system?: { identifier?: string; hitTests?: Parameters<typeof weaponQualityHitTestsFromRaw>[0] };
        };
        if (doc.system?.identifier === identifier) return weaponQualityHitTestsFromRaw(doc.system.hitTests);
    }
    throw new Error(`${line} weaponQuality pack has no doc for identifier "${identifier}"`);
}

/** One of a line's tests for a quality doc, by position; throws when the doc has fewer. */
function hitTestOf(line: string, identifier: string, index = 0): HitTestData {
    const test = hitTestsOf(line, identifier).at(index);
    if (test === undefined) throw new Error(`${line} ${identifier} has no test ${index}`);
    return test;
}

/** A RollTable UUID in one of `line`'s own packs (each line rolls on its own table). */
function ownLineTable(line: string): RegExp {
    return new RegExp(`^Compendium\\.wh40k-rpg\\.${line}-[\\w-]+\\.RollTable\\.`);
}

/** The modifier a test's components sum to for a hit. */
function modifierFor(test: HitTestData, hit: Partial<Parameters<typeof hitTestComponents>[1]>): number {
    const full = { level: 0, damageSuffered: 0, armour: 0, strengthBonus: 0, attackDegrees: 0, ...hit };
    return hitTestComponents(test, full).reduce((sum, component) => sum + component.value, 0);
}

describe.skipIf(!HAS_PRIVATE_CONTENT)('weaponQuality pack is populated with mechanics', () => {
    it('finds the shipped weaponQuality pack', () => {
        // src/packs is a submodule; if unpopulated this guard is meaningless.
        expect(mechanicsById.size).toBeGreaterThan(0);
    });

    it('pins the RAW Righteous-Fury thresholds (Gauss=9, Vengeful=8)', () => {
        // The resolver-side lookup is covered in righteous-fury.test.ts; this guards
        // the pack content the boot index reads.
        expect(mech('gauss').rfThreshold).toBe(9);
        expect(mech('vengeful').rfThreshold).toBe(8);
    });

    it('pins the Category-B parry/attack scalars', () => {
        expect(mech('accurate').aimBonus).toBe(10);
        expect(mech('balanced').parryBonus).toBe(10);
        expect(mech('defensive').parryBonus).toBe(15);
        expect(mech('fast').enemyParryPenalty).toBe(-20);
        expect(mech('unbalanced').parryPenalty).toBe(-10);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Scavenged — destroyOnCriticalFail', () => {
    it('pins the RAW destroy-on-crit-fail mechanic on the canonical Scavenged doc', () => {
        // The RT-core Scavenged doc is the #303 canonical; the six line stubs mirror it by ref.
        expect(mech('scavenged').destroyOnCriticalFail).toBe(true);
    });

    it('reports a Scavenged weapon as destroy-on-crit-fail (data-driven, no name-match)', () => {
        expect(weaponDestroysOnCriticalFail(weaponWith(['scavenged']))).toBe(true);
    });

    it('reports a plain weapon (or one with unrelated qualities) as not destroy-on-crit-fail', () => {
        expect(weaponDestroysOnCriticalFail(weaponWith([]))).toBe(false);
        expect(weaponDestroysOnCriticalFail(weaponWith(['tearing', 'balanced']))).toBe(false);
        expect(weaponDestroysOnCriticalFail(null)).toBe(false);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Blast (X) — template payload', () => {
    it('exposes a circle at the impact point, X metres, that hits everyone inside', () => {
        const tpl = mech('blast').template;
        expect(tpl.shape).toBe('sphere');
        expect(tpl.distanceSource).toBe('level');
        expect(tpl.anchor).toBe('impact');
        expect(tpl.resolution).toBe('hit');
        expect(mech('blast').noAttackRoll).toBe(false);
    });

    it('resolveTemplateRadius returns the X value, clamped at 0', () => {
        expect(resolveTemplateRadius(3)).toBe(3);
        expect(resolveTemplateRadius(0)).toBe(0);
        expect(resolveTemplateRadius(-2)).toBe(0);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Concussive (X) — Toughness test, Stunned per degree, Prone past SB (#769)', () => {
    it('DH2 tests Toughness at −10 per X and stuns a round per degree of failure', () => {
        const stun = hitTestOf('dh2', 'concussive-x');
        const prone = hitTestOf('dh2', 'concussive-x', 1);
        expect(stun).toMatchObject({ characteristic: 'toughness', condition: 'stunned' });
        expect(modifierFor(stun, { level: 3 })).toBe(-30);
        expect(durationRounds(stun.duration, 3, null)).toBe(3);
        expect(prone).toMatchObject({ characteristic: '', condition: 'prone', damageThreshold: 'strengthBonus' });
    });

    it("DW tests at −10 per degree of the attack's success and stuns for 1 round", () => {
        const stun = hitTestOf('dw', 'concussive');
        expect(modifierFor(stun, { attackDegrees: 2 })).toBe(-20);
        expect(stun.duration).toMatchObject({ kind: 'roll', formula: '1' });
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Corrosive — armour-melt save', () => {
    it('promotes to hit-effect type with an armour-melt fail effect', () => {
        const entry = mech('corrosive');
        expect(entry.type).toBe('hit-effect');
        expect(entry.corrosiveArmourDice).toBe('1d10');
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Crippling (X)', () => {
    it('emits X damage per round when the target acts beyond a Half Action', () => {
        expect(resolveCripplingTickDamage(2)).toBe(2);
        expect(resolveCripplingTickDamage(0)).toBe(0);
        expect(resolveCripplingTickDamage(-1)).toBe(0);
    });

    it('a wound leaves the target Crippled for the encounter (#769)', () => {
        for (const line of ['dh2', 'rt', 'ow', 'bc']) {
            const tests = hitTestsOf(line, 'crippling-x');
            expect(tests).toHaveLength(1);
            expect(tests).toMatchObject([{ condition: 'crippled', damageThreshold: 'any', duration: { kind: 'encounter' } }]);
        }
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Flame — Agility test or catch fire (#769)', () => {
    it('DH2 tests even a hit that dealt no damage; DH1, RT and DW only a damaging one', () => {
        expect(hitTestsOf('dh2', 'flame')).toEqual([expect.objectContaining({ characteristic: 'agility', condition: 'on-fire', damageThreshold: '' })]);
        for (const line of ['dh1', 'rt', 'dw']) {
            expect(hitTestsOf(line, 'flame')).toEqual([expect.objectContaining({ characteristic: 'agility', condition: 'on-fire', damageThreshold: 'any' })]);
        }
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Flexible — already parry-typed (regression guard)', () => {
    it('keeps cannotBeParried: true', () => {
        const entry = mech('flexible');
        expect(entry.type).toBe('parry');
        expect(entry.cannotBeParried).toBe(true);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Graviton — bonus armour damage', () => {
    it('adds the struck-location armour points to damage', () => {
        expect(resolveGravitonBonusDamage(4)).toBe(4);
        expect(resolveGravitonBonusDamage(0)).toBe(0);
        expect(resolveGravitonBonusDamage(undefined)).toBe(0);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Hallucinogenic (X) — Toughness at −10 per X, a roll on the effects table (#769)', () => {
    it("rolls on its own line's table for 1 round plus 1 per degree of failure", () => {
        const dh2 = hitTestOf('dh2', 'hallucinogenic-x');
        expect(modifierFor(dh2, { level: 2 })).toBe(-20);
        expect(dh2.effectTable).toMatch(ownLineTable('dh2'));
        expect(durationRounds(dh2.duration, 2, null)).toBe(3);
        expect(hitTestOf('bc', 'hallucinogenic-x').effectTable).toMatch(ownLineTable('bc'));
        expect(hitTestOf('ow', 'hallucinogenic-x').effectTable).toMatch(ownLineTable('ow'));
    });
});

describe('Haywire (X) — radius is X × 10 metres', () => {
    it('scales the field radius linearly with X', () => {
        expect(resolveHaywireRadius(1)).toBe(10);
        expect(resolveHaywireRadius(3)).toBe(30);
        expect(resolveHaywireRadius(0)).toBe(0);
    });
});

describe('Indirect (X) — BS penalty', () => {
    it('emits a -10 × X BS penalty', () => {
        expect(resolveIndirectPenalty(1)).toBe(-10);
        expect(resolveIndirectPenalty(3)).toBe(-30);
        expect(resolveIndirectPenalty(0)).toBe(0);
    });
});

describe('Lance — Pen × DoS', () => {
    it('0 DoS still yields a non-negative delta (DoS floor = 1)', () => {
        expect(resolveLanceBonus(5, 0)).toBe(0);
    });

    it('1 DoS = no bonus', () => {
        expect(resolveLanceBonus(5, 1)).toBe(0);
    });

    it('2 DoS = ×2 (base added once)', () => {
        expect(resolveLanceBonus(5, 2)).toBe(5);
    });

    it('5 DoS = ×5 (base added four times)', () => {
        expect(resolveLanceBonus(5, 5)).toBe(20);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Maximal — recharge / overheat package', () => {
    it('emits +2 penetration, +1d10 damage, and the follow-up tags', () => {
        const result = resolveMaximalEffect();
        expect(result.bonusPenetration).toBe(2);
        expect(result.bonusDamageDice).toBe('1d10');
        expect(result.appliesOverheats).toBe(true);
        expect(result.triggersRecharge).toBe(true);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Overheats — registry flag (no resolver needed)', () => {
    it('keeps the overheats:true flag for action-data.ts consumers', () => {
        expect(mech('overheats').overheats).toBe(true);
    });
});

describe('Power Field — parry destroys the parried weapon', () => {
    it('destroys an ordinary parrying weapon', () => {
        const pf = weaponWith(['power-field']);
        const ordinary = weaponWith([]);
        expect(resolvePowerFieldParryDestroys(pf, ordinary)).toBe(true);
    });

    it('does not destroy another Power Field weapon', () => {
        const pf = weaponWith(['power-field']);
        const pf2 = weaponWith(['power-field']);
        expect(resolvePowerFieldParryDestroys(pf, pf2)).toBe(false);
    });

    it('does not destroy a Force weapon', () => {
        const pf = weaponWith(['power-field']);
        const force = weaponWith(['force']);
        expect(resolvePowerFieldParryDestroys(pf, force)).toBe(false);
    });

    it('returns false when defender lacks Power Field', () => {
        const plain = weaponWith([]);
        const ordinary = weaponWith([]);
        expect(resolvePowerFieldParryDestroys(plain, ordinary)).toBe(false);
    });

    it('returns false on null/undefined inputs', () => {
        expect(resolvePowerFieldParryDestroys(undefined, undefined)).toBe(false);
        expect(resolvePowerFieldParryDestroys(null, null)).toBe(false);
    });
});

describe('Primitive (X) — damage die cap', () => {
    it('returns 0 when die ≤ cap (no adjustment)', () => {
        expect(resolvePrimitiveDamageAdjust(5, 5)).toBe(0);
        expect(resolvePrimitiveDamageAdjust(3, 5)).toBe(0);
    });

    it('returns the negative delta when die > cap', () => {
        // Die rolled 9, Primitive (7) → adjust = 7 - 9 = -2
        expect(resolvePrimitiveDamageAdjust(9, 7)).toBe(-2);
        expect(resolvePrimitiveDamageAdjust(10, 6)).toBe(-4);
    });

    it('is PER-DIE, so a multi-die weapon accumulates each qualifying die (#303)', () => {
        // 2d10 Primitive(7) rolling [9, 10]: each die is capped independently, so
        // the engine sums -2 + -3 = -5. The inline branch this replaced assigned
        // with `=` inside the per-die loop and kept only the last die's -3.
        const rolls = [9, 10];
        const total = rolls.reduce((sum, die) => sum + resolvePrimitiveDamageAdjust(die, 7), 0);
        expect(total).toBe(-5);
    });
});

describe('Proven (X) — damage die floor', () => {
    it('returns 0 when die >= floor (no adjustment)', () => {
        expect(resolveProvenDamageAdjust(5, 3)).toBe(0);
        expect(resolveProvenDamageAdjust(3, 3)).toBe(0);
    });

    it('returns the positive delta when die < floor', () => {
        // Die rolled 1, Proven (3) → adjust = 3 - 1 = +2
        expect(resolveProvenDamageAdjust(1, 3)).toBe(2);
        expect(resolveProvenDamageAdjust(2, 5)).toBe(3);
    });

    it('is PER-DIE, so a multi-die weapon accumulates each qualifying die (#303)', () => {
        // 2d10 Proven(3) rolling [1, 2] → +2 and +1 = +3.
        const rolls = [1, 2];
        const total = rolls.reduce((sum, die) => sum + resolveProvenDamageAdjust(die, 3), 0);
        expect(total).toBe(3);
    });

    it('clamps negative inputs rather than inverting the floor', () => {
        expect(resolveProvenDamageAdjust(-4, 3)).toBe(3);
        expect(resolveProvenDamageAdjust(2, -1)).toBe(0);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Reliable — registry flag (jam logic lives in rules/weapon-jam.ts)', () => {
    it('keeps the reliable:true flag', () => {
        expect(mech('reliable').reliable).toBe(true);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Sanctified — registry flag (Daemons cannot ignore damage)', () => {
    it('keeps the ignoresDaemonResistance flag', () => {
        expect(mech('sanctified').ignoresDaemonResistance).toBe(true);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Scatter — range-banded damage', () => {
    it('exposes the canonical RAW bands', () => {
        const bands = mech('scatter').rangeBands;
        expect(bands.pointBlank).toBe(3);
        expect(bands.shortRange).toBe(0);
        expect(bands.standardRange).toBe(-3);
        expect(bands.longRange).toBe(-3);
        expect(bands.extremeRange).toBe(-3);
    });

    it('resolveScatterRangeBand picks the right delta', () => {
        expect(resolveScatterRangeBand('Point Blank')).toBe(3);
        expect(resolveScatterRangeBand('Short Range')).toBe(0);
        expect(resolveScatterRangeBand('Standard Range')).toBe(-3);
        expect(resolveScatterRangeBand('Long Range')).toBe(-3);
        expect(resolveScatterRangeBand('Extreme Range')).toBe(-3);
    });

    it('falls back to 0 for unknown / undefined range names', () => {
        expect(resolveScatterRangeBand(undefined)).toBe(0);
        expect(resolveScatterRangeBand('Out Of Range')).toBe(0);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)("Shocking — each line's Toughness test and Stun (#769)", () => {
    it('DH2: 1 Fatigue and Stunned for half the degrees of failure, rounded up', () => {
        const test = hitTestOf('dh2', 'shocking');
        expect(test).toMatchObject({ characteristic: 'toughness', damageThreshold: 'any', fatigue: 1, condition: 'stunned' });
        expect([1, 2, 3, 4].map((dof) => durationRounds(test.duration, dof, null))).toEqual([1, 1, 2, 2]);
    });

    it('DH1, RT and DW: +10 per Armour point, Stunned for half the damage suffered', () => {
        for (const line of ['dh1', 'rt', 'dw']) {
            const test = hitTestOf(line, 'shocking');
            expect(modifierFor(test, { armour: 3 })).toBe(30);
            expect(durationRounds(test.duration, 1, null, 5)).toBe(3);
        }
    });

    it('OW stuns a round per degree of a damaging hit; BC tests on any hit', () => {
        expect(hitTestsOf('ow', 'shocking')[0]).toMatchObject({ damageThreshold: 'any', condition: 'stunned' });
        expect(hitTestsOf('bc', 'shocking')[0]).toMatchObject({ damageThreshold: '', condition: 'stunned' });
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Smoke — concealment cloud (#758)', () => {
    it('RT Smoke throws up a cloud 3d10 m across for 2d10 rounds that blocks sight and targets nobody', () => {
        const tpl = mech('smoke').template;
        expect(tpl.shape).toBe('concealment-cloud');
        expect(tpl).toMatchObject({ distanceSource: 'formula', sizeFormula: '3d10', measure: 'diameter', blocksSight: true, duration: '2d10' });
        expect(tpl.resolution).toBe('');
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Snare — Agility test or Helpless (#769)', () => {
    it('the rated lines test at −10 per X, the unrated at +0', () => {
        const rated = hitTestOf('dh2', 'snare-x');
        expect(rated).toMatchObject({ characteristic: 'agility', condition: 'helpless' });
        expect(modifierFor(rated, { level: 2 })).toBe(-20);
        expect(hitTestsOf('dh1', 'snare')).toEqual([
            expect.objectContaining({ characteristic: 'agility', modifier: 0, modifierPerLevel: 0, condition: 'helpless' }),
        ]);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Spray — cone template, Agility avoidance', () => {
    it('exposes a 30° cone from the firer out to the weapon range, avoided at +0, Body hits, no attack roll', () => {
        const entry = mech('spray');
        expect(entry.template).toMatchObject({
            shape: 'cone',
            angle: 30,
            distanceSource: 'range',
            anchor: 'firer',
            resolution: 'avoid',
            avoidModifier: 0,
            hitLocation: 'body',
        });
        expect(entry.noAttackRoll).toBe(true);
        expect(entry.sprayAvoidanceCharacteristic).toBe('agility');
    });

    it('the shared FFG payload carries no wielder bonuses; DH2 adds +20 untrained and +30 unbraced Heavy', () => {
        expect(mech('spray').template.avoidUntrainedBonus).toBeNull();
        const dh2Path = resolve(qualitySourceDir('dh2'), 'spray_oc7tLjpRxKGMQyqk.json');
        const dh2 = JSON.parse(readFileSync(dh2Path, 'utf8')) as { system: { mechanics?: WeaponQualityMechanicsInput; mechanicsRef?: string } };
        const dh2Mechanics = weaponQualityMechanicsFromRaw(dh2.system.mechanics);
        expect(dh2.system.mechanicsRef).toBeUndefined();
        expect(dh2Mechanics.template.avoidUntrainedBonus).toBe(20);
        expect(dh2Mechanics.template.avoidUnbracedHeavyBonus).toBe(30);
        expect(dh2Mechanics.template.angle).toBe(30);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('Toxic — Toughness test or 1d10 more damage (#769)', () => {
    it("DH2 tests at the end of the turn at −10 per X, for damage of the weapon's type", () => {
        const test = hitTestOf('dh2', 'toxic-x');
        expect(test).toMatchObject({ characteristic: 'toughness', damageThreshold: 'any', timing: 'endOfTurn' });
        expect(modifierFor(test, { level: 4 })).toBe(-40);
        expect(test.failDamage).toMatchObject({ formula: '1d10', damageType: '', ignoresArmour: false });
    });

    it('DH1, RT and DW test at −5 per point of damage, for Impact damage past armour and Toughness', () => {
        for (const line of ['dh1', 'rt', 'dw']) {
            const test = hitTestOf(line, 'toxic');
            expect(modifierFor(test, { damageSuffered: 4 })).toBe(-20);
            expect(test.failDamage).toEqual({ formula: '1d10', damageType: 'impact', ignoresArmour: true, ignoresToughness: true });
        }
    });
});

/* -------------------------------------------------------------------------- */
/*  Die operations (#303) — the descriptor that retired the name-matching      */
/* -------------------------------------------------------------------------- */

describe('weaponQualityIdentifierFromName', () => {
    it('collapses a display name to its pack identifier', () => {
        expect(weaponQualityIdentifierFromName('Tearing')).toBe('tearing');
        expect(weaponQualityIdentifierFromName('Razor Sharp')).toBe('razor-sharp');
        expect(weaponQualityIdentifierFromName('Twin-Linked')).toBe('twin-linked');
    });

    it('strips punctuation and edge separators (levelled variant names)', () => {
        expect(weaponQualityIdentifierFromName('Primitive (X)')).toBe('primitive-x');
        expect(weaponQualityIdentifierFromName('  Proven  ')).toBe('proven');
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('dieOps content is authored on the canonical RT docs (#303)', () => {
    it('Tearing declares a pre-evaluation keep-highest with one extra die', () => {
        expect(mech('tearing').dieOps).toEqual([
            { op: 'keepHighest', phase: 'preEvaluate', extraDice: 1, threshold: null, usesLevel: false, modifierKey: 'tearing' },
        ]);
    });

    it('Proven declares a levelled post-evaluation floor, on both the bare and (X) docs', () => {
        for (const id of ['proven', 'proven-x']) {
            const ops = mech(id).dieOps;
            expect(ops).toHaveLength(1);
            expect(ops[0]?.op).toBe('floor');
            expect(ops[0]?.phase).toBe('postEvaluate');
            expect(ops[0]?.usesLevel).toBe(true);
            expect(ops[0]?.modifierKey).toBe('proven');
        }
    });

    it('Primitive declares a levelled post-evaluation cap, on both the bare and (X) docs', () => {
        for (const id of ['primitive', 'primitive-x']) {
            const ops = mech(id).dieOps;
            expect(ops).toHaveLength(1);
            expect(ops[0]?.op).toBe('cap');
            expect(ops[0]?.phase).toBe('postEvaluate');
            expect(ops[0]?.usesLevel).toBe(true);
            expect(ops[0]?.modifierKey).toBe('primitive');
        }
    });

    it('leaves every other quality with an empty dieOps list', () => {
        expect(mech('accurate').dieOps).toEqual([]);
        expect(mech('melta').dieOps).toEqual([]);
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('collectWeaponQualityDieOps', () => {
    it('resolves Tearing to a pre-evaluation keep-highest op', () => {
        expect(collectWeaponQualityDieOps([{ name: 'Tearing' }])).toEqual([
            { quality: 'Tearing', op: 'keepHighest', phase: 'preEvaluate', extraDice: 1, threshold: 0, modifierKey: 'tearing' },
        ]);
    });

    it('substitutes the attack special’s (X) level as the floor / cap threshold', () => {
        expect(collectWeaponQualityDieOps([{ name: 'Proven', level: 3 }])).toEqual([
            { quality: 'Proven', op: 'floor', phase: 'postEvaluate', extraDice: 0, threshold: 3, modifierKey: 'proven' },
        ]);
        expect(collectWeaponQualityDieOps([{ name: 'Primitive', level: 7 }])).toEqual([
            { quality: 'Primitive', op: 'cap', phase: 'postEvaluate', extraDice: 0, threshold: 7, modifierKey: 'primitive' },
        ]);
    });

    it('drops a levelled floor / cap with no level in play rather than resolving a 0 threshold', () => {
        // A cap of 0 would reduce every damage die to nothing; an inert op is correct.
        expect(collectWeaponQualityDieOps([{ name: 'Primitive' }])).toEqual([]);
        expect(collectWeaponQualityDieOps([{ name: 'Proven', level: 0 }])).toEqual([]);
    });

    it('resolves a bare name through the sibling (X) doc when only that one is authored', () => {
        setWeaponQualityPayloadsForTesting({ 'felling-x': { dieOps: [{ op: 'cap', phase: 'postEvaluate', usesLevel: true, modifierKey: 'felling' }] } });
        expect(collectWeaponQualityDieOps([{ name: 'Felling', level: 2 }])).toEqual([
            { quality: 'Felling', op: 'cap', phase: 'postEvaluate', extraDice: 0, threshold: 2, modifierKey: 'felling' },
        ]);
        setWeaponQualityPayloadsForTesting(Object.fromEntries(mechanicsById));
    });

    it('falls back to the quality identifier when the descriptor names no modifier key', () => {
        setWeaponQualityPayloadsForTesting({ 'razor-sharp': { dieOps: [{ op: 'floor', phase: 'postEvaluate', threshold: 4 }] } });
        expect(collectWeaponQualityDieOps([{ name: 'Razor Sharp' }])[0]?.modifierKey).toBe('razor-sharp');
        setWeaponQualityPayloadsForTesting(Object.fromEntries(mechanicsById));
    });

    it('ignores qualities with no payload and qualities that declare no die ops', () => {
        expect(collectWeaponQualityDieOps([{ name: 'Not A Quality' }, { name: 'Accurate' }])).toEqual([]);
    });

    it('collects every declared op across a multi-quality weapon', () => {
        const ops = collectWeaponQualityDieOps([{ name: 'Tearing' }, { name: 'Proven', level: 3 }]);
        expect(ops.map((o) => o.op)).toEqual(['keepHighest', 'floor']);
    });
});

describe('applyKeepHighestToDie — Tearing term surgery', () => {
    function die(number: number, modifiers: string[] = []): DieTermLike {
        return { number, modifiers };
    }

    it('appends the extra die and keeps the original count highest', () => {
        const term = die(1);
        expect(applyKeepHighestToDie(term, 1)).toBe(true);
        expect(term).toEqual({ number: 2, modifiers: ['kh1'] });
    });

    it('keeps the ORIGINAL count on a multi-die weapon (2d10 → 3d10kh2)', () => {
        const term = die(2);
        applyKeepHighestToDie(term, 1);
        expect(term).toEqual({ number: 3, modifiers: ['kh2'] });
    });

    it('does not stack when the term already carries a kh modifier (double-apply guard)', () => {
        const term = die(2, ['kh1']);
        expect(applyKeepHighestToDie(term, 1)).toBe(false);
        expect(term).toEqual({ number: 2, modifiers: ['kh1'] });
    });

    it('is idempotent across repeated application', () => {
        const term = die(1);
        applyKeepHighestToDie(term, 1);
        applyKeepHighestToDie(term, 1);
        expect(term).toEqual({ number: 2, modifiers: ['kh1'] });
    });

    it('leaves unrelated modifiers alone and still applies', () => {
        const term = die(1, ['r1']);
        expect(applyKeepHighestToDie(term, 1)).toBe(true);
        expect(term).toEqual({ number: 2, modifiers: ['r1', 'kh1'] });
    });

    it('is a no-op for a zero-die term, a null count, or zero extra dice', () => {
        const empty = die(0);
        expect(applyKeepHighestToDie(empty, 1)).toBe(false);
        expect(empty).toEqual({ number: 0, modifiers: [] });

        const nullCount: DieTermLike = { number: null, modifiers: [] };
        expect(applyKeepHighestToDie(nullCount, 1)).toBe(false);

        const noExtra = die(2);
        expect(applyKeepHighestToDie(noExtra, 0)).toBe(false);
        expect(noExtra).toEqual({ number: 2, modifiers: [] });
    });
});

describe.skipIf(!HAS_PRIVATE_CONTENT)('resolveDieOpDamageAdjust — per-die accumulation across a multi-die weapon', () => {
    /** Sum the adjustments every op resolved for `special` contributes over `rolls` — what the engine's per-die loop does. */
    function totalAdjust(special: { name: string; level?: number }, rolls: number[]): number {
        const ops = collectWeaponQualityDieOps([special]);
        expect(ops.length).toBeGreaterThan(0);
        return ops.reduce((sum, op) => sum + rolls.reduce((dieSum, roll) => dieSum + resolveDieOpDamageAdjust(roll, op), 0), 0);
    }

    it('accumulates the Proven floor over every die below the threshold', () => {
        // 3d10 Proven(3) rolling [1, 2, 8] → +2 +1 +0 = +3
        expect(totalAdjust({ name: 'Proven', level: 3 }, [1, 2, 8])).toBe(3);
    });

    it('accumulates the Primitive cap over every die above the threshold', () => {
        // 3d10 Primitive(7) rolling [9, 10, 4] → -2 -3 +0 = -5
        expect(totalAdjust({ name: 'Primitive', level: 7 }, [9, 10, 4])).toBe(-5);
    });

    it('contributes nothing for a pre-evaluation keepHighest op', () => {
        expect(totalAdjust({ name: 'Tearing' }, [1, 10])).toBe(0);
    });
});
