import type { Page } from '@playwright/test';
import { assertFlowResults } from './lib/flow-assert';
import { joinOrSkip } from './lib/join';
import { test } from './lib/test';

/**
 * Tier B coverage of the *second* batch of pure-logic modules under
 * `src/module/rules/*` — the canonical RAW resolvers (difficulty ladder,
 * scatter, surprise, retry, two-weapon, untrained, pinning,
 * fatigue, fear, hit-locations, hazards, healing, attack-options) that
 * `rules-engine.spec.ts` does NOT touch. Like that spec, every module
 * here is at 0% Tier B function coverage before this lands because no
 * other Tier B test imports it directly: the system code reaches these
 * resolvers through Actor / Item methods that take other branches in
 * headless mode (no canvas, no chat-message post-render). This spec
 * dynamic-imports each module and drives its canonical entry points
 * against synthetic inputs so the v8 coverage capture lights up every
 * export.
 *
 * Modules exercised:
 *   - `difficulties.ts` — `rollDifficulties` (the localised ladder map).
 *   - `scatter.ts` — `buildScatterVector` (clamp branches),
 *     `scaleScatterForArea` (cap), `labelForDirection`.
 *   - `surprise.ts` — `surpriseHasExpired`, `canActThisRound`,
 *     `canUseReactions` (round-1 vs round-2+ branches).
 *   - `trying-again.ts` — `getTryAgainAdvice` (no-retry +
 *     cumulative-penalty skill sets).
 *   - `two-weapon-fighting.ts` — `resolveTwoWeaponPenalties` (melee +
 *     ranged + talent-gated branches).
 *   - `untrained-skill.ts` — `resolveUntrainedTarget` (trained / basic /
 *     advanced / halved / alt-characteristic branches).
 *   - `pinning.ts` — `resolvePinningTest`, `resolveEscapePinningTest`
 *     (cover / not-being-shot-at bonus, non-stacking).
 *   - `fatigue.ts` — `getFatigueThreshold`, `isFatigueUnconscious`,
 *     `isCharacteristicHalvedByFatigue`.
 *   - `fear.ts` — `getFearTestPenalty`, `resolveFearTest`,
 *     `getShockTableRollModifier`.
 *   - `hit-locations.ts` — `reverseAttackRollDigits`,
 *     `getHitLocationForRoll`, `hitDropdown`.
 *   - `hazards.ts` — `getFallingDamageBonus`, `getFallingDamageFormula`,
 *     `resolveSuffocation` (per-metre vs DH1 table falling; conserving vs
 *     strenuous breath and the per-line endgame).
 *   - `healing.ts` — `getDamageTier`, `getNaturalHealingDays`.
 *   - `attack-options.ts` — `getAvailableAttackModes`,
 *     `getSituationalModifiers`, `getAimModifier`.
 *
 * Each flow records `rule-pure.flow::<name>`. Keys MUST match the
 * RULE_PURE_FLOWS constant in scripts/e2e-coverage.mjs — that is the
 * coverage denominator and must agree with the recordCoverage keys here.
 */

const RULE_PURE_FLOWS = [
    'difficulties-rollDifficulties',
    'scatter-buildVector',
    'scatter-scaleForArea',
    'scatter-labelForDirection',
    'surprise-hasExpired',
    'surprise-canActThisRound',
    'surprise-canUseReactions',
    'trying-again-advice',
    'two-weapon-penalties',
    'untrained-skill-target',
    'pinning-resolveTest',
    'pinning-escapeTest',
    'fatigue-threshold',
    'fatigue-unconscious',
    'fatigue-characteristic-halved',
    'fear-testPenalty',
    'fear-resolveTest',
    'fear-shockTableModifier',
    'hit-locations-reverseDigits',
    'hit-locations-forRoll',
    'hit-locations-dropdown',
    'hazards-fallingBonus',
    'hazards-fallingFormula',
    'hazards-suffocation',
    'healing-damageTier',
    'healing-naturalDays',
    'attack-options-availableModes',
    'attack-options-situationalModifiers',
    'attack-options-aimModifier',
] as const;

type FlowName = (typeof RULE_PURE_FLOWS)[number];

interface FlowResult {
    name: FlowName;
    ok: boolean;
    detail: string | null;
}

async function probeRules(page: Page): Promise<{ results: FlowResult[] }> {
    const results = await page.evaluate(async (): Promise<FlowResult[]> => {
        // Runtime-loaded module surfaces. Each module is dynamic-imported by
        // name; the interfaces below describe exactly the exports the probe
        // touches, so the comparisons downstream stay fully typed.
        interface ScatterVector {
            direction: number;
            metres: number;
        }
        interface AttackMode {
            available?: boolean;
        }
        interface WeaponSystem {
            attack?: { rateOfFire?: { semi?: number; full?: number } };
        }
        interface RuleModules {
            'difficulties': { rollDifficulties: () => Record<string, string> };
            'scatter': {
                buildScatterVector: (direction: number, metres: number) => ScatterVector;
                scaleScatterForArea: (radius: number) => number;
                labelForDirection: (direction: number) => string;
                DIRECTION_LABELS: readonly string[];
            };
            'surprise': {
                surpriseHasExpired: (round: number) => boolean;
                canActThisRound: (surprised: boolean, round: number) => boolean;
                canUseReactions: (surprised: boolean, round: number) => boolean;
            };
            'trying-again': {
                getTryAgainAdvice: (skill: string, priorAttempts: number) => { blocksByConvention: boolean; cumulativePenalty: number };
            };
            'two-weapon-fighting': {
                resolveTwoWeaponPenalties: (input: { isMelee: boolean; talents: Array<{ identifier: string; specialization: string }> }) => {
                    mainPenalty: number;
                    offPenalty: number;
                };
            };
            'untrained-skill': {
                resolveUntrainedTarget: (input: {
                    advance: number;
                    isBasic: boolean;
                    characteristicTotal: number;
                    halveOnNonBasic?: boolean;
                    altCharacteristicTotal?: number;
                }) => {
                    target: number;
                    untrainedAdvanced: boolean;
                    halved: boolean;
                    usedAltCharacteristic: boolean;
                };
            };
            'pinning': {
                resolvePinningTest: (input: { willpowerTotal: number; triggerModifier?: number }) => { target: number };
                resolveEscapePinningTest: (input: { willpowerTotal: number; notBeingShotAt: boolean; inCover: boolean }) => {
                    target: number;
                    favourableBonus: boolean;
                };
            };
            'fatigue': {
                /** Per-system fatigue rule sets (#114) — `halving` / `flat` / `condition`. */
                FATIGUE_MODES: Record<'halving' | 'flat' | 'condition', { threshold: string }>;
                getFatigueThreshold: (input: { toughnessBonus: number; willpowerBonus: number }, def: { threshold: string }) => number;
                isFatigueUnconscious: (input: { toughnessBonus: number; willpowerBonus: number; fatigueLevel: number }, def: { threshold: string }) => boolean;
                isCharacteristicHalvedByFatigue: (fatigueLevel: number, threshold: number) => boolean;
            };
            'fear': {
                getFearTestPenalty: (fearRating: number) => number;
                resolveFearTest: (input: { willpowerTotal: number; fearRating: number }) => { isNoOp: boolean; target: number };
                getShockTableRollModifier: (fearRating: number) => number;
            };
            'hit-locations': {
                reverseAttackRollDigits: (roll: number) => number;
                getHitLocationForRoll: (roll: number) => string;
                hitDropdown: () => Record<string, string>;
                hitLocationNames: () => readonly string[];
            };
            'hazards': {
                getFallingDamageBonus: (metres: number, line: string) => number | null;
                getFallingDamageFormula: (metres: number, line: string) => string;
                resolveSuffocation: (input: { toughnessBonus: number; strenuous: boolean; line: string }) => {
                    allotment: { count: number; unit: string; strenuousUnsupported: boolean };
                    endgame: string;
                    roundsUntilDeath: number;
                } | null;
            };
            'healing': {
                getDamageTier: (input: { woundsValue: number; woundsMax: number; criticalDamage: number; toughnessBonus: number }) => string;
                getNaturalHealingDays: (tier: string) => number;
            };
            'attack-options': {
                getAvailableAttackModes: (weapon: { isRanged: boolean; system: WeaponSystem }) => AttackMode[];
                getSituationalModifiers: (isRanged: boolean) => readonly { label?: string }[];
                getAimModifier: (mode: string) => number;
            };
        }
        type ImportError = { __importError: string };
        type Loaded<T> = T | ImportError;
        const isImportError = <T>(m: Loaded<T>): m is ImportError => typeof (m as ImportError).__importError === 'string';

        const out: FlowResult[] = [];
        const record = (name: FlowName, ok: boolean, detail: string | null = null): void => {
            out.push({ name, ok, detail });
        };

        const base = `${'/systems/wh40k-rpg'}/module/rules`;
        const loadModule = async <K extends keyof RuleModules>(name: K): Promise<Loaded<RuleModules[K]>> => {
            try {
                // eslint-disable-next-line no-restricted-syntax -- boundary: dynamic runtime import of compiled module, shape asserted via RuleModules
                return (await import(`${base}/${name}.js`)) as RuleModules[K];
            } catch (err) {
                return { __importError: err instanceof Error ? err.message : String(err) };
            }
        };
        const guarded = (name: FlowName, fn: () => boolean | string): void => {
            try {
                const r = fn();
                if (typeof r === 'string') record(name, false, r);
                else record(name, r, null);
            } catch (err) {
                record(name, false, err instanceof Error ? err.message : String(err));
            }
        };

        // ---------- difficulties ----------
        const difficulties = await loadModule('difficulties');
        if (isImportError(difficulties)) {
            record('difficulties-rollDifficulties', false, difficulties.__importError);
        } else {
            guarded('difficulties-rollDifficulties', () => {
                const ladder = difficulties.rollDifficulties();
                return ladder['0'] === 'Challenging (+0)' && Object.keys(ladder).length >= 13;
            });
        }

        // ---------- scatter ----------
        const scatter = await loadModule('scatter');
        if (isImportError(scatter)) {
            for (const k of ['scatter-buildVector', 'scatter-scaleForArea', 'scatter-labelForDirection'] as const) record(k, false, scatter.__importError);
        } else {
            guarded('scatter-buildVector', () => {
                const inRange = scatter.buildScatterVector(5, 3);
                const clampedLow = scatter.buildScatterVector(0, -3);
                const clampedHigh = scatter.buildScatterVector(99, 7);
                return (
                    inRange.direction === 5 &&
                    inRange.metres === 3 &&
                    clampedLow.direction === 1 &&
                    clampedLow.metres === 1 &&
                    clampedHigh.direction === 10 &&
                    clampedHigh.metres === 5
                );
            });
            guarded('scatter-scaleForArea', () => scatter.scaleScatterForArea(3) === 6 && scatter.scaleScatterForArea(50) === 10);
            guarded('scatter-labelForDirection', () => {
                const label = scatter.labelForDirection(1);
                return typeof label === 'string' && label.length > 0 && Array.isArray(scatter.DIRECTION_LABELS) && scatter.DIRECTION_LABELS.length === 10;
            });
        }

        // ---------- surprise ----------
        const surprise = await loadModule('surprise');
        if (isImportError(surprise)) {
            for (const k of ['surprise-hasExpired', 'surprise-canActThisRound', 'surprise-canUseReactions'] as const) record(k, false, surprise.__importError);
        } else {
            // The +30 against a surprised target is the data-driven `unawareTarget`
            // circumstance modifier; this module only bounds Surprised to its round.
            guarded('surprise-hasExpired', () => !surprise.surpriseHasExpired(1) && surprise.surpriseHasExpired(2) && surprise.surpriseHasExpired(5));
            guarded(
                'surprise-canActThisRound',
                () => surprise.canActThisRound(false, 1) && !surprise.canActThisRound(true, 1) && surprise.canActThisRound(true, 2),
            );
            guarded(
                'surprise-canUseReactions',
                () => typeof surprise.canUseReactions(true, 1) === 'boolean' && typeof surprise.canUseReactions(false, 3) === 'boolean',
            );
        }

        // ---------- trying-again ----------
        const tryingAgain = await loadModule('trying-again');
        if (isImportError(tryingAgain)) {
            record('trying-again-advice', false, tryingAgain.__importError);
        } else {
            guarded('trying-again-advice', () => {
                const first = tryingAgain.getTryAgainAdvice('inquiry', 0);
                const blocked = tryingAgain.getTryAgainAdvice('inquiry', 1);
                const cumulative = tryingAgain.getTryAgainAdvice('charm', 2);
                const neutral = tryingAgain.getTryAgainAdvice('weaponSkill', 5);
                return !first.blocksByConvention && blocked.blocksByConvention && cumulative.cumulativePenalty === -20 && neutral.cumulativePenalty === 0;
            });
        }

        // ---------- two-weapon-fighting ----------
        const twoWeapon = await loadModule('two-weapon-fighting');
        if (isImportError(twoWeapon)) {
            record('two-weapon-penalties', false, twoWeapon.__importError);
        } else {
            guarded('two-weapon-penalties', () => {
                const baseline = twoWeapon.resolveTwoWeaponPenalties({ isMelee: true, talents: [] });
                const wielder = twoWeapon.resolveTwoWeaponPenalties({ isMelee: true, talents: [{ identifier: 'twoWeaponWielder', specialization: 'Melee' }] });
                const master = twoWeapon.resolveTwoWeaponPenalties({ isMelee: false, talents: [{ identifier: 'twoWeaponMaster', specialization: 'Ranged' }] });
                return (
                    baseline.mainPenalty === -20 &&
                    baseline.offPenalty === -20 &&
                    wielder.mainPenalty === 0 &&
                    master.mainPenalty === 0 &&
                    master.offPenalty === 0
                );
            });
        }

        // ---------- untrained-skill ----------
        const untrained = await loadModule('untrained-skill');
        if (isImportError(untrained)) {
            record('untrained-skill-target', false, untrained.__importError);
        } else {
            guarded('untrained-skill-target', () => {
                const trained = untrained.resolveUntrainedTarget({ advance: 10, isBasic: true, characteristicTotal: 40 });
                const advanced = untrained.resolveUntrainedTarget({ advance: 0, isBasic: false, characteristicTotal: 35 });
                const halved = untrained.resolveUntrainedTarget({ advance: 0, isBasic: true, characteristicTotal: 35, halveOnNonBasic: true });
                const alt = untrained.resolveUntrainedTarget({ advance: 10, isBasic: true, characteristicTotal: 30, altCharacteristicTotal: 50 });
                return trained.target === 40 && advanced.untrainedAdvanced && halved.halved && alt.usedAltCharacteristic;
            });
        }

        // ---------- pinning ----------
        const pinning = await loadModule('pinning');
        if (isImportError(pinning)) {
            for (const k of ['pinning-resolveTest', 'pinning-escapeTest'] as const) record(k, false, pinning.__importError);
        } else {
            guarded('pinning-resolveTest', () => {
                const plain = pinning.resolvePinningTest({ willpowerTotal: 40 });
                const modified = pinning.resolvePinningTest({ willpowerTotal: 40, triggerModifier: -10 });
                const floored = pinning.resolvePinningTest({ willpowerTotal: 5, triggerModifier: -20 });
                return plain.target === 40 && modified.target === 30 && floored.target === 0;
            });
            guarded('pinning-escapeTest', () => {
                const noBonus = pinning.resolveEscapePinningTest({ willpowerTotal: 40, notBeingShotAt: false, inCover: false });
                const inCover = pinning.resolveEscapePinningTest({ willpowerTotal: 40, notBeingShotAt: false, inCover: true });
                const both = pinning.resolveEscapePinningTest({ willpowerTotal: 40, notBeingShotAt: true, inCover: true });
                return noBonus.target === 40 && !noBonus.favourableBonus && inCover.target === 70 && both.target === 70;
            });
        }

        // ---------- fatigue ----------
        const fatigue = await loadModule('fatigue');
        if (isImportError(fatigue)) {
            for (const k of ['fatigue-threshold', 'fatigue-unconscious', 'fatigue-characteristic-halved'] as const) record(k, false, fatigue.__importError);
        } else {
            // Both take the active per-system model def (#114): DH2 is `halving`
            // (threshold TB+WPB), so TB 4 + WPB 3 = 7. The `flat` model thresholds
            // on TB alone and `condition` has no threshold at all — asserting all
            // three is what keeps the def parameter from being ignorable again.
            const { halving, flat, condition } = fatigue.FATIGUE_MODES;
            guarded(
                'fatigue-threshold',
                () =>
                    fatigue.getFatigueThreshold({ toughnessBonus: 4, willpowerBonus: 3 }, halving) === 7 &&
                    fatigue.getFatigueThreshold({ toughnessBonus: 4, willpowerBonus: 3 }, flat) === 4 &&
                    fatigue.getFatigueThreshold({ toughnessBonus: 4, willpowerBonus: 3 }, condition) === 0,
            );
            guarded('fatigue-unconscious', () => {
                const profile = { toughnessBonus: 4, willpowerBonus: 3 };
                return (
                    !fatigue.isFatigueUnconscious({ ...profile, fatigueLevel: 7 }, halving) &&
                    fatigue.isFatigueUnconscious({ ...profile, fatigueLevel: 8 }, halving) &&
                    !fatigue.isFatigueUnconscious({ ...profile, fatigueLevel: 8 }, condition)
                );
            });
            guarded(
                'fatigue-characteristic-halved',
                () =>
                    fatigue.isCharacteristicHalvedByFatigue(2, 4) &&
                    !fatigue.isCharacteristicHalvedByFatigue(5, 4) &&
                    !fatigue.isCharacteristicHalvedByFatigue(3, 0),
            );
        }

        // ---------- fear ----------
        const fear = await loadModule('fear');
        if (isImportError(fear)) {
            for (const k of ['fear-testPenalty', 'fear-resolveTest', 'fear-shockTableModifier'] as const) record(k, false, fear.__importError);
        } else {
            guarded('fear-testPenalty', () => fear.getFearTestPenalty(2) === 10 && fear.getFearTestPenalty(10) === 30 && fear.getFearTestPenalty(-3) === 0);
            guarded('fear-resolveTest', () => {
                const noOp = fear.resolveFearTest({ willpowerTotal: 40, fearRating: 0 });
                const rated = fear.resolveFearTest({ willpowerTotal: 40, fearRating: 2 });
                const floored = fear.resolveFearTest({ willpowerTotal: 20, fearRating: 4 });
                return noOp.isNoOp && rated.target === 30 && !rated.isNoOp && floored.target === 0;
            });
            guarded('fear-shockTableModifier', () => fear.getShockTableRollModifier(1) === 0 && fear.getShockTableRollModifier(3) === 20);
        }

        // ---------- hit-locations ----------
        const hitLocations = await loadModule('hit-locations');
        if (isImportError(hitLocations)) {
            for (const k of ['hit-locations-reverseDigits', 'hit-locations-forRoll', 'hit-locations-dropdown'] as const)
                record(k, false, hitLocations.__importError);
        } else {
            guarded(
                'hit-locations-reverseDigits',
                () =>
                    hitLocations.reverseAttackRollDigits(23) === 32 &&
                    hitLocations.reverseAttackRollDigits(33) === 33 &&
                    hitLocations.reverseAttackRollDigits(6) === 60 &&
                    hitLocations.reverseAttackRollDigits(100) === 100,
            );
            guarded('hit-locations-forRoll', () => {
                const loc = hitLocations.getHitLocationForRoll(23);
                return typeof loc === 'string' && loc.length > 0;
            });
            guarded('hit-locations-dropdown', () => {
                const dd = hitLocations.hitDropdown();
                return Object.keys(dd).length > 0 && Array.isArray(hitLocations.hitLocationNames()) && hitLocations.hitLocationNames().length > 0;
            });
        }

        // ---------- hazards ----------
        const hazards = await loadModule('hazards');
        if (isImportError(hazards)) {
            for (const k of ['hazards-fallingBonus', 'hazards-fallingFormula', 'hazards-suffocation'] as const) record(k, false, hazards.__importError);
        } else {
            // 1d10 + 1 per metre (DH2); DH1 reads its falling damage table by bracket.
            guarded(
                'hazards-fallingBonus',
                () =>
                    hazards.getFallingDamageBonus(0, 'dh2') === null &&
                    hazards.getFallingDamageBonus(7, 'dh2') === 7 &&
                    hazards.getFallingDamageBonus(2, 'dh1') === null &&
                    hazards.getFallingDamageBonus(10, 'dh1') === 7 &&
                    hazards.getFallingDamageBonus(30, 'dh1') === 20 &&
                    hazards.getFallingDamageBonus(10, 'im') === null,
            );
            guarded(
                'hazards-fallingFormula',
                () =>
                    hazards.getFallingDamageFormula(0, 'dh2') === '' &&
                    hazards.getFallingDamageFormula(4, 'dh2') === '1d10+4' &&
                    hazards.getFallingDamageFormula(10, 'dh1') === '1d10+7',
            );
            // Drowning is suffocation: TB minutes conserving, 2 x TB rounds strenuous (DH2).
            guarded('hazards-suffocation', () => {
                const calm = hazards.resolveSuffocation({ toughnessBonus: 4, strenuous: false, line: 'dh2' });
                const strenuous = hazards.resolveSuffocation({ toughnessBonus: 4, strenuous: true, line: 'dh2' });
                const dh1 = hazards.resolveSuffocation({ toughnessBonus: 4, strenuous: true, line: 'dh1' });
                return (
                    calm?.allotment.count === 4 &&
                    calm.allotment.unit === 'minute' &&
                    calm.endgame === 'diesAfterTbRounds' &&
                    calm.roundsUntilDeath === 4 &&
                    strenuous?.allotment.count === 8 &&
                    strenuous.allotment.unit === 'round' &&
                    dh1?.allotment.unit === 'minute' &&
                    dh1.allotment.strenuousUnsupported &&
                    dh1.endgame === 'damagePerRound' &&
                    dh1.roundsUntilDeath === 0 &&
                    hazards.resolveSuffocation({ toughnessBonus: 4, strenuous: false, line: 'im' }) === null
                );
            });
        }

        // ---------- healing ----------
        const healing = await loadModule('healing');
        if (isImportError(healing)) {
            for (const k of ['healing-damageTier', 'healing-naturalDays'] as const) record(k, false, healing.__importError);
        } else {
            guarded(
                'healing-damageTier',
                () =>
                    // Heavily Damaged once damage exceeds twice the Toughness bonus (#792).
                    healing.getDamageTier({ woundsValue: 10, woundsMax: 10, criticalDamage: 0, toughnessBonus: 3 }) === 'unharmed' &&
                    healing.getDamageTier({ woundsValue: 4, woundsMax: 10, criticalDamage: 0, toughnessBonus: 3 }) === 'lightlyDamaged' &&
                    healing.getDamageTier({ woundsValue: 13, woundsMax: 20, criticalDamage: 0, toughnessBonus: 3 }) === 'heavilyDamaged' &&
                    healing.getDamageTier({ woundsValue: 0, woundsMax: 10, criticalDamage: 2, toughnessBonus: 3 }) === 'critical',
            );
            guarded(
                'healing-naturalDays',
                () =>
                    healing.getNaturalHealingDays('unharmed') === 0 &&
                    healing.getNaturalHealingDays('lightlyDamaged') === 1 &&
                    healing.getNaturalHealingDays('heavilyDamaged') === 7,
            );
        }

        // ---------- attack-options ----------
        const attackOptions = await loadModule('attack-options');
        if (isImportError(attackOptions)) {
            for (const k of ['attack-options-availableModes', 'attack-options-situationalModifiers', 'attack-options-aimModifier'] as const)
                record(k, false, attackOptions.__importError);
        } else {
            guarded('attack-options-availableModes', () => {
                const weapon = { isRanged: true, system: { attack: { rateOfFire: { semi: 3, full: 10 } } } };
                const ranged = attackOptions.getAvailableAttackModes(weapon);
                const melee = attackOptions.getAvailableAttackModes({ isRanged: false, system: {} });
                const first = ranged[0];
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: tsconfig.json types ranged[0] as possibly-undefined; tsconfig.test.json (eslint's program) does not
                return Array.isArray(ranged) && ranged.length > 0 && typeof first?.available === 'boolean' && Array.isArray(melee) && melee.length > 0;
            });
            guarded('attack-options-situationalModifiers', () => {
                const ranged = attackOptions.getSituationalModifiers(true);
                const melee = attackOptions.getSituationalModifiers(false);
                return Array.isArray(ranged) && ranged.length > 0 && Array.isArray(melee) && melee.length > 0;
            });
            guarded(
                'attack-options-aimModifier',
                () => typeof attackOptions.getAimModifier('full') === 'number' && attackOptions.getAimModifier('does-not-exist') === 0,
            );
        }

        return out;
    });
    return { results };
}

test.describe.serial('rules pure-logic surface — batch 2 (Tier B)', () => {
    test('every rules/* RAW resolver returns the expected value without throwing', async ({ page }) => {
        await joinOrSkip(page);

        const probe = await probeRules(page);
        assertFlowResults(probe, RULE_PURE_FLOWS, { dimension: 'rule-pure.flow', label: 'rules pure-logic' });
    });
});
