import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DynamicModifierEntry, GrantedEffectEntry } from '../data/shared/modifiers-template.ts';
import {
    armOnDamagedHooks,
    collectDynamicComponents,
    collectGrantedEffects,
    collectGrantedQualities,
    collectSkillTestComponents,
    consumeArmedTestHooks,
    endBearerTurnForArmedHooks,
    mergeArmedTestHooks,
    readArmedTestHooks,
    type DynamicModifierContext,
    type DynamicModifierItemLike,
    type DynamicModifierSituation,
    evaluateScale,
    findInertTriggers,
    hookApplies,
    modeDelta,
    ownsActivatableHook,
    resolveDynamicMagnitude,
} from './dynamic-modifiers.ts';
import { evasionHookSituation } from './evasion.ts';

/** A fully-populated default hook; override only the fields under test. */
function makeHook(overrides: Partial<DynamicModifierEntry> = {}): DynamicModifierEntry {
    return {
        target: 'damage',
        targetKey: '',
        side: 'attacker',
        mode: 'add',
        value: 0,
        valueFormula: '',
        scale: { source: '', field: 'bonus', factor: 1, round: 'up', multiplier: '', min: null, max: null },
        when: 'always',
        condition: '',
        conditionValue: '',
        duration: {
            unit: 'instant',
            value: 0,
            valueFormula: '',
            sustained: false,
            upkeep: '',
            stacking: 'none',
            uses: 0,
            save: { characteristic: '', difficulty: 0 },
            aftereffect: { target: 'characteristic', targetKey: '', value: 0, valueFormula: '', durationUnit: 'instant', durationValue: 0 },
        },
        formula: '',
        label: '',
        ...overrides,
    };
}

function makeCtx(overrides: Partial<DynamicModifierContext> = {}): DynamicModifierContext {
    return {
        charBonus: { ws: 4, bs: 3, s: 5, per: 4 },
        charTotal: { ws: 45, s: 52 },
        dos: 3,
        pr: 4,
        cb: 2,
        level: 3,
        penetration: 6,
        armourPoints: 5,
        ...overrides,
    };
}

const scale = (o: Partial<DynamicModifierEntry['scale']>): DynamicModifierEntry['scale'] => ({
    source: '',
    field: 'bonus',
    factor: 1,
    round: 'up',
    multiplier: '',
    min: null,
    max: null,
    ...o,
});

describe('evaluateScale', () => {
    it('scales half a characteristic bonus rounded up (Crushing Blow / Mighty Shot shape)', () => {
        // WS bonus 4 → ceil(4 × 0.5) = 2
        expect(evaluateScale(scale({ source: 'ws', field: 'bonus', factor: 0.5, round: 'up' }), makeCtx())).toBe(2);
        // BS bonus 3 → ceil(3 × 0.5) = 2
        expect(evaluateScale(scale({ source: 'bs', field: 'bonus', factor: 0.5, round: 'up' }), makeCtx())).toBe(2);
    });

    it('reads the characteristic total when field is total', () => {
        expect(evaluateScale(scale({ source: 's', field: 'total', factor: 1, round: 'none' }), makeCtx())).toBe(52);
    });

    it('resolves the non-characteristic sources (pr, cb, level, dos, penetration, armourPoints)', () => {
        expect(evaluateScale(scale({ source: 'pr', round: 'none' }), makeCtx())).toBe(4);
        expect(evaluateScale(scale({ source: 'cb', round: 'none' }), makeCtx())).toBe(2);
        expect(evaluateScale(scale({ source: 'level', round: 'none' }), makeCtx())).toBe(3);
        expect(evaluateScale(scale({ source: 'dos', round: 'none' }), makeCtx())).toBe(3);
        expect(evaluateScale(scale({ source: 'penetration', round: 'none' }), makeCtx())).toBe(6);
        expect(evaluateScale(scale({ source: 'armourPoints', round: 'none' }), makeCtx())).toBe(5);
    });

    it('applies the product-of-two-variables multiplier (Lance = pen × DoS)', () => {
        // penetration 6 × factor 1 × dos 3 = 18
        expect(evaluateScale(scale({ source: 'penetration', factor: 1, multiplier: 'dos', round: 'none' }), makeCtx())).toBe(18);
    });

    it('clamps to min / max', () => {
        expect(evaluateScale(scale({ source: 'pr', factor: 10, round: 'none', max: 20 }), makeCtx())).toBe(20);
        expect(evaluateScale(scale({ source: 'cb', factor: 0, round: 'none', min: 1 }), makeCtx())).toBe(1);
    });

    it('honours each rounding mode', () => {
        // s bonus 5 × 0.5 = 2.5
        expect(evaluateScale(scale({ source: 's', factor: 0.5, round: 'up' }), makeCtx())).toBe(3);
        expect(evaluateScale(scale({ source: 's', factor: 0.5, round: 'down' }), makeCtx())).toBe(2);
        expect(evaluateScale(scale({ source: 's', factor: 0.5, round: 'nearest' }), makeCtx())).toBe(3);
        expect(evaluateScale(scale({ source: 's', factor: 0.5, round: 'none' }), makeCtx())).toBe(2.5);
    });

    it('returns 0 for an unscaled descriptor', () => {
        expect(evaluateScale(scale({ source: '' }), makeCtx())).toBe(0);
    });

    it('reads 0 for a source absent from the context', () => {
        expect(evaluateScale(scale({ source: 'fel', field: 'bonus', round: 'none' }), makeCtx())).toBe(0);
    });
});

describe('resolveDynamicMagnitude', () => {
    it('uses the static value when unscaled', () => {
        expect(resolveDynamicMagnitude(makeHook({ value: 3 }), makeCtx())).toBe(3);
    });
    it('uses the scale when scaled (scale wins over a stray static value)', () => {
        expect(resolveDynamicMagnitude(makeHook({ value: 99, scale: scale({ source: 'per', factor: 0.5, round: 'up' }) }), makeCtx())).toBe(2);
    });
});

describe('modeDelta — additive delta for each combine mode', () => {
    it('add returns the value verbatim', () => {
        expect(modeDelta('add', 10, 3)).toBe(3);
    });
    it('multiply returns base × (value − 1) so the total becomes base × value', () => {
        // Melta pen×2 on base pen 6 → delta 6 → total 12
        expect(modeDelta('multiply', 6, 2)).toBe(6);
        // Lance pen×DoS(3) on base pen 6 → delta 12 → total 18
        expect(modeDelta('multiply', 6, 3)).toBe(12);
    });
    it('set returns value − base so the total becomes value', () => {
        expect(modeDelta('set', 6, 10)).toBe(4);
    });
    it('min / max return null (a stat clamp, not a damage/pen delta)', () => {
        expect(modeDelta('min', 6, 2)).toBeNull();
        expect(modeDelta('max', 6, 2)).toBeNull();
    });
});

describe('hookApplies — trigger filtering', () => {
    it('always / onHit fire unconditionally', () => {
        expect(hookApplies(makeHook({ when: 'always' }), {})).toBe(true);
        expect(hookApplies(makeHook({ when: 'onHit' }), {})).toBe(true);
    });

    it('onCrit / onCharge / onParry gate on the situation flag', () => {
        expect(hookApplies(makeHook({ when: 'onCrit' }), { isCrit: true })).toBe(true);
        expect(hookApplies(makeHook({ when: 'onCrit' }), { isCrit: false })).toBe(false);
        expect(hookApplies(makeHook({ when: 'onCharge' }), { isCharge: true })).toBe(true);
        expect(hookApplies(makeHook({ when: 'onParry' }), {})).toBe(false);
    });

    it('atRangeBand / onAction match their conditionValue', () => {
        expect(hookApplies(makeHook({ when: 'atRangeBand', conditionValue: 'point-blank' }), { rangeBand: 'point-blank' })).toBe(true);
        expect(hookApplies(makeHook({ when: 'atRangeBand', conditionValue: 'point-blank' }), { rangeBand: 'short' })).toBe(false);
        expect(hookApplies(makeHook({ when: 'onAction', conditionValue: 'All Out Attack' }), { action: 'All Out Attack' })).toBe(true);
    });

    it('condition predicates gate melee/ranged, whileState, vsType, action', () => {
        expect(hookApplies(makeHook({ condition: 'melee' }), { isMelee: true })).toBe(true);
        expect(hookApplies(makeHook({ condition: 'melee' }), { isRanged: true })).toBe(false);
        expect(hookApplies(makeHook({ condition: 'ranged' }), { isRanged: true })).toBe(true);
        expect(hookApplies(makeHook({ condition: 'whileState', conditionValue: 'fatigued' }), { states: ['fatigued'] })).toBe(true);
        expect(hookApplies(makeHook({ condition: 'whileState', conditionValue: 'fatigued' }), { states: [] })).toBe(false);
        expect(hookApplies(makeHook({ condition: 'vsType', conditionValue: 'daemon' }), { targetTags: ['daemon'] })).toBe(true);
        expect(hookApplies(makeHook({ condition: 'action', conditionValue: 'Charge' }), { action: 'Charge' })).toBe(true);
    });

    it('requires BOTH timing and predicate to match', () => {
        const hook = makeHook({ when: 'onCrit', condition: 'ranged' });
        expect(hookApplies(hook, { isCrit: true, isRanged: true })).toBe(true);
        expect(hookApplies(hook, { isCrit: true, isRanged: false })).toBe(false);
        expect(hookApplies(hook, { isCrit: false, isRanged: true })).toBe(false);
    });

    it('scopes a target condition to ITS axis once the situation supplies the grouping (#518)', () => {
        const axes = { vsType: ['daemon'], vsFaction: ['blood-pact'], vsAlignment: ['khorne'] };
        expect(hookApplies(makeHook({ condition: 'vsType', conditionValue: 'daemon' }), { targetTagAxes: axes })).toBe(true);
        // The faction tag is on the target, but not on the axis `vsType` names.
        expect(hookApplies(makeHook({ condition: 'vsType', conditionValue: 'blood-pact' }), { targetTagAxes: axes })).toBe(false);
        expect(hookApplies(makeHook({ condition: 'vsFaction', conditionValue: 'blood-pact' }), { targetTagAxes: axes })).toBe(true);
        expect(hookApplies(makeHook({ condition: 'vsAlignment', conditionValue: 'khorne' }), { targetTagAxes: axes })).toBe(true);
    });

    it('slugs the authored value so casing and spacing never decide a match (#518)', () => {
        for (const authored of ['Blood Pact', 'blood-pact', 'BLOOD  PACT']) {
            expect(hookApplies(makeHook({ condition: 'vsFaction', conditionValue: authored }), { targetTags: ['blood-pact'] })).toBe(true);
        }
        expect(hookApplies(makeHook({ condition: 'whileState', conditionValue: 'On Fire' }), { states: ['on-fire'] })).toBe(true);
        expect(hookApplies(makeHook({ when: 'atRangeBand', conditionValue: 'Point Blank' }), { rangeBand: 'point-blank' })).toBe(true);
    });

    it('specializationMode gates on the owning item specialization vs the attack mode (Deathdealer)', () => {
        const hook = makeHook({ when: 'onCrit', condition: 'specializationMode' });
        // Deathdealer (Melee) on a melee crit fires; on a ranged crit it does not.
        expect(hookApplies(hook, { isCrit: true, isMelee: true }, 'Melee')).toBe(true);
        expect(hookApplies(hook, { isCrit: true, isRanged: true }, 'Melee')).toBe(false);
        // Deathdealer (Ranged) mirrors it.
        expect(hookApplies(hook, { isCrit: true, isRanged: true }, 'Ranged')).toBe(true);
        expect(hookApplies(hook, { isCrit: true, isMelee: true }, 'Ranged')).toBe(false);
        // No specialization → never fires.
        expect(hookApplies(hook, { isCrit: true, isMelee: true }, '')).toBe(false);
    });
});

describe('collectDynamicComponents', () => {
    function item(name: string, hooks: DynamicModifierEntry[]): DynamicModifierItemLike {
        return { name, system: { modifiers: { dynamicModifiers: hooks } } };
    }

    it('emits a component per firing hook with resolved value + provenance', () => {
        const items = [
            item('Crushing Blow', [makeHook({ target: 'damage', condition: 'melee', scale: scale({ source: 'ws', factor: 0.5, round: 'up' }) })]),
            item('Mighty Shot', [makeHook({ target: 'damage', condition: 'ranged', scale: scale({ source: 'bs', factor: 0.5, round: 'up' }) })]),
        ];
        const melee: DynamicModifierSituation = { isMelee: true };
        const out = collectDynamicComponents(items, makeCtx(), melee);
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ target: 'damage', value: 2, label: 'Crushing Blow', source: 'Crushing Blow', valueFormula: '' });
    });

    it('skips hooks whose trigger does not fire', () => {
        const items = [item('Deathdealer', [makeHook({ when: 'onCrit', scale: scale({ source: 'per', factor: 1, round: 'none' }) })])];
        expect(collectDynamicComponents(items, makeCtx(), { isCrit: false })).toEqual([]);
        expect(collectDynamicComponents(items, makeCtx(), { isCrit: true })).toHaveLength(1);
    });

    it('defers a dice valueFormula (value 0, formula carried) for the caller to roll', () => {
        const items = [item('Hellfire Rounds', [makeHook({ target: 'damage', value: 0, valueFormula: '1d10' })])];
        const out = collectDynamicComponents(items, makeCtx(), {});
        expect(out[0]).toMatchObject({ value: 0, valueFormula: '1d10' });
    });

    it('prefers the hook label override, falling back to the item name', () => {
        const items = [item('Big Gun', [makeHook({ label: 'Custom Bonus', value: 1 })])];
        expect(collectDynamicComponents(items, makeCtx(), {})[0]?.label).toBe('Custom Bonus');
        const items2 = [item('Big Gun', [makeHook({ label: '', value: 1 })])];
        expect(collectDynamicComponents(items2, makeCtx(), {})[0]?.label).toBe('Big Gun');
    });

    it('tolerates items with no hooks', () => {
        const bare: DynamicModifierItemLike = { name: 'Plain', system: {} };
        expect(collectDynamicComponents([bare], makeCtx(), {})).toEqual([]);
    });
});

describe('findInertTriggers', () => {
    function item(name: string, hooks: DynamicModifierEntry[]): DynamicModifierItemLike {
        return { name, system: { modifiers: { dynamicModifiers: hooks } } };
    }

    const emptyAxes = { vsType: [], vsFaction: [], vsAlignment: [] };
    const daemonAxes = { vsType: ['daemon'], vsFaction: [], vsAlignment: [] };

    it('reports a target condition whose axis carries nothing — no value could ever match', () => {
        const hook = item('Daemonbane', [makeHook({ condition: 'vsType', conditionValue: 'daemon' })]);
        expect(findInertTriggers([hook], { targetTagAxes: emptyAxes })).toEqual([{ source: 'Daemonbane', condition: 'vsType', value: 'daemon' }]);
    });

    it('reports a target condition when the situation carries no tag grouping at all', () => {
        const hook = item('Daemonbane', [makeHook({ condition: 'vsFaction', conditionValue: 'blood-pact' })]);
        expect(findInertTriggers([hook], {})).toHaveLength(1);
    });

    it('stays silent once the axis is populated — a non-match is not a defect', () => {
        const hook = item('Daemonbane', [makeHook({ condition: 'vsType', conditionValue: 'ork' })]);
        expect(findInertTriggers([hook], { targetTagAxes: daemonAxes })).toEqual([]);
    });

    it('separates "no states supplied" from "actor has no states"', () => {
        const hook = item('Berserk', [makeHook({ condition: 'whileState', conditionValue: 'frenzy' })]);
        expect(findInertTriggers([hook], {})).toHaveLength(1);
        expect(findInertTriggers([hook], { states: [] })).toEqual([]);
    });

    it('reports a rangeBand condition and an atRangeBand timing on a bandless situation', () => {
        const banded = item('Melta Surge', [makeHook({ condition: 'rangeBand', conditionValue: 'point-blank' })]);
        const timed = item('Marksman', [makeHook({ when: 'atRangeBand', conditionValue: 'extreme' })]);
        expect(findInertTriggers([banded, timed], {})).toEqual([
            { source: 'Melta Surge', condition: 'rangeBand', value: 'point-blank' },
            { source: 'Marksman', condition: 'atRangeBand', value: 'extreme' },
        ]);
        expect(findInertTriggers([banded, timed], { rangeBand: 'point-blank' })).toEqual([]);
    });

    it('scans conditional grants too — they use the same trigger primitives', () => {
        const grant: DynamicModifierItemLike = {
            name: 'Daemon Slayer',
            system: {
                modifiers: {
                    grantedEffects: [
                        {
                            kind: 'quality',
                            name: 'Felling',
                            uuid: '',
                            level: 2,
                            when: 'always',
                            condition: 'vsType',
                            conditionValue: 'daemon',
                            weaponClass: '',
                        },
                    ],
                },
            },
        };
        expect(findInertTriggers([grant], { targetTagAxes: emptyAxes })).toEqual([{ source: 'Daemon Slayer', condition: 'vsType', value: 'daemon' }]);
    });

    it('de-duplicates repeats of the same dead trigger', () => {
        const twice = item('Daemonbane', [
            makeHook({ condition: 'vsType', conditionValue: 'daemon' }),
            makeHook({ condition: 'vsType', conditionValue: 'daemon' }),
        ]);
        expect(findInertTriggers([twice], { targetTagAxes: emptyAxes })).toHaveLength(1);
    });

    it('skips defender-side hooks — they are judged on the assignment path, not this one', () => {
        const trueGrit = item('True Grit', [makeHook({ side: 'defender', target: 'critReduction', condition: 'vsType', conditionValue: 'daemon' })]);
        expect(findInertTriggers([trueGrit], { targetTagAxes: emptyAxes })).toEqual([]);
    });

    it('never reports a hook whose trigger reads an input the situation always supplies', () => {
        const plain = item('Crushing Blow', [
            makeHook({ condition: 'melee' }),
            makeHook({ when: 'onCrit' }),
            makeHook({ condition: 'action', conditionValue: 'Charge' }),
        ]);
        expect(findInertTriggers([plain], {})).toEqual([]);
    });
});

describe('ownsActivatableHook', () => {
    function item(name: string, hooks: DynamicModifierEntry[]): DynamicModifierItemLike {
        return { name, system: { modifiers: { dynamicModifiers: hooks } } };
    }

    it('finds an activatable hook by its conditionValue (Eye of Vengeance)', () => {
        const eov = item('Eye of Vengeance', [
            makeHook({ target: 'damage', condition: 'activated', conditionValue: 'eyeOfVengeance', scale: scale({ source: 'dos' }) }),
        ]);
        expect(ownsActivatableHook([eov], 'eyeOfVengeance')).toBe(true);
    });

    it('is false when no owned item carries that activatable effect', () => {
        const other = item('Mighty Shot', [makeHook({ target: 'damage', when: 'always' })]);
        expect(ownsActivatableHook([other], 'eyeOfVengeance')).toBe(false);
        expect(ownsActivatableHook([], 'eyeOfVengeance')).toBe(false);
    });

    it('does not match a non-activated hook that merely shares the conditionValue', () => {
        // A hook with the id but condition !== 'activated' is not player-activatable.
        const passive = item('Passive', [makeHook({ condition: 'whileState', conditionValue: 'eyeOfVengeance' })]);
        expect(ownsActivatableHook([passive], 'eyeOfVengeance')).toBe(false);
    });

    it('tolerates items with no hooks', () => {
        const bare: DynamicModifierItemLike = { name: 'Plain', system: {} };
        expect(ownsActivatableHook([bare], 'eyeOfVengeance')).toBe(false);
    });
});

describe('collectGrantedQualities', () => {
    function grantItem(name: string, grants: GrantedEffectEntry[]): DynamicModifierItemLike {
        return { name, system: { modifiers: { grantedEffects: grants } } };
    }
    const grant = (o: Partial<GrantedEffectEntry>): GrantedEffectEntry => ({
        kind: 'quality',
        name: 'Concussive',
        uuid: '',
        level: 2,
        when: 'onAction',
        condition: '',
        conditionValue: 'All Out Attack',
        weaponClass: '',
        ...o,
    });

    it('grants a quality (with level + provenance) when its trigger fires', () => {
        // Hammer Blow [OW/BC/DH2] → Concussive (2) on All Out Attack.
        const hammerBlow = grantItem('Hammer Blow', [grant({})]);
        const out = collectGrantedQualities([hammerBlow], { action: 'All Out Attack', isMelee: true });
        expect(out).toEqual([{ name: 'Concussive', level: 2, source: 'Hammer Blow' }]);
    });

    it('grants the per-line quality — DW authors Shocking, not Concussive', () => {
        // Same talent, DW line → Shocking (level 0). Proves the cross-line fix:
        // the quality is data, not a universal name-match.
        const dwHammerBlow = grantItem('Hammer Blow', [grant({ name: 'Shocking', level: 0 })]);
        const out = collectGrantedQualities([dwHammerBlow], { action: 'All Out Attack', isMelee: true });
        expect(out).toEqual([{ name: 'Shocking', level: 0, source: 'Hammer Blow' }]);
    });

    it('does not grant when the trigger does not fire (wrong action)', () => {
        const hammerBlow = grantItem('Hammer Blow', [grant({})]);
        expect(collectGrantedQualities([hammerBlow], { action: 'Standard Attack', isMelee: true })).toEqual([]);
    });

    it('collects grants from every owned item', () => {
        const a = grantItem('Hammer Blow', [grant({})]);
        const b = grantItem('Other', [grant({ name: 'Snares', level: 0, when: 'always', conditionValue: '' })]);
        const out = collectGrantedQualities([a, b], { action: 'All Out Attack' });
        expect(out.map((g) => g.name).sort()).toEqual(['Concussive', 'Snares']);
    });

    it('tolerates items with no grantedEffects', () => {
        const bare: DynamicModifierItemLike = { name: 'Plain', system: {} };
        expect(collectGrantedQualities([bare], { action: 'All Out Attack' })).toEqual([]);
    });

    it('ignores non-quality grant kinds — only qualities become attack specials', () => {
        // A talent-kind grant rides the same channel but must not be pushed into the
        // attack's specials list; it awaits its own consumer.
        const item = grantItem('Mixed', [grant({}), grant({ kind: 'talent', name: 'Berserk Charge', uuid: 'Compendium.wh40k-rpg.ow-talents.Item.abc' })]);
        expect(collectGrantedQualities([item], { action: 'All Out Attack', isMelee: true })).toEqual([{ name: 'Concussive', level: 2, source: 'Mixed' }]);
    });
});

describe('collectGrantedEffects', () => {
    const grant = (o: Partial<GrantedEffectEntry>): GrantedEffectEntry => ({
        kind: 'quality',
        name: 'Concussive',
        uuid: '',
        level: 2,
        when: 'onAction',
        condition: '',
        conditionValue: 'All Out Attack',
        weaponClass: '',
        ...o,
    });

    it('carries the kind and uuid through for non-quality kinds', () => {
        const uuid = 'Compendium.wh40k-rpg.dh2-traits.Item.xyz';
        const item: DynamicModifierItemLike = {
            name: 'Some Talent',
            system: { modifiers: { grantedEffects: [grant({ kind: 'trait', name: 'Fear', uuid, level: 1 })] } },
        };
        expect(collectGrantedEffects([item], { action: 'All Out Attack' })).toEqual([{ kind: 'trait', name: 'Fear', uuid, level: 1, source: 'Some Talent' }]);
    });

    it('gates every kind through the same trigger predicate', () => {
        const item: DynamicModifierItemLike = {
            name: 'Gated',
            system: { modifiers: { grantedEffects: [grant({ kind: 'condition', name: 'Stunned' })] } },
        };
        expect(collectGrantedEffects([item], { action: 'Standard Attack' })).toEqual([]);
        expect(collectGrantedEffects([item], { action: 'All Out Attack' })).toHaveLength(1);
    });
});

/* -------------------------------------------- */
/*  condition: vsActor                          */
/* -------------------------------------------- */

describe('condition: vsActor (one specific foe)', () => {
    const foeHook = makeHook({ target: 'attack', condition: 'vsActor', conditionValue: 'Actor.foe' });

    it('fires only against the actor whose UUID the hook names', () => {
        expect(hookApplies(foeHook, { targetActorUuid: 'Actor.foe' })).toBe(true);
        expect(hookApplies(foeHook, { targetActorUuid: 'Actor.other' })).toBe(false);
    });

    it('does not fire with no target, nor for a hook naming no actor', () => {
        expect(hookApplies(foeHook, {})).toBe(false);
        expect(hookApplies(makeHook({ condition: 'vsActor', conditionValue: '' }), { targetActorUuid: '' })).toBe(false);
    });
});

/* -------------------------------------------- */
/*  when: onDamaged — armed test hooks          */
/* -------------------------------------------- */

describe('when: onDamaged (armed test hooks)', () => {
    /** Penitent-style Cleansing Pain: +10 to the next test, once, until the end of the next round. */
    const cleansingPain = makeHook({
        target: 'test',
        when: 'onDamaged',
        value: 10,
        duration: { ...makeHook().duration, unit: 'rounds', value: 1, uses: 1 },
    });
    const penitent: DynamicModifierItemLike = { name: 'Penitent', system: { modifiers: { dynamicModifiers: [cleansingPain] } } };

    it('never fires on the roll in progress — it only arms', () => {
        expect(hookApplies(cleansingPain, { isCrit: true, isKill: true })).toBe(false);
        expect(collectDynamicComponents([penitent], makeCtx(), {})).toEqual([]);
    });

    it('arms only when 1+ damage was suffered after Toughness and armour', () => {
        expect(armOnDamagedHooks([penitent], makeCtx(), 0, 3)).toEqual([]);
        const armed = armOnDamagedHooks([penitent], makeCtx(), 1, 3);
        expect(armed).toEqual([{ label: 'Penitent', source: 'Penitent', value: 10, usesRemaining: 1, expiresRound: 4, turnsRemaining: null }]);
    });

    it('arms with no round bound outside combat and no use limit when uses is 0', () => {
        const unlimited = makeHook({ target: 'test', when: 'onDamaged', value: 5, label: 'Grit' });
        const item: DynamicModifierItemLike = { name: 'Gritty', system: { modifiers: { dynamicModifiers: [unlimited] } } };
        expect(armOnDamagedHooks([item], makeCtx(), 4, null)).toEqual([
            { label: 'Grit', source: 'Gritty', value: 5, usesRemaining: null, expiresRound: null, turnsRemaining: null },
        ]);
    });

    it('ignores onDamaged hooks aimed at anything but tests', () => {
        const damageHook = makeHook({ target: 'damage', when: 'onDamaged', value: 3 });
        const item: DynamicModifierItemLike = { name: 'Odd', system: { modifiers: { dynamicModifiers: [damageHook] } } };
        expect(armOnDamagedHooks([item], makeCtx(), 5, 1)).toEqual([]);
    });

    it('spends a one-use hook on the first test: +10, then gone', () => {
        const armed = armOnDamagedHooks([penitent], makeCtx(), 2, 3);
        const first = consumeArmedTestHooks(armed, 3);
        expect(first.modifiers).toEqual({ Penitent: 10 });
        expect(first.remaining).toEqual([]);
        expect(consumeArmedTestHooks(first.remaining, 3).modifiers).toEqual({});
    });

    it('applies through the end of the next round, then expires unapplied', () => {
        const armed = armOnDamagedHooks([penitent], makeCtx(), 2, 3);
        expect(consumeArmedTestHooks(armed, 4).modifiers).toEqual({ Penitent: 10 });
        expect(consumeArmedTestHooks(armed, 5)).toEqual({ modifiers: {}, remaining: [] });
    });

    it('a multi-use hook counts down', () => {
        const armed = [{ label: 'X', source: 'X', value: 5, usesRemaining: 2, expiresRound: null, turnsRemaining: null }];
        const once = consumeArmedTestHooks(armed, null);
        expect(once.remaining).toEqual([{ label: 'X', source: 'X', value: 5, usesRemaining: 1, expiresRound: null, turnsRemaining: null }]);
        expect(consumeArmedTestHooks(once.remaining, null).remaining).toEqual([]);
    });

    it('suffering damage again refreshes the hook rather than stacking it', () => {
        const old = [{ label: 'Penitent', source: 'Penitent', value: 10, usesRemaining: 1, expiresRound: 2, turnsRemaining: null }];
        const fresh = [{ label: 'Penitent', source: 'Penitent', value: 10, usesRemaining: 1, expiresRound: 5, turnsRemaining: null }];
        const other = { label: 'Grit', source: 'Gritty', value: 5, usesRemaining: null, expiresRound: null, turnsRemaining: null };
        expect(mergeArmedTestHooks([...old, other], fresh)).toEqual([other, ...fresh]);
    });

    // A DH2 supplement prints Cleansing Pain as lasting "before the end of his next turn" — a
    // `turns` duration counting the bearer's own turn-ends, not combat rounds.
    describe("a `turns` duration (until the end of the bearer's next turn)", () => {
        const nextTurn = makeHook({ target: 'test', when: 'onDamaged', value: 10, duration: { ...makeHook().duration, unit: 'turns', value: 1, uses: 1 } });
        const bearer: DynamicModifierItemLike = { name: 'Penitent', system: { modifiers: { dynamicModifiers: [nextTurn] } } };

        it('hurt outside their turn, lapses when their next turn ends', () => {
            const armed = armOnDamagedHooks([bearer], makeCtx(), 3, 2, false);
            expect(armed[0]?.turnsRemaining).toBe(1);
            expect(endBearerTurnForArmedHooks(armed)).toEqual([]);
        });

        it('hurt during their own turn, survives that turn ending and lapses after the next', () => {
            const armed = armOnDamagedHooks([bearer], makeCtx(), 3, 2, true);
            const afterThisTurn = endBearerTurnForArmedHooks(armed);
            expect(afterThisTurn).toHaveLength(1);
            expect(endBearerTurnForArmedHooks(afterThisTurn)).toEqual([]);
        });

        it('has no turn bound outside combat, and turn-ends leave unbounded hooks alone', () => {
            const outside = armOnDamagedHooks([bearer], makeCtx(), 3, null, false);
            expect(outside[0]?.turnsRemaining).toBeNull();
            expect(endBearerTurnForArmedHooks(outside)).toEqual(outside);
        });
    });

    it('reads the actor flag defensively, dropping malformed entries', () => {
        const good = { label: 'Penitent', source: 'Penitent', value: 10, usesRemaining: 1, expiresRound: null, turnsRemaining: null };
        expect(readArmedTestHooks([good, { label: 3 }, null, 'x'])).toEqual([good]);
        expect(readArmedTestHooks(undefined)).toEqual([]);
        expect(readArmedTestHooks({ not: 'an array' })).toEqual([]);
    });
});

describe('collectSkillTestComponents — hooks on one skill test (#414 onParry)', () => {
    const parryHook = makeHook({ target: 'skill', targetKey: 'parry', when: 'onParry', value: 10, label: 'Guarded Stance' });
    const alwaysParry = makeHook({ target: 'skill', targetKey: 'parry', value: 5 });
    const dodgeHook = makeHook({ target: 'skill', targetKey: 'dodge', value: 15 });
    const damageHook = makeHook({ target: 'damage', when: 'onParry', value: 3 });
    const multiplyHook = makeHook({ target: 'skill', targetKey: 'parry', when: 'onParry', mode: 'multiply', value: 2 });
    const items: DynamicModifierItemLike[] = [
        { name: 'Parry Talent', system: { modifiers: { dynamicModifiers: [parryHook, alwaysParry, damageHook, multiplyHook] } } },
        { name: 'Dodge Talent', system: { modifiers: { dynamicModifiers: [dodgeHook] } } },
    ];

    it('fires an onParry hook on the Parry test — the trigger the Parry test now sets', () => {
        const rows = collectSkillTestComponents(items, makeCtx(), evasionHookSituation('parry', []), 'parry');
        expect(rows.map((r) => [r.label, r.value])).toEqual([
            ['Guarded Stance', 10],
            ['Parry Talent', 5],
        ]);
    });

    it('a Dodge test never reaches an onParry hook', () => {
        const rows = collectSkillTestComponents(items, makeCtx(), evasionHookSituation('dodge', []), 'dodge');
        expect(rows.map((r) => [r.label, r.value])).toEqual([['Dodge Talent', 15]]);
        expect(collectSkillTestComponents(items, makeCtx(), evasionHookSituation('dodge', []), 'parry').map((r) => r.value)).toEqual([5]);
    });

    it('skips hooks on another axis and non-additive modes', () => {
        const rows = collectSkillTestComponents(items, makeCtx(), evasionHookSituation('parry', []), 'parry');
        expect(rows.every((r) => r.target === 'skill' && r.mode === 'add')).toBe(true);
    });

    it('carries the evader states, so a whileState hook gates on them', () => {
        const fatigued = makeHook({ target: 'skill', targetKey: 'parry', when: 'onParry', condition: 'whileState', conditionValue: 'fatigued', value: -10 });
        const bag: DynamicModifierItemLike[] = [{ name: 'Weary Guard', system: { modifiers: { dynamicModifiers: [fatigued] } } }];
        expect(collectSkillTestComponents(bag, makeCtx(), evasionHookSituation('parry', ['fatigued']), 'parry').map((r) => r.value)).toEqual([-10]);
        expect(collectSkillTestComponents(bag, makeCtx(), evasionHookSituation('parry', []), 'parry')).toEqual([]);
    });
});

describe('the Parry test evaluates its hooks with isParry (#414 regression)', () => {
    const source = readFileSync(resolve(__dirname, '../rolls/evasion-action-data.ts'), 'utf8');

    it('forActor folds the evader skill-test hooks, built from the evasion situation, onto the test', () => {
        expect(source).toMatch(/static async forActor\([^)]*\): Promise<EvasionActionData> \{\s*const hookRows = await evasionHookRows\(actor, skill\);/);
        expect(source).toContain('evasionHookSituation(skill, collectActorStates(actor))');
        expect(source).toContain('collectSkillTestComponents(');
        expect(source).toContain('this.#addBucket(EVASION_HOOK_BUCKET, hookRows)');
    });
});
