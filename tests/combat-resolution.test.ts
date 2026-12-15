import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BasicActionManager } from '../src/module/actions/basic-action-manager.ts';
import type { TargetedActionManager } from '../src/module/actions/targeted-action-manager.ts';
import type { WH40KBaseActor } from '../src/module/documents/base-actor.ts';
import type { WeaponActionData as WeaponActionDataType } from '../src/module/rolls/action-data.ts';
import type { Hit as HitType } from '../src/module/rolls/damage-data.ts';
import type { RollData as RollDataType } from '../src/module/rolls/roll-data.ts';
import { buildApplicationV2Api } from '../src/module/testing/app-v2-stub.ts';
import { seedRandom } from '../stories/mocks/extended.ts';

/**
 * Runtime modules are loaded via dynamic `import()` *after* the Foundry globals
 * are stubbed (Vitest hoists static imports above the stubs, and these module
 * graphs read `foundry.applications.api` / extend `Actor` at evaluation time).
 * Type-only imports above are erased and do not trigger module evaluation.
 */
async function loadModules(): Promise<{
    DHBasicActionManager: BasicActionManager;
    DHTargetedActionManager: TargetedActionManager;
    WH40KBaseActor: typeof WH40KBaseActor;
    Hit: typeof HitType;
    WeaponActionData: typeof WeaponActionDataType;
    RollData: typeof RollDataType;
}> {
    const [basic, targeted, baseActor, damage, action, rollData] = await Promise.all([
        import('../src/module/actions/basic-action-manager.ts'),
        import('../src/module/actions/targeted-action-manager.ts'),
        import('../src/module/documents/base-actor.ts'),
        import('../src/module/rolls/damage-data.ts'),
        import('../src/module/rolls/action-data.ts'),
        import('../src/module/rolls/roll-data.ts'),
    ]);
    return {
        DHBasicActionManager: basic.DHBasicActionManager,
        DHTargetedActionManager: targeted.DHTargetedActionManager,
        WH40KBaseActor: baseActor.WH40KBaseActor,
        Hit: damage.Hit,
        WeaponActionData: action.WeaponActionData,
        RollData: rollData.RollData,
    };
}

/**
 * Combat resolution coverage for the four reported combat bugs:
 *   1. action dispatch (actor.rollWeaponAttack → rollItem)
 *   2. target resolution (TargetedActionManager reads game.user.targets)
 *   3. hit → auto-damage trigger (ActionData.maybeAutoRollDamage)
 *   4. modifier / formula breakdown assembly (RollData.activeModifiers etc.)
 *
 * The pure breakdown logic runs without any Foundry globals. The dispatch,
 * target-resolution, and auto-damage paths touch a small number of Foundry
 * globals (game.settings, game.user.targets, ui.notifications, Roll); those
 * are stubbed below with typed shapes (no `any`).
 */

/* -------------------------------------------- */
/*  Typed global stubs                          */
/* -------------------------------------------- */

interface TokenLike {
    actor: { name: string } | null;
}
interface SettingsStub {
    // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors Foundry's game.settings.get, which is typed to return unknown
    get: (scope: string, key: string) => unknown;
}
interface TargetsStub {
    size: number;
    values: () => IterableIterator<TokenLike>;
}

/**
 * Minimal deterministic `Roll` stub for the action / damage paths: substitutes
 * `@key` params and evaluates the resulting signed integer arithmetic (dice-free
 * formulas only).
 */
class StubRoll {
    formula: string;
    total = 0;
    constructor(formula: string, params: Record<string, number> = {}) {
        this.formula = formula.replace(/@(\w+)/g, (_m, k: string) => String(params[k] ?? 0));
    }
    async evaluate(): Promise<this> {
        const tokens = this.formula.match(/[+-]?\s*\d+/g) ?? [];
        this.total = tokens.reduce((sum, tok) => sum + Number(tok.replace(/\s+/g, '')), 0);
        return Promise.resolve(this);
    }
    async render(): Promise<string> {
        return Promise.resolve('');
    }
}

function installFoundryGlobal(): void {
    const stubEnrichHTML = async (): Promise<string> => Promise.resolve('');
    const stubRenderTemplate = async (): Promise<string> => Promise.resolve('');
    vi.stubGlobal('foundry', {
        applications: {
            api: buildApplicationV2Api({ mixinShape: 'identity' }),
            handlebars: { renderTemplate: stubRenderTemplate },
            ux: { TextEditor: { implementation: { enrichHTML: stubEnrichHTML } } },
        },
        utils: { Collection: Map },
    });
    vi.stubGlobal('Roll', StubRoll);
    vi.stubGlobal('Hooks', { on: () => 0, once: () => 0, off: () => undefined, callAll: () => undefined });
    // `WH40KBaseActor extends Actor` needs a base class at module-eval time.
    class StubActor {}
    vi.stubGlobal('Actor', StubActor);
}

function installGlobals(opts: { settings?: Record<string, boolean>; targets?: TokenLike[] } = {}): { warnings: string[] } {
    installFoundryGlobal();
    const warnings: string[] = [];
    const settingsMap = opts.settings ?? {};
    const targetList = opts.targets ?? [];

    const gameStub = {
        // eslint-disable-next-line no-restricted-syntax -- boundary: mirrors Foundry's game.settings.get, which is typed to return unknown
        settings: { get: (_scope: string, key: string): unknown => settingsMap[key] } satisfies SettingsStub,
        user: {
            targets: {
                size: targetList.length,
                values: (): IterableIterator<TokenLike> => targetList[Symbol.iterator](),
            } satisfies TargetsStub,
        },
        wh40k: { log: (): void => undefined, error: (): void => undefined },
        canvas: { tokens: { controlled: [] as TokenLike[] } },
        // Player-facing warnings are langpack keys; echo them so warnings are recorded.
        i18n: { localize: (key: string): string => key, format: (key: string): string => key },
    };
    vi.stubGlobal('game', gameStub);
    vi.stubGlobal('ui', {
        notifications: {
            warn: (m: string): void => void warnings.push(m),
            info: (): void => undefined,
            error: (): void => undefined,
        },
    });
    return { warnings };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

// The first import of this module graph is cold and, on a loaded runner, outlasts the 30 s test
// timeout on its own (rel050a, rel050d, rel050g). Warm it once here so each test times only itself.
const COLD_IMPORT_TIMEOUT_MS = 120_000;
beforeAll(async () => {
    installGlobals();
    await loadModules();
    vi.unstubAllGlobals();
}, COLD_IMPORT_TIMEOUT_MS);

/* -------------------------------------------- */
/*  4. Modifier / formula breakdown assembly    */
/* -------------------------------------------- */

describe('RollData modifier/formula breakdown (audit)', () => {
    beforeEach(() => installGlobals());

    it('activeModifiers surfaces every non-zero modifier with a labelled key, dropping zeros', async () => {
        const { RollData } = await loadModules();
        const rd = new RollData();
        rd.modifiers['difficulty'] = 10;
        rd.modifiers['aim'] = 0; // zero must be dropped from the audit list
        rd.modifiers['modifier'] = -20;
        rd.modifiers['target-size'] = 10;

        const active = rd.activeModifiers;
        expect(active['DIFFICULTY']).toBe(10);
        expect(active['MODIFIER']).toBe(-20);
        expect(active['TARGET-SIZE']).toBe(10);
        expect(active['AIM']).toBeUndefined();
    });

    it('modifiedTarget = baseTarget + clamped modifier total', async () => {
        const { RollData } = await loadModules();
        const rd = new RollData();
        rd.baseTarget = 40;
        rd.modifiers['difficulty'] = 10;
        rd.modifiers['modifier'] = -30;
        await rd.calculateTotalModifiers();
        // 10 + (-30) = -20, within the ±60 cap
        expect(rd.modifierTotal).toBe(-20);
        expect(rd.modifiedTarget).toBe(20);
    });

    // Regression: the total used to be summed by a `0 + @key …` Roll formula, which
    // Foundry cannot resolve for a key outside `[-.\w]`. A talent-named modifier
    // (`Battle Drill`, `Hatred (Daemons)`) threw inside the Roll and the swallowed
    // error zeroed the entire total. The sum is now plain arithmetic.
    it('sums modifiers keyed by multi-word / bracketed source labels, never zeroing the total', async () => {
        const { RollData } = await loadModules();
        const rd = new RollData();
        rd.modifiers['difficulty'] = 10;
        rd.modifiers['Battle Drill'] = 10;
        rd.modifiers['Hatred (Daemons)'] = 10;
        rd.modifiers['modifier'] = -5;
        await rd.calculateTotalModifiers();
        expect(rd.modifierTotal).toBe(25);
        expect(rd.modifierSources.map((c) => [c.key, c.value])).toEqual([
            ['difficulty', 10],
            ['modifier', -5],
            ['Battle Drill', 10],
            ['Hatred (Daemons)', 10],
        ]);
    });
});

/* -------------------------------------------- */
/*  3. Hit → auto-damage trigger                */
/* -------------------------------------------- */

describe('ActionData.maybeAutoRollDamage (hit → auto-damage)', () => {
    async function makeWeaponAction(success: boolean): Promise<{
        action: WeaponActionDataType;
        mods: Awaited<ReturnType<typeof loadModules>>;
    }> {
        const mods = await loadModules();
        const action = new mods.WeaponActionData();
        action.rollData.success = success;
        action.rollData.dos = success ? 3 : 0;
        return { action, mods };
    }

    it('auto-rolls damage on a hit when the setting is enabled', async () => {
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();
        const calc = vi.spyOn(action, 'calculateHits').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(calc).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('does NOT auto-roll when the attack missed', async () => {
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(false);
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(post).not.toHaveBeenCalled();
    });

    it('does NOT auto-roll when the setting is disabled (manual button path preserved)', async () => {
        installGlobals({ settings: { 'auto-roll-damage': false } });
        const { action, mods } = await makeWeaponAction(true);
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(post).not.toHaveBeenCalled();
    });

    it('does NOT auto-roll for a target-only post (no roll entered yet)', async () => {
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        (action.rollData as RollDataType & { isTargetOnly?: boolean }).isTargetOnly = true;
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(post).not.toHaveBeenCalled();
    });

    it('auto-rolls against an NPC target exactly as against a character (#506)', async () => {
        // The target's TYPE must not decide whether damage rolls. Nothing in the
        // gate ladder is target-aware, so this pins that it stays that way.
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        // `Reflect.set` rather than a cast: `targetActor` is typed as a full
        // WH40KBaseActor, and the gate ladder reads none of it — the point of
        // the test is precisely that the target's shape is never consulted.
        Reflect.set(action.rollData, 'targetActor', { name: 'Aberrant Primus', type: 'dh2-npc' });
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();
        const calc = vi.spyOn(action, 'calculateHits').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(calc).toHaveBeenCalledTimes(1);
        expect(post).toHaveBeenCalledTimes(1);
    });

    it('reports a failure instead of aborting silently after the attack card posted (#506)', async () => {
        // The worst failure mode: the attack card is already in the log, then
        // nothing — and the call site awaits without a catch, so the rejection
        // became an unhandled promise rejection rather than anything actionable.
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        vi.spyOn(action, 'calculateHits').mockRejectedValue(new Error('NPC target shape'));
        const post = vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        // Must NOT reject — the manual Roll Damage button is the fallback.
        await expect(action.maybeAutoRollDamage()).resolves.toBeUndefined();

        expect(post).not.toHaveBeenCalled();
        expect(logged).toHaveBeenCalled();
        expect(String(logged.mock.calls[0]?.[0])).toMatch(/auto-damage failed/);
        logged.mockRestore();
    });

    it('is idempotent: does not re-calculate hits that already exist (no double-roll)', async () => {
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        action.damageData.hits.push(new mods.Hit());
        vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();
        const calc = vi.spyOn(action, 'calculateHits').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(calc).not.toHaveBeenCalled();
    });

    it('propagates the attack DoS onto each hit so the damage card can offer DoS replacement', async () => {
        installGlobals({ settings: { 'auto-roll-damage': true } });
        const { action, mods } = await makeWeaponAction(true);
        const hit = new mods.Hit();
        action.damageData.hits.push(hit);
        vi.spyOn(mods.DHBasicActionManager, '_postDamageCard').mockResolvedValue();

        await action.maybeAutoRollDamage();

        expect(hit.dos).toBe(3);
    });
});

/* -------------------------------------------- */
/*  2. Target resolution                        */
/* -------------------------------------------- */

describe('TargetedActionManager.getTargetToken (Foundry targeting)', () => {
    it('resolves the single targeted token from game.user.targets', async () => {
        const token: TokenLike = { actor: { name: 'Heretic' } };
        installGlobals({ targets: [token] });
        const { DHTargetedActionManager } = await loadModules();
        const resolved = DHTargetedActionManager.getTargetToken();
        expect(resolved).toBe(token);
    });

    it('returns undefined with no target (graceful zero-target handling)', async () => {
        installGlobals({ targets: [] });
        const { DHTargetedActionManager } = await loadModules();
        expect(DHTargetedActionManager.getTargetToken()).toBeUndefined();
    });

    it('warns and bails on multiple targets (graceful multi-target handling)', async () => {
        const t1: TokenLike = { actor: { name: 'A' } };
        const t2: TokenLike = { actor: { name: 'B' } };
        const { warnings } = installGlobals({ targets: [t1, t2] });
        const { DHTargetedActionManager } = await loadModules();
        expect(DHTargetedActionManager.getTargetToken()).toBeUndefined();
        expect(warnings.length).toBeGreaterThan(0);
    });
});

/* -------------------------------------------- */
/*  1. Action dispatch                          */
/* -------------------------------------------- */

describe('actor.rollWeaponAttack dispatch', () => {
    beforeEach(() => installGlobals());

    it('routes rollWeaponAttack(weaponId) through rollItem(weaponId)', async () => {
        const { WH40KBaseActor } = await loadModules();
        const calls: string[] = [];
        // Structural stand-in exercising only the two methods on the chain.
        const actor: { rollItem: (id: string) => Promise<void>; rollWeaponAttack: WH40KBaseActor['rollWeaponAttack'] } = {
            rollItem: async (id: string): Promise<void> => {
                calls.push(id);
                return Promise.resolve();
            },
            // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: invoke the real prototype method with a structural `this` to assert it delegates to rollItem
            rollWeaponAttack: WH40KBaseActor.prototype.rollWeaponAttack,
        };
        await actor.rollWeaponAttack('weapon-123', { rateOfFire: 'single' });
        expect(calls).toEqual(['weapon-123']);
    });
});

/* -------------------------------------------- */
/*  Zero-gravity Charge from the attack dialog  */
/* -------------------------------------------- */

describe('a Charge declared in the attack dialog demands the zero-gravity Agility test (#604)', () => {
    beforeEach(() => installGlobals());

    /** The arguments of the last attack's zero-g test requests. */
    let chargeArgs: boolean[][] = [];

    /** Post an attack under `actionName` and report how often the actor's zero-g test was asked for. */
    async function postAttack(actionName: string): Promise<number> {
        const { ActionData, WeaponActionData } = await import('../src/module/rolls/action-data.ts');
        const action = new WeaponActionData();
        // The attack card itself is out of scope: stub the shared post path.
        vi.spyOn(ActionData.prototype, 'performActionAndSendToChat').mockResolvedValue();
        const zeroGravityTest = vi.fn(async (_oncePerTurn: boolean): Promise<void> => Promise.resolve());
        // `Reflect.set`: the attacker is reduced to the one method the Charge path calls.
        Reflect.set(action.rollData, 'sourceActor', { rollZeroGravityManoeuvreTest: zeroGravityTest });
        Reflect.set(action.rollData, 'weapon', { system: {} });
        action.rollData.action = actionName;
        await action.performActionAndSendToChat();
        chargeArgs = zeroGravityTest.mock.calls;
        return zeroGravityTest.mock.calls.length;
    }

    it('a Charge asks the attacker for the test, once per turn (the actor decides whether the scene is in zero gravity)', async () => {
        expect(await postAttack('Charge')).toBe(1);
        expect(chargeArgs).toEqual([[true]]);
    });

    it('any other attack action does not', async () => {
        expect(await postAttack('Standard Attack')).toBe(0);
        expect(await postAttack('All Out Attack')).toBe(0);
    });
});

describe('one zero-gravity Agility test per manoeuvre per combat turn (#604)', () => {
    /** A zero-gravity DH2 actor in combat, with a recorded turn stamp, and the prompts it opened. */
    async function zeroGravityActor(): Promise<{
        actor: { rollZeroGravityManoeuvreTest: WH40KBaseActor['rollZeroGravityManoeuvreTest'] };
        prompts: () => number;
        setCombatTurn: (turn: number) => void;
    }> {
        installGlobals();
        const { WH40KBaseActor } = await loadModules();
        const { registerRollPrompts, resetRollPrompts } = await import('../src/module/rolls/roll-prompt.ts');
        const openRoll = vi.fn();
        resetRollPrompts();
        registerRollPrompts({ openRoll, openDamage: vi.fn() });
        const combat = { id: 'combat-1', started: true, round: 2, turn: 0 };
        Reflect.set(game, 'combat', combat);
        let flag: object | undefined;
        // Structural stand-in: only what the zero-gravity test reads and writes.
        const actor = {
            type: 'dh2-character',
            token: { parent: { getFlag: (): object => ({ gravity: 'zero' }) } },
            characteristics: { agility: { total: 40 } },
            getFlag: (): object | undefined => flag,
            setFlag: async (_scope: string, _key: string, value: object): Promise<void> => {
                flag = value;
                return Promise.resolve();
            },
            _buildSimpleSkillRoll: (): object => ({}),
            // eslint-disable-next-line @typescript-eslint/unbound-method -- intentional: invoke the real prototype method with a structural `this`
            rollZeroGravityManoeuvreTest: WH40KBaseActor.prototype.rollZeroGravityManoeuvreTest,
        };
        return {
            actor,
            prompts: () => openRoll.mock.calls.length,
            setCombatTurn: (turn: number) => {
                combat.turn = turn;
            },
        };
    }

    it('a Charge move mode then a Charge attack in the same turn prompts once', async () => {
        const { actor, prompts } = await zeroGravityActor();
        await actor.rollZeroGravityManoeuvreTest(true);
        await actor.rollZeroGravityManoeuvreTest(true);
        expect(prompts()).toBe(1);
    });

    it('the next turn prompts again', async () => {
        const { actor, prompts, setCombatTurn } = await zeroGravityActor();
        await actor.rollZeroGravityManoeuvreTest(true);
        setCombatTurn(1);
        await actor.rollZeroGravityManoeuvreTest(true);
        expect(prompts()).toBe(2);
    });

    it('the widget button always rolls, and still stamps the turn for the automatic prompts', async () => {
        const { actor, prompts } = await zeroGravityActor();
        await actor.rollZeroGravityManoeuvreTest(false);
        await actor.rollZeroGravityManoeuvreTest(false);
        await actor.rollZeroGravityManoeuvreTest(true);
        expect(prompts()).toBe(2);
    });
});

/* -------------------------------------------- */
/*  Determinism note                            */
/* -------------------------------------------- */

describe('seeded RNG determinism', () => {
    it('seedRandom produces a repeatable stream for deterministic assertions', () => {
        const a = seedRandom(1234);
        const b = seedRandom(1234);
        expect(a()).toBe(b());
        expect(a()).toBe(b());
    });
});
