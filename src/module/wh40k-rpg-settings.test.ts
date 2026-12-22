/**
 * Regression tests for the DH2e character-generation defaults (#223).
 *
 * Point-buy generation must reflect DH2e RAW: a 60-point pool over a base of 25
 * (the FFG d100 family is 2d10+25). Both getters fall back to their defaults
 * when `game.settings` is unavailable (as in this unit env), so these assert the
 * RAW values directly.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYSTEM_ID } from './constants.ts';
import { createInquest } from './rules/inquest.ts';
import { WH40KSettings } from './wh40k-rpg-settings.ts';

describe('WH40KSettings generation defaults (#223)', () => {
    it('characteristic base defaults to 25 (FFG d100 2d10+25)', () => {
        expect(WH40KSettings.getCharacteristicBase()).toBe(25);
    });

    it('point-buy pool defaults to 60', () => {
        expect(WH40KSettings.getCharacteristicPointBuyPool()).toBe(60);
    });
});

/**
 * Guard for the #299 table-drive refactor of registerSettings(). The setting
 * keys, scope, config, requiresReload, default, type, choice-keys, and the
 * registration ORDER are load-bearing for migrations (Foundry persists by key;
 * order matters for first-boot defaulting). This snapshots the *structural*
 * shape of every register() call so the descriptor-loop refactor is proven
 * byte-identical. name/hint are intentionally excluded — they migrate from raw
 * English to WH40K.SETTINGS.* langpack keys in the same issue (Direction #6).
 */
type SettingValue = number | boolean | string | readonly SettingValue[];

/** The exact shape registerSettings() hands to game.settings.register(). */
interface RegisteredSettingConfig {
    name: string;
    hint: string;
    scope: 'world' | 'client';
    config: boolean;
    requiresReload?: boolean;
    default: SettingValue;
    type: NumberConstructor | BooleanConstructor | StringConstructor | ArrayConstructor;
    choices?: Record<string, string>;
}

interface CapturedSetting {
    key: string;
    scope: 'world' | 'client';
    config: boolean;
    requiresReload: boolean | undefined;
    default: string;
    type: string;
    choices: string[] | undefined;
}

function captureRegistrations(): CapturedSetting[] {
    const calls: CapturedSetting[] = [];
    const register = (namespace: string, key: string, cfg: RegisteredSettingConfig): void => {
        expect(namespace).toBe(SYSTEM_ID);
        calls.push({
            key,
            scope: cfg.scope,
            config: cfg.config,
            requiresReload: cfg.requiresReload,
            default: JSON.stringify(cfg.default),
            type: cfg.type.name,
            choices: cfg.choices !== undefined ? Object.keys(cfg.choices) : undefined,
        });
    };
    vi.stubGlobal('game', { settings: { register } });
    WH40KSettings.registerSettings();
    return calls;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('WH40KSettings.registerSettings — structural-shape guard (#299)', () => {
    it('registers every setting with stable key/scope/config/requiresReload/default/type/choices, in order', () => {
        expect(captureRegistrations()).toMatchInlineSnapshot(`
          [
            {
              "choices": undefined,
              "config": true,
              "default": "1",
              "key": "world-version",
              "requiresReload": true,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "active-effects-during-combat",
              "requiresReload": true,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "simple-attack-rolls",
              "requiresReload": true,
              "scope": "client",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "simple-psychic-rolls",
              "requiresReload": true,
              "scope": "client",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "auto-psychic-phenomena",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "auto-roll-damage",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "auto-apply-damage",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "smoke-blinds-inside",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "magazine-building",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "standard-ammo-tracking",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "require-combat-to-attack",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": false,
              "default": "[]",
              "key": "combat-presets",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Array",
            },
            {
              "choices": [
                "rt",
                "dh1",
                "dh2",
                "bc",
                "ow",
                "dw",
                "im",
              ],
              "config": true,
              "default": ""dh2"",
              "key": "primary-game-system",
              "requiresReload": true,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": [
                "homebrew",
                "raw",
              ],
              "config": true,
              "default": ""homebrew"",
              "key": "dh2-ruleset",
              "requiresReload": true,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": [
                "raw",
                "gen1",
                "gen2",
              ],
              "config": true,
              "default": ""raw"",
              "key": "degrees-mode",
              "requiresReload": false,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": [
                "auto",
                "halving",
                "flat",
                "condition",
              ],
              "config": true,
              "default": ""auto"",
              "key": "fatigue-mode",
              "requiresReload": false,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "prompt-incomplete-origin-path",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "freeform-characters",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "freeform-items",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "freeform-creation",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "in-game-record-creation",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "homebrew-self-targeting",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "roll-keep-modes",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "0",
              "key": "high-ground-band",
              "requiresReload": false,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "auto-cover-los",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "awareness-sense-split",
              "requiresReload": false,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "0",
              "key": "characteristic-offset",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "60",
              "key": "point-buy-pool",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": [
                "full",
                "display",
                "none",
              ],
              "config": true,
              "default": ""full"",
              "key": "movement-automation",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "multiple-fate-burn-per-roll",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "resync-on-ready",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "death-loot-piles",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "npc-advancement",
              "requiresReload": true,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "compendium-drop-imports-actor",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": false,
              "default": ""{}"",
              "key": "celestial-bodies",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "false",
              "key": "allow-manual-roll",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "reconcile-origin-grants-on-ready",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": false,
              "default": "60",
              "key": "warband-subtlety",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": false,
              "default": ""[]"",
              "key": "warband-inquests",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": false,
              "default": ""[]"",
              "key": "party-roll-secrets",
              "requiresReload": undefined,
              "scope": "client",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": false,
              "default": "0",
              "key": "world-time-inception",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": false,
              "default": """",
              "key": "world-time-last-advance",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": ""0.000.001.M41"",
              "key": "campaign-inception-date",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": [
                "never",
                "if-no-image",
                "ask",
                "always",
              ],
              "config": true,
              "default": ""never"",
              "key": "token-image-gen-mode",
              "requiresReload": false,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": """",
              "key": "token-image-gen-endpoint",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": """",
              "key": "token-image-gen-model",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": """",
              "key": "token-image-gen-api-key",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": ""1024x1024"",
              "key": "token-image-gen-size",
              "requiresReload": undefined,
              "scope": "world",
              "type": "String",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "100",
              "key": "apotheosis-infamy-threshold",
              "requiresReload": false,
              "scope": "world",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "attack-cues",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "attack-cue-animations",
              "requiresReload": undefined,
              "scope": "client",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "attack-cue-sounds",
              "requiresReload": undefined,
              "scope": "client",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "0.8",
              "key": "attack-cue-volume",
              "requiresReload": undefined,
              "scope": "client",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "status-visuals",
              "requiresReload": undefined,
              "scope": "client",
              "type": "Boolean",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "1",
              "key": "status-visual-intensity",
              "requiresReload": undefined,
              "scope": "client",
              "type": "Number",
            },
            {
              "choices": undefined,
              "config": true,
              "default": "true",
              "key": "blood-decals",
              "requiresReload": undefined,
              "scope": "world",
              "type": "Boolean",
            },
          ]
        `);
    });
});

describe('WH40KSettings — warband Subtlety pool (#64)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('getWarbandSubtlety returns the default when game.settings is unavailable', () => {
        // No game stub: game.settings.get throws → helper returns the default.
        expect(WH40KSettings.getWarbandSubtlety()).toBe(WH40KSettings.WARBAND_SUBTLETY_DEFAULT);
    });

    it('getWarbandSubtlety reads + clamps the stored world value to 0..max', () => {
        const cases: Array<[number | string, number]> = [
            [42, 42],
            [-5, 0],
            [250, WH40KSettings.WARBAND_SUBTLETY_MAX],
            [37.9, 37],
            ['nonsense', WH40KSettings.WARBAND_SUBTLETY_DEFAULT],
        ];
        for (const [stored, expected] of cases) {
            vi.stubGlobal('game', { settings: { get: () => stored } });
            expect(WH40KSettings.getWarbandSubtlety()).toBe(expected);
            vi.unstubAllGlobals();
        }
    });

    it('setWarbandSubtlety writes the clamped, truncated value to the world setting', async () => {
        const writes: Array<{ ns: string; key: string; value: number }> = [];
        vi.stubGlobal('game', {
            settings: {
                set: (ns: string, key: string, value: number) => {
                    // Void return — `setWarbandSubtlety` awaits this; `await undefined` is fine.
                    writes.push({ ns, key, value });
                },
            },
        });
        await WH40KSettings.setWarbandSubtlety(53.7);
        await WH40KSettings.setWarbandSubtlety(-10);
        await WH40KSettings.setWarbandSubtlety(999);
        expect(writes.map((w) => w.value)).toEqual([53, 0, WH40KSettings.WARBAND_SUBTLETY_MAX]);
        expect(writes[0]).toMatchObject({ ns: SYSTEM_ID, key: WH40KSettings.SETTINGS.warbandSubtlety });
    });

    it('rerenderSubtletyDependentSheets re-renders only rendered sheets of actors carrying the subtlety field', () => {
        const rendered: string[] = [];
        interface FakeSubtletyActor {
            system: { subtlety?: { value: number; max: number } };
            sheet: { rendered: boolean; render: () => void };
        }
        const mkActor = (name: string, hasSubtlety: boolean, isRendered: boolean): FakeSubtletyActor => ({
            system: hasSubtlety ? { subtlety: { value: 60, max: 100 } } : {},
            sheet: {
                rendered: isRendered,
                render: () => {
                    rendered.push(name);
                },
            },
        });
        const actors = [
            mkActor('dh2-open', true, true), // DH2 acolyte, sheet open → re-render
            mkActor('dh2-closed', true, false), // DH2 acolyte, sheet closed → skip
            mkActor('npc-open', false, true), // no subtlety field → skip
        ];
        vi.stubGlobal('game', { actors: { contents: actors } });
        WH40KSettings.rerenderSubtletyDependentSheets();
        expect(rendered).toEqual(['dh2-open']);
    });

    it('rerenderSubtletyDependentSheets is a no-op when game/actors are unavailable', () => {
        // No game stub at all.
        expect(() => {
            WH40KSettings.rerenderSubtletyDependentSheets();
        }).not.toThrow();
    });
});

describe('WH40KSettings — warband Inquests (#90)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('getWarbandInquests returns [] when game.settings is unavailable', () => {
        expect(WH40KSettings.getWarbandInquests()).toEqual([]);
    });

    it('getWarbandInquests returns [] for blank, unparseable or non-array JSON', () => {
        for (const stored of ['', '{not json', '{}', 42]) {
            vi.stubGlobal('game', { settings: { get: () => stored } });
            expect(WH40KSettings.getWarbandInquests()).toEqual([]);
            vi.unstubAllGlobals();
        }
    });

    it('round-trips the list through setWarbandInquests / getWarbandInquests', async () => {
        let stored = '[]';
        vi.stubGlobal('game', {
            settings: {
                get: () => stored,
                set: (_ns: string, key: string, value: string) => {
                    expect(key).toBe(WH40KSettings.SETTINGS.warbandInquests);
                    stored = value;
                },
            },
        });
        const inquests = [createInquest('q1', { target: 'Zethor', scope: 'majoris', investigationPoints: 450 })];
        await WH40KSettings.setWarbandInquests(inquests);
        expect(WH40KSettings.getWarbandInquests()).toEqual(inquests);
    });
});

describe('WH40KSettings — hidden party roll results (#785)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('are kept on the client, never in the world', () => {
        const registered = new Map<string, { scope: string }>();
        vi.stubGlobal('game', { settings: { register: (_ns: string, key: string, data: { scope: string }) => registered.set(key, data) } });
        WH40KSettings.registerSettings();
        expect(registered.get(WH40KSettings.SETTINGS.partyRollSecrets)?.scope).toBe('client');
    });

    it('round-trip, and read as none when unavailable or unparseable', async () => {
        expect(WH40KSettings.getPartyRollSecrets()).toEqual([]);
        let stored = '{not json';
        vi.stubGlobal('game', {
            settings: {
                get: () => stored,
                set: (_ns: string, _key: string, value: string) => {
                    stored = value;
                },
            },
        });
        expect(WH40KSettings.getPartyRollSecrets()).toEqual([]);
        const secrets = [{ id: 'p1', results: { 'Actor.gus': { roll: 21, target: 45, success: true, dos: 3, dof: 0, base: 35, components: [] } } }];
        await WH40KSettings.setPartyRollSecrets(secrets);
        expect(WH40KSettings.getPartyRollSecrets()).toEqual(secrets);
    });
});

describe('WH40KSettings — campaign-inception world-time stamp (#487)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('getWorldTimeInception returns the default (0) when game.settings is unavailable', () => {
        expect(WH40KSettings.getWorldTimeInception()).toBe(WH40KSettings.WORLD_TIME_INCEPTION_DEFAULT);
        expect(WH40KSettings.WORLD_TIME_INCEPTION_DEFAULT).toBe(0);
    });

    it('getWorldTimeInception reads + truncates the stored world value; junk → default', () => {
        const cases: Array<[number | string, number]> = [
            [0, 0],
            [86_400, 86_400],
            [90_061.9, 90_061],
            [-3_600, -3_600],
            ['nonsense', WH40KSettings.WORLD_TIME_INCEPTION_DEFAULT],
        ];
        for (const [stored, expected] of cases) {
            vi.stubGlobal('game', { settings: { get: () => stored } });
            expect(WH40KSettings.getWorldTimeInception()).toBe(expected);
            vi.unstubAllGlobals();
        }
    });

    it('setWorldTimeInception writes the truncated stamp to the world setting', async () => {
        const writes: Array<{ ns: string; key: string; value: number }> = [];
        vi.stubGlobal('game', {
            settings: {
                set: (ns: string, key: string, value: number) => {
                    writes.push({ ns, key, value });
                },
            },
        });
        await WH40KSettings.setWorldTimeInception(172_800.7);
        await WH40KSettings.setWorldTimeInception(Number.NaN);
        expect(writes.map((w) => w.value)).toEqual([172_800, WH40KSettings.WORLD_TIME_INCEPTION_DEFAULT]);
        expect(writes[0]).toMatchObject({ ns: SYSTEM_ID, key: WH40KSettings.SETTINGS.worldTimeInception });
    });
});

/**
 * Parameterized coverage for every WH40KSettings value-space accessor — the
 * "system parameters" (homebrew toggle, combat/automation flags, generation
 * tunables, primary game line). Each accessor is confirmed across its FULL
 * value space: every valid stored value, invalid input, and the
 * pre-registration safe default (no `game` global) that every accessor
 * guarantees so DataModel prep can read it during early boot.
 */
describe('WH40KSettings — system-parameter value spaces (parameterized)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** The value space a stored setting can take across these accessors. */
    type StoredSettingValue = boolean | number | string | undefined;

    /** Stub game.settings.get to return `value` for any setting key. */
    function stubSetting(value: StoredSettingValue): void {
        vi.stubGlobal('game', { settings: { get: (): StoredSettingValue => value } });
    }

    // --- Booleans ON by default (read as `!== false`) ---
    const defaultOnBooleans: ReadonlyArray<readonly [string, () => boolean]> = [
        ['isAutoRollDamageEnabled', () => WH40KSettings.isAutoRollDamageEnabled()],
        ['isCombatRequiredToAttack', () => WH40KSettings.isCombatRequiredToAttack()],
        ['isOriginPathPromptEnabled', () => WH40KSettings.isOriginPathPromptEnabled()],
    ];
    describe.each(defaultOnBooleans)('%s — default-on (!== false)', (_name, read) => {
        const cases: ReadonlyArray<readonly [boolean | undefined, boolean]> = [
            [true, true],
            [false, false],
            [undefined, true],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(read()).toBe(expected);
        });
        it('pre-registration (no game) → true', () => {
            expect(read()).toBe(true);
        });
    });

    // --- Booleans OFF by default (read as `=== true`) ---
    const defaultOffBooleans: ReadonlyArray<readonly [string, () => boolean]> = [
        ['isAutoApplyDamageEnabled', () => WH40KSettings.isAutoApplyDamageEnabled()],
        ['isMultipleFateBurnAllowed', () => WH40KSettings.isMultipleFateBurnAllowed()],
        ['isFreeformCharactersEnabled', () => WH40KSettings.isFreeformCharactersEnabled()],
        ['isFreeformItemsEnabled', () => WH40KSettings.isFreeformItemsEnabled()],
        ['isInGameRecordCreation', () => WH40KSettings.isInGameRecordCreation()],
        ['isFreeformCreation', () => WH40KSettings.isFreeformCreation()],
    ];
    describe.each(defaultOffBooleans)('%s — default-off (=== true)', (_name, read) => {
        const cases: ReadonlyArray<readonly [boolean | undefined, boolean]> = [
            [true, true],
            [false, false],
            [undefined, false],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(read()).toBe(expected);
        });
        it('pre-registration (no game) → false', () => {
            expect(read()).toBe(false);
        });
    });

    // --- freeformOwnedGate (#571): owned copies gate on the bypass, world copies don't ---
    describe('freeformOwnedGate', () => {
        it('always allows a world / compendium copy (not owned)', () => {
            stubSetting(false);
            expect(WH40KSettings.freeformOwnedGate(false)).toBe(true);
            stubSetting(true);
            expect(WH40KSettings.freeformOwnedGate(false)).toBe(true);
        });
        it('gates an owned copy on the freeform-characters setting', () => {
            stubSetting(true);
            expect(WH40KSettings.freeformOwnedGate(true)).toBe(true);
            stubSetting(false);
            expect(WH40KSettings.freeformOwnedGate(true)).toBe(false);
        });
        it('locks an owned copy pre-registration (no game)', () => {
            expect(WH40KSettings.freeformOwnedGate(true)).toBe(false);
        });

        // Each gate reads its own setting: equipment (Freeform Item Editing) and content
        // (Freeform Character Editing) open independently; 'none' never gates.
        function stubSettings(values: Record<string, boolean>): void {
            vi.stubGlobal('game', { settings: { get: (_scope: string, key: string): StoredSettingValue => values[key] ?? false } });
        }
        it('gates owned equipment on freeform-items, not freeform-characters', () => {
            stubSettings({ 'freeform-items': true, 'freeform-characters': false });
            expect(WH40KSettings.freeformOwnedGate(true, 'freeformItems')).toBe(true);
            expect(WH40KSettings.freeformOwnedGate(true, 'freeformCharacters')).toBe(false);
            stubSettings({ 'freeform-items': false, 'freeform-characters': true });
            expect(WH40KSettings.freeformOwnedGate(true, 'freeformItems')).toBe(false);
            expect(WH40KSettings.freeformOwnedGate(true, 'freeformCharacters')).toBe(true);
        });
        it("never gates an item type whose gate is 'none', and never a world copy", () => {
            stubSettings({});
            expect(WH40KSettings.freeformOwnedGate(true, 'none')).toBe(true);
            expect(WH40KSettings.freeformOwnedGate(false, 'freeformItems')).toBe(true);
        });
    });

    // --- Enum: movement automation (full | display | none) ---
    describe('getMovementAutomation', () => {
        const cases: ReadonlyArray<readonly [string, 'full' | 'display' | 'none']> = [
            ['full', 'full'],
            ['display', 'display'],
            ['none', 'none'],
            ['nonsense', 'full'],
            ['', 'full'],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(WH40KSettings.getMovementAutomation()).toBe(expected);
        });
        it('pre-registration → full', () => {
            expect(WH40KSettings.getMovementAutomation()).toBe('full');
        });
    });

    // --- Enum: degrees-of-success mode (gen1 | gen2 | raw) ---
    describe('getDegreesMode', () => {
        const cases: ReadonlyArray<readonly [string, 'gen1' | 'gen2' | 'raw']> = [
            ['gen1', 'gen1'],
            ['gen2', 'gen2'],
            ['raw', 'raw'],
            ['nonsense', 'raw'],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(WH40KSettings.getDegreesMode()).toBe(expected);
        });
        it('pre-registration → raw', () => {
            expect(WH40KSettings.getDegreesMode()).toBe('raw');
        });
    });

    // --- The homebrew toggle: ruleset (raw | homebrew) + isHomebrew ---
    describe('getRuleset / isHomebrew (homebrew toggle)', () => {
        const cases: ReadonlyArray<readonly [string, 'raw' | 'homebrew', boolean]> = [
            ['raw', 'raw', false],
            ['homebrew', 'homebrew', true],
            ['nonsense', 'homebrew', true],
        ];
        it.each(cases)('stored %p → ruleset %p, isHomebrew %p', (stored, ruleset, homebrew) => {
            stubSetting(stored);
            expect(WH40KSettings.getRuleset()).toBe(ruleset);
            expect(WH40KSettings.isHomebrew()).toBe(homebrew);
        });
        it('pre-registration → homebrew (the safe default)', () => {
            expect(WH40KSettings.getRuleset()).toBe('homebrew');
            expect(WH40KSettings.isHomebrew()).toBe(true);
        });
    });

    // --- Number: characteristic offset → base (25 + offset), truncated ---
    describe('getCharacteristicOffset / getCharacteristicBase', () => {
        const cases: ReadonlyArray<readonly [number | string, number, number]> = [
            [0, 0, 25],
            [5, 5, 30],
            [-5, -5, 20],
            [2.9, 2, 27],
            ['nonsense', 0, 25],
        ];
        it.each(cases)('stored %p → offset %p, base %p', (stored, offset, base) => {
            stubSetting(stored);
            expect(WH40KSettings.getCharacteristicOffset()).toBe(offset);
            expect(WH40KSettings.getCharacteristicBase()).toBe(base);
        });
        it('pre-registration → offset 0, base 25', () => {
            expect(WH40KSettings.getCharacteristicOffset()).toBe(0);
            expect(WH40KSettings.getCharacteristicBase()).toBe(25);
        });
    });

    // --- Number: point-buy pool (non-negative integer, default 60) ---
    describe('getCharacteristicPointBuyPool', () => {
        const cases: ReadonlyArray<readonly [number | string, number]> = [
            [60, 60],
            [0, 0],
            [-10, 0],
            [80.9, 80],
            ['nonsense', 60],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(WH40KSettings.getCharacteristicPointBuyPool()).toBe(expected);
        });
        it('pre-registration → 60', () => {
            expect(WH40KSettings.getCharacteristicPointBuyPool()).toBe(60);
        });
    });

    // --- Number: BC apotheosis Infamy threshold (non-negative integer, default 100) ---
    describe('getApotheosisInfamyThreshold', () => {
        const cases: ReadonlyArray<readonly [number | string, number]> = [
            [100, 100],
            [75, 75],
            [-5, 0],
            [90.6, 90],
            ['nonsense', 100],
        ];
        it.each(cases)('stored %p → %p', (stored, expected) => {
            stubSetting(stored);
            expect(WH40KSettings.getApotheosisInfamyThreshold()).toBe(expected);
        });
        it('pre-registration → 100', () => {
            expect(WH40KSettings.getApotheosisInfamyThreshold()).toBe(100);
        });
    });

    // --- Primary game line: every one of the 7 systems + invalid → dh2 ---
    describe('getPrimaryGameSystem (per game line)', () => {
        const lines: ReadonlyArray<readonly [string]> = [['dh2'], ['dh1'], ['rt'], ['bc'], ['ow'], ['dw'], ['im']];
        it.each(lines)('stored %p resolves to itself', (id) => {
            stubSetting(id);
            expect(WH40KSettings.getPrimaryGameSystem()).toBe(id);
        });
        const invalid: ReadonlyArray<readonly [string]> = [['nonsense'], ['']];
        it.each(invalid)('invalid %p → dh2', (id) => {
            stubSetting(id);
            expect(WH40KSettings.getPrimaryGameSystem()).toBe('dh2');
        });
        it('pre-registration → dh2', () => {
            expect(WH40KSettings.getPrimaryGameSystem()).toBe('dh2');
        });
    });
});

describe('WH40KSettings — token image generation mode is a choice setting (#712)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(['never', 'if-no-image', 'ask', 'always'] as const)('stored %p reads as itself', (mode) => {
        vi.stubGlobal('game', { settings: { get: () => mode } });
        expect(WH40KSettings.getTokenImageGenMode()).toBe(mode);
    });

    it('an unknown or missing mode reads as never', () => {
        vi.stubGlobal('game', { settings: { get: () => 'nonsense' } });
        expect(WH40KSettings.getTokenImageGenMode()).toBe('never');
        vi.unstubAllGlobals();
        expect(WH40KSettings.getTokenImageGenMode()).toBe('never');
    });
});

describe('WH40KSettings — accessors for the former direct callers (#712)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** Stub one stored value per key; any other key throws like an unregistered setting. */
    function stub(stored: Record<string, boolean | number | object>): void {
        vi.stubGlobal('game', {
            settings: {
                get: (_ns: string, key: string): boolean | number | object => {
                    const value = new Map(Object.entries(stored)).get(key);
                    if (value === undefined) throw new Error(`"wh40k-rpg.${key}" is not a registered game setting`);
                    return value;
                },
            },
        });
    }

    it('each reads its own key', () => {
        stub({
            'death-loot-piles': false,
            'resync-on-ready': false,
            'active-effects-during-combat': false,
            'simple-attack-rolls': true,
            'simple-psychic-rolls': true,
            'auto-psychic-phenomena': false,
            'reconcile-origin-grants-on-ready': false,
            'world-version': 7,
        });
        expect(WH40KSettings.isDeathLootPilesEnabled()).toBe(false);
        expect(WH40KSettings.isResyncOnReadyEnabled()).toBe(false);
        expect(WH40KSettings.isActiveEffectsDuringCombatEnabled()).toBe(false);
        expect(WH40KSettings.isSimpleAttackRolls()).toBe(true);
        expect(WH40KSettings.isSimplePsychicRolls()).toBe(true);
        expect(WH40KSettings.isAutoPsychicPhenomenaEnabled()).toBe(false);
        expect(WH40KSettings.isOriginGrantReconcileEnabled()).toBe(false);
        expect(WH40KSettings.getWorldVersion()).toBe(7);
    });

    it('fall back to their defaults before registration', () => {
        expect(WH40KSettings.isDeathLootPilesEnabled()).toBe(true);
        expect(WH40KSettings.isResyncOnReadyEnabled()).toBe(true);
        expect(WH40KSettings.isActiveEffectsDuringCombatEnabled()).toBe(true);
        expect(WH40KSettings.isAutoPsychicPhenomenaEnabled()).toBe(true);
        expect(WH40KSettings.isOriginGrantReconcileEnabled()).toBe(true);
        expect(WH40KSettings.getWorldVersion()).toBe(1);
        expect(WH40KSettings.getCombatPresets()).toEqual([]);
    });

    it('getCombatPresets returns a copy, and rejects a stored list that is not presets', () => {
        const presets = [{ id: 'p1', name: 'Hive Ganger' }];
        stub({ 'combat-presets': presets });
        const read = WH40KSettings.getCombatPresets();
        expect(read).toEqual(presets);
        // Emptying the returned list leaves the stored one intact.
        read.splice(0);
        expect(WH40KSettings.getCombatPresets()).toHaveLength(1);
        stub({ 'combat-presets': [{ name: 'no id' }] });
        expect(WH40KSettings.getCombatPresets()).toEqual([]);
    });
});
