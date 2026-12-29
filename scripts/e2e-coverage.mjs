#!/usr/bin/env node
// Coverage report for Tier B e2e tests. Three layers:
//   1. Pass/fail counts from Playwright's JSON reporter (.e2e-results.json).
//   2. Per-dimension surface coverage % (covered surfaces / enumerable).
//      Inputs: .e2e-inventory.json + .e2e-runtime-coverage.jsonl.
//   3. Real source-code coverage on src/module/**/*.ts (lines, statements,
//      functions, branches) — computed by scripts/e2e-source-coverage.mjs
//      from per-test v8 dumps in .e2e-raw-coverage/.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const RESULTS = '.e2e-results.json';
const INVENTORY = '.e2e-inventory.json';
const RUNTIME = '.e2e-runtime-coverage.jsonl';
const OUTPUT = '.e2e-coverage.json';

if (!existsSync(RESULTS)) {
    console.error(`e2e:coverage — ${RESULTS} missing. Run \`pnpm test:e2e\` first.`);
    process.exit(2);
}

// --- pass/fail roll-up from Playwright JSON ---
const report = JSON.parse(readFileSync(RESULTS, 'utf8'));
let passed = 0;
let failed = 0;
let skipped = 0;
let timedOut = 0;
const perSpec = {};

function walk(suites) {
    if (!Array.isArray(suites)) return;
    for (const suite of suites) {
        const file = suite.file ?? 'unknown';
        for (const spec of suite.specs ?? []) {
            for (const test of spec.tests ?? []) {
                const last = test.results?.[test.results.length - 1];
                const status = last?.status ?? 'unknown';
                perSpec[file] ??= { passed: 0, failed: 0, skipped: 0, timedOut: 0 };
                if (status === 'passed') {
                    passed++;
                    perSpec[file].passed++;
                } else if (status === 'failed') {
                    failed++;
                    perSpec[file].failed++;
                } else if (status === 'skipped') {
                    skipped++;
                    perSpec[file].skipped++;
                } else if (status === 'timedOut') {
                    timedOut++;
                    perSpec[file].timedOut++;
                }
            }
        }
        walk(suite.suites);
    }
}
walk(report.suites);

// --- per-dimension coverage % from inventory + runtime tracker ---
let inventory = null;
if (existsSync(INVENTORY)) {
    try {
        inventory = JSON.parse(readFileSync(INVENTORY, 'utf8'));
    } catch (err) {
        console.warn(`e2e:coverage — ignoring malformed ${INVENTORY}: ${err.message}`);
    }
}

const covered = {}; // { dimension: Set<key> }
if (existsSync(RUNTIME)) {
    const lines = readFileSync(RUNTIME, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
        try {
            const { dimension, key } = JSON.parse(line);
            covered[dimension] ??= new Set();
            covered[dimension].add(key);
        } catch {
            /* skip bad line */
        }
    }
}

const dimensions = {};
function recordDimension(name, coveredSet, enumerableSet) {
    const c = coveredSet ?? new Set();
    const t = new Set(enumerableSet);
    const missing = [...t].filter((k) => !c.has(k));
    const extra = [...c].filter((k) => !t.has(k));
    dimensions[name] = {
        covered: c.size,
        total: t.size,
        percent: t.size === 0 ? 0 : Math.round((c.size / t.size) * 10000) / 100,
        missing,
        extra,
    };
}

// Public Actor roll methods exercised by tests/e2e/roll-methods.spec.ts.
// Enumerated explicitly because they live on document subclasses, not on
// `CONFIG.Actor.*`, so they would never appear in `.e2e-inventory.json`.
// Adding a new roll method to base-actor.ts / acolyte.ts means adding it
// here AND to the ROLL_METHODS tuple in the spec — both must agree for
// the coverage denominator to be honest.
const ACTOR_ROLL_METHODS = ['rollCharacteristic', 'rollCharacteristicCheck', 'rollSkill', 'rollCheck', 'rollItem', 'rollWeaponAction', 'rollPsychicPower'];

// Public Item document roll methods exercised by tests/e2e/item-rolls.spec.ts.
// Enumerated explicitly because they live on the Item document subclass, not
// on `CONFIG.Item.*` data models. Adding a new roll method to item.ts means
// adding it here AND in the ITEM_ROLL_SPECS table in the spec.
const ITEM_ROLL_METHODS = ['rollTalent', 'rollNavigatorPower', 'rollOrder', 'rollRitual'];

// im-character actor creation is currently broken in the build under test;
// the spec skips it, so we subtract those pairs from the denominator rather
// than counting them as permanent misses.
const BROKEN_ROLL_METHOD_SYSTEMS = new Set(['im']);

// Sheet-interaction surfaces exercised by tests/e2e/sheet-interactions.spec.ts.
// Hand-enumerated for the same reason as ACTOR_ROLL_METHODS / ITEM_ROLL_METHODS
// — these are sheet-instance surfaces (DEFAULT_OPTIONS.actions, static TABS,
// form-submit endpoints), not document-layer config the inventory dump can
// see. Keys MUST match the recordCoverage('sheet.*', ...) calls in the spec
// so adding a new tab / action / submitted field extends the denominator
// here in the same change.
const CHARACTER_SHEET_TABS = ['overview', 'skills', 'combat', 'equipment', 'biography'];
const CHARACTER_SHEET_ACTIONS = ['toggleEditMode', 'resetWindowSize'];
const CHARACTER_SHEET_FORM_FIELDS = ['system.wounds.value'];

// Sheet-mixin layer flows exercised by tests/e2e/sheet-mixins.spec.ts. Drives
// source coverage on `src/module/applications/api/primary-sheet-mixin.ts`
// (edit-mode toggle / changeTab routing / _activateTab DOM dispatch),
// `src/module/applications/item/base-item-sheet.ts` (isCompendiumItem /
// isOwnedByActor / canEdit / inEditMode getters + #toggleEditMode action),
// and `src/module/applications/actor/base-actor-sheet.ts` (_onDropItem
// drop-handler override + tabGroups round-trip). The ProseMirror gating
// flow guards CLAUDE.md gotcha #5 by verifying compendium item sheets
// short-circuit before instantiating a ProseMirror editor in read-only
// context. Keys MUST match the recordCoverage('sheet-mixin.flow', ...)
// calls in the spec.
const SHEET_MIXIN_FLOWS = [
    'edit-mode-toggle-actor',
    'edit-mode-toggle-item',
    'owned-item-sheet-canEdit',
    'compendium-item-sheet-readonly',
    'tab-switch-routes-via-mixin',
    'drop-event-on-sheet',
    'prosemirror-gated-in-readonly',
];

// Foundry hooks the wh40k-rpg system registers handlers for. Exercised by
// tests/e2e/hooks.spec.ts — each entry has a trigger action in that spec
// AND a recordCoverage('hook.fired', name) call. Keep this list in sync
// with EXERCISED_HOOKS in the spec; the spec's denominator and this one
// MUST agree. Hooks that fire only in environments not reachable from a
// headless world (renderTokenHUD without a placed token, hotbarDrop
// without canvas drag-drop, sheet-config renders, directory renders that
// need a sidebar interaction) are intentionally omitted — better an
// honest denominator than a fake percentage.
const EXERCISED_HOOKS = [
    'init',
    'ready',
    'renderChatMessageHTML',
    'updateActor',
    'updateItem',
    'combatStart',
    'combatTurn',
    'combatRound',
    'deleteCombat',
    'getSceneControlButtons',
];

// WH40K system settings registered by `WH40KSettings.registerSettings()`
// in src/module/wh40k-rpg-settings.ts. Hand-enumerated here so the
// settings.spec.ts denominator is independent of the inventory dump (the
// inventory does not yet enumerate settings; if/when it does, we can
// pivot to `inventory.settings ?? SYSTEM_SETTING_KEYS`). Adding a new
// `game.settings.register(SYSTEM_ID, key, ...)` call means adding the
// short key here so the dimension percentage stays honest.
const SYSTEM_SETTING_KEYS = [
    'world-version',
    'simple-attack-rolls',
    'simple-psychic-rolls',
    'active-effects-during-combat',
    'combat-presets',
    'movement-automation',
    'dh2-ruleset',
    'characteristic-offset',
    'resync-on-ready',
    'multiple-fate-burn-per-roll',
    'auto-psychic-phenomena',
];

// Static accessors on `WH40KSettings` exercised by settings.spec.ts.
// These drive the read-site branches (`isHomebrew` / `getRuleset` /
// `getCharacteristicOffset` / `getCharacteristicBase` /
// `isMultipleFateBurnAllowed`) so source-code coverage on
// src/module/wh40k-rpg-settings.ts reflects both register-site lines
// and accessor branches. Keep in sync with SETTING_ACCESSORS in the spec.
const SETTING_ACCESSORS = ['isHomebrew', 'getRuleset', 'getCharacteristicOffset', 'getCharacteristicBase', 'isMultipleFateBurnAllowed'];

// Chat-card templates exercised by tests/e2e/chat-cards.spec.ts. Hand-
// enumerated for the same reason as ACTOR_ROLL_METHODS — these are
// `.hbs` files under `src/templates/chat/`, not entries in any
// `CONFIG.*` registry, so the inventory dump can't see them. Keep this
// list in sync with `CHAT_TEMPLATES` in the spec (basenames, no `.hbs`).
// Partials under `partial/` are intentionally excluded — they render
// transitively via their parent cards and are not addressable as
// standalone chat content.
const CHAT_TEMPLATES = [
    'acquisition-test',
    'action-roll-chat',
    'armour-card-chat',
    'assign-damage-chat',
    'combat-action-card',
    'condition-card',
    'condition-tick-chat',
    'critical-injury-card',
    'damage-roll-chat',
    'force-field-roll-chat',
    'item-card-chat',
    'item-vocalize-chat',
    'movement-card',
    'navigator-power-chat',
    'order-roll-chat',
    'origin-roll-card',
    'psychic-action-chat',
    'reload-action-chat',
    'ritual-roll-chat',
    'ship-weapon-chat',
    'simple-roll-chat',
    'skill-card',
    'talent-card',
    'talent-roll-chat',
    'trait-card',
    'weapon-card-chat',
];

// Dialog & prompt classes shipped under src/module/applications/dialogs/**
// and src/module/applications/prompts/**, exercised by tests/e2e/dialogs.spec.ts.
// Each entry corresponds to one `recordCoverage('dialog.render', <ClassName>)`
// call in the spec; DIALOG_PROBES in the spec and this constant MUST stay in
// sync. Hand-enumerated because these are class names exported from source
// files, not Foundry config the inventory dump can see — adding a new dialog
// means adding its class name to both DIALOG_PROBES (spec) and here.
const DIALOG_AND_PROMPT_CLASSES = [
    // dialogs/
    'AcquisitionDialog',
    'AdvancementDialog',
    'AmmoPickerDialog',
    'CharacteristicSetupDialog',
    'ConfirmationDialog',
    'ConvertActorSystemDialog',
    'WH40KCreateActorDialog',
    'FateUsesDialog',
    'RollConfigurationDialog',
    'TransactionRequestDialog',
    // prompts/
    'AddXPDialog',
    'AssignDamageDialog',
    'BaseRollDialog',
    'DamageRollDialog',
    'EffectCreationDialog',
    'SpecialistSkillDialog',
    'UnifiedRollDialog',
];

// ActiveEffect direct-creation flows exercised by tests/e2e/active-effects.spec.ts.
// Distinct from `condition.toggle` (which covers the status-icon toggle path
// against `CONFIG.statusEffects`) — these flows create custom AE documents
// directly on an actor (or on an embedded item, for the transfer probe) and
// assert behavioural outcomes against `src/module/documents/active-effect.ts`:
// each change-mode branch in `_applyChangeValue`, the transfer pipeline, the
// `remainingDuration` getter under combat advance, the `disabled` gate, and
// post-delete rollback of derived data. Keys MUST match the
// recordCoverage('active-effect.flow', ...) calls in the spec.
const ACTIVE_EFFECT_FLOWS = [
    'add-mode',
    'multiply-mode',
    'override-mode',
    'upgrade-mode',
    'downgrade-mode',
    'custom-mode',
    'transfer',
    'temporary-duration',
    'disabled',
    'delete-rollback',
];

// Combat tracker lifecycle flows exercised by tests/e2e/combat.spec.ts.
// Each key is a step in the full encounter lifecycle (create → add
// combatants → roll → activate → start → advance turns/rounds → mutate
// initiative → drop a combatant → end). Pushes source-code coverage on
// `src/module/actions/combat-action-manager.ts` (combatTurn / combatRound
// hook handlers) and the V14 Combat document update pipeline. Keys MUST
// match the recordCoverage('combat.flow', ...) calls in the spec.
const COMBAT_FLOWS = [
    'create',
    'addCombatants',
    'rollAll',
    'activate',
    'startCombat',
    'nextTurn',
    'nextRound',
    'setInitiative',
    'deleteCombatant',
    'endCombat',
];

// Combat-adjacent ApplicationV2 classes exercised by tests/e2e/combat.spec.ts.
// Each is constructed and rendered directly to push source-code coverage on
// the application class file (constructor + _prepareContext + _onRender +
// PARTS registration). Keys MUST match the recordCoverage('combat.ui', ...)
// calls in the spec.
const COMBAT_UI_CLASSES = ['EncounterBuilder', 'CombatPresetDialog', 'DifficultyCalculatorDialog', 'NPCThreatScalerDialog'];

// Token document + scene-embedded token lifecycle flows exercised by
// tests/e2e/token.spec.ts. Each key is a step in the scene/token lifecycle
// (create scene → place token → resolve artwork → move → override actor
// delta → toggle actor link → delete). Pushes source-code coverage on
// `src/module/documents/token.ts` (TokenDocumentWH40K — the class registered
// as CONFIG.Token.documentClass that every embedded scene token instantiates)
// and indirectly on the hooks-manager registration paths that wire the class
// into Foundry. Keys MUST match the recordCoverage('token.flow', ...) calls
// in the spec.
const TOKEN_FLOWS = [
    'scene-create-and-token-place',
    'token-default-artwork',
    'token-update-position',
    'token-delete',
    'token-overrides-actor-data',
    'token-actor-link',
];

// Subtlety adjuster flows exercised by tests/e2e/subtlety.spec.ts. Pushes
// source-code coverage on src/module/rules/subtlety-adjusters.ts
// (`clampSubtletyLoss`, `isSubtletyPrimitive`, the primitive branches in
// `subtletySourceLabel`), src/module/data/shared/subtlety-adjuster.ts
// (`subtletyAdjusterEffectOf` — `none` / `clamp` / `passive` / `event`
// branches), and src/module/data/shared/subtlety-adjuster-template.ts
// (`defineSchema()` + the `subtletyAdjusterEffect` getter). Indirectly drives
// `applySubtlety` / `applySubtletyFromSource` / `collectSubtletyAdjusters`
// on base-actor.ts. Keys MUST match the recordCoverage('subtlety.flow', ...)
// calls in the spec.
const SUBTLETY_FLOWS = [
    'subtlety-baseline',
    'subtlety-manual-adjustment',
    'subtlety-inquest-adjustment',
    'talent-subtlety-delta-applies',
    'talent-subtlety-requiresEquipped',
    'subtlety-minAbsoluteDelta-floors',
    'subtlety-clears-when-removed',
];

// Damage / health / fatigue / fate pipeline flows exercised by
// tests/e2e/damage.spec.ts. Drives source-code coverage on
// `src/module/documents/base-actor.ts` (applyFatigue, fate getters),
// `src/module/documents/acolyte.ts` (spendFate override), and
// `src/module/documents/npc.ts` (applyDamage + healWounds). Keys MUST
// match the recordCoverage('damage.flow', ...) calls in the spec.
const DAMAGE_FLOWS = [
    'deal-damage-reduces-wounds',
    'wounds-zero-marks-critical',
    'fatigue-accumulation',
    'fate-spend-decrements-value',
    'fate-burn-decrements-max',
    'wound-recovery',
    'multi-step-damage-fatigue',
];

// Modifier / equipment-effect pipeline flows exercised by
// tests/e2e/modifiers.spec.ts. Each key embeds an item (talent / armour /
// weapon / gear) that contributes modifiers via ModifiersTemplate or a
// transferred ActiveEffect, then reads the actor's prepared derived data to
// confirm the change lands. Pushes source-code coverage on
// `src/module/data/shared/modifiers-template.ts`,
// `src/module/data/actor/templates/creature.ts` (_computeItemModifiers,
// _applyItemModifiers, _applyModifiersToCharacteristics,
// _applyModifiersToSkills, _computeArmour) and
// `src/module/utils/armour-calculator.ts`. Keys MUST match the
// recordCoverage('modifier.flow', ...) calls in the spec.
const MODIFIER_FLOWS = [
    'talent-modifier-applies',
    'armour-equipped-grants-AP',
    'weapon-equipped-active-effect',
    'unequip-removes-modifier',
    'stackable-modifier-stacks',
    'modifier-on-skill',
    'modifier-condition-applied',
];

// Dark-Heresy-flavoured item DataModel flows exercised by
// tests/e2e/dh-special-items.spec.ts. Each key embeds one item type with
// unique mechanics onto a dh2-character parent and drives the per-type
// defineSchema + getters + prepareBaseData branches that the basic
// item-types.spec.ts create+render sweep doesn't reach. Pushes source-code
// coverage on `src/module/data/item/mutation.ts`, `mental-disorder.ts`,
// `critical-injury.ts`, `malignancy.ts`, `gear.ts` (drug → GearData),
// `peer-enemy.ts` (peer → PeerEnemyData), and `cybernetic.ts` (including
// the `cybernetic && equipped` branch of CreatureTemplate._computeItemModifiers
// at `src/module/data/actor/templates/creature.ts:1089`). Keys MUST match
// the recordCoverage('dh-special-item.flow', ...) calls in the spec.
const DH_SPECIAL_ITEM_FLOWS = [
    'mutation-applies-to-actor',
    'mental-disorder-tracks-severity',
    'critical-injury-applies-impairment',
    'malignancy-corruption-link',
    'drug-temporary-effect',
    'peer-grants-influence-test-bonus',
    'cybernetic-grants-stat-modifier',
];

// Vehicle + starship gameplay flows exercised by
// tests/e2e/vehicle-starship.spec.ts. Drives source-code coverage on
// `src/module/data/actor/vehicle.ts` (integrity clamp / derived getters /
// _applyVehicleTraitModifiers / altitude write-back),
// `src/module/data/actor/starship.ts` (_prepareResources /
// _prepareCombatStats / prepareEmbeddedData walk over shipComponent /
// shipWeapon / shipUpgrade items), and the vehicle-sheet /
// starship-sheet item-bucketing branches. Keys MUST match the
// recordCoverage('vehicle-starship.flow', ...) calls in the spec.
const VEHICLE_STARSHIP_FLOWS = [
    'vehicle-hull-damage',
    'vehicle-crew-management',
    'vehicle-altitude-profile',
    'starship-component-install',
    'starship-crew-morale',
    'starship-hull-and-shields',
    'vehicle-weapon-fire',
];

if (inventory) {
    // validActorTypeSystemPairs is the per-system-prefixed enumeration —
    // `dh2-character::dh2` counts, `dh2-character::bc` does not (would never
    // be createable). Falls back to the cross-product for older inventory
    // files that predate the prefix-aware build.
    const pairs = Array.isArray(inventory.validActorTypeSystemPairs)
        ? inventory.validActorTypeSystemPairs
        : inventory.actorTypes.flatMap((t) => (inventory.gameSystems ?? []).map((s) => `${t}::${s}`));
    recordDimension('actor.type-system', covered['actor.type-system'], pairs);
    recordDimension('actor.sheet-render', covered['actor.sheet-render'], pairs);
    recordDimension('item.type', covered['item.type'], inventory.itemTypes ?? []);
    recordDimension('item.sheet-render', covered['item.sheet-render'], inventory.itemTypes ?? []);
    recordDimension('condition.toggle', covered['condition.toggle'], inventory.statusEffects ?? []);
    recordDimension('compendium.pack-read', covered['compendium.pack-read'], inventory.compendiumPacks ?? []);

    const rollMethodPairs = [];
    for (const method of ACTOR_ROLL_METHODS) {
        for (const sys of inventory.gameSystems ?? []) {
            if (BROKEN_ROLL_METHOD_SYSTEMS.has(sys)) continue;
            rollMethodPairs.push(`${method}::${sys}`);
        }
    }
    recordDimension('actor.roll-method', covered['actor.roll-method'], rollMethodPairs);

    // Item roll methods are system-agnostic at the document layer — one
    // sweep, no per-system cross-product.
    recordDimension('item.roll-method', covered['item.roll-method'], ITEM_ROLL_METHODS);
}

// Sheet-interaction dimensions exercised by tests/e2e/sheet-interactions.spec.ts.
// Each key is `${sheetSlug}::${surface}` so future sheet expansion (npc, item
// sheets) extends the same dimensions instead of forking new ones.
recordDimension(
    'sheet.tab',
    covered['sheet.tab'],
    CHARACTER_SHEET_TABS.map((t) => `character::${t}`),
);
recordDimension(
    'sheet.action',
    covered['sheet.action'],
    CHARACTER_SHEET_ACTIONS.map((a) => `character::${a}`),
);
recordDimension(
    'sheet.form-submit',
    covered['sheet.form-submit'],
    CHARACTER_SHEET_FORM_FIELDS.map((f) => `character::${f}`),
);

// Sheet-mixin layer dimension exercised by tests/e2e/sheet-mixins.spec.ts.
// Pushes source coverage on the primary-sheet-mixin + base-item-sheet +
// base-actor-sheet trio (edit-mode getters / toggle action, mixin changeTab
// routing, _onDropItem drop dispatch, compendium read-only / ProseMirror
// gating). See SHEET_MIXIN_FLOWS above for the per-flow source-coverage map.
recordDimension('sheet-mixin.flow', covered['sheet-mixin.flow'], SHEET_MIXIN_FLOWS);

// DH2-specific gameplay surfaces exercised by tests/e2e/dh2-flows.spec.ts.
// Each is a single-key dimension (0% or 100%) — the goal is to ratchet
// presence of a probe for the surface, not to enumerate every possible
// state. Add a key here AND a recordCoverage(...) call in the spec.
recordDimension('hook.fired', covered['hook.fired'], EXERCISED_HOOKS);

// Settings dimensions exercised by tests/e2e/settings.spec.ts. The union
// of `setting.toggle` (writable booleans + choice strings) and
// `setting.read` (requiresReload + non-flippable types) is the total
// settings surface; we report them as separate dimensions so a regression
// that silently demotes a toggleable setting to read-only is visible.
recordDimension('setting.toggle', covered['setting.toggle'], SYSTEM_SETTING_KEYS);
recordDimension('setting.read', covered['setting.read'], SYSTEM_SETTING_KEYS);
recordDimension('setting.accessor', covered['setting.accessor'], SETTING_ACCESSORS);

// Chat-card render dimension exercised by tests/e2e/chat-cards.spec.ts.
// One key per non-partial template under src/templates/chat/. Pushes
// source-code coverage on `src/templates/chat/**/*.hbs` and on the
// `renderChatMessageHTML` hook in `src/module/actions/basic-action-manager.ts`.
recordDimension('chat.card-render', covered['chat.card-render'], CHAT_TEMPLATES);

// Dialog & prompt render dimension exercised by tests/e2e/dialogs.spec.ts.
// One key per shipped class. Pushes source-code coverage on
// src/module/applications/dialogs/**/*.ts and src/module/applications/prompts/**/*.ts
// (constructor + _prepareContext + _renderHTML paths that no other spec hits).
recordDimension('dialog.render', covered['dialog.render'], DIALOG_AND_PROMPT_CLASSES);

// ActiveEffect flow dimension exercised by tests/e2e/active-effects.spec.ts.
// Pushes source-code coverage on `src/module/documents/active-effect.ts` —
// every branch of `_applyChangeValue`, the `apply()` key-prefix dispatcher,
// the `isTemporary` / `remainingDuration` getters, and the transfer
// pipeline that mounts an item's effects onto its parent actor.
recordDimension('active-effect.flow', covered['active-effect.flow'], ACTIVE_EFFECT_FLOWS);

// Combat tracker lifecycle dimensions exercised by tests/e2e/combat.spec.ts.
// Drives source-code coverage on `src/module/actions/combat-action-manager.ts`
// (combatTurn / combatRound handler bodies) and the combat-adjacent
// ApplicationV2 surfaces under `src/module/applications/npc/*` (encounter builder, combat preset
// dialog, difficulty calculator dialog, NPC threat scaler dialog).
recordDimension('combat.flow', covered['combat.flow'], COMBAT_FLOWS);
recordDimension('combat.ui', covered['combat.ui'], COMBAT_UI_CLASSES);

// Combat attack→damage→audit flow exercised by tests/e2e/combat-attack-flow.spec.ts.
// Drives source coverage on the combat-fix merge: base-actor `rollWeaponAttack`,
// the `auto-roll-damage` setting, `action-data.ts` maybeAutoRollDamage gating,
// and the action-card audit row. Keep in sync with COMBAT_ATTACK_FLOWS in the spec.
const COMBAT_ATTACK_FLOWS = ['roll-weapon-attack-defined', 'auto-roll-damage-setting', 'auto-damage-gating', 'audit-row-renders'];
recordDimension('combat.attack-flow', covered['combat.attack-flow'], COMBAT_ATTACK_FLOWS);

// Combat resolution driven from the sheets and chat cards (#414, #603, #607, #101,
// #120, #484). Each list must match the flow keys its spec records.
// tests/e2e/evasion-counter-attack.spec.ts — EVASION_FLOWS.
const EVASION_FLOWS = ['prompt', 'parry-negates', 'counter-attack', 'take-hit', 'counter-attack-spent', 'grapple-blocked'];
recordDimension('evasion.flow', covered['evasion.flow'], EVASION_FLOWS);
// tests/e2e/evasion-two-client.spec.ts — TWO_CLIENT_FLOWS (#414: GM, defending player and bystander clients).
const EVASION_TWO_CLIENT_FLOWS = ['owner-prompted', 'bystander-not-prompted', 'partial-dodge', 'reaction-spent', 'full-evade'];
recordDimension('evasion.two-client.flow', covered['evasion.two-client.flow'], EVASION_TWO_CLIENT_FLOWS);
// tests/e2e/opposed-test-two-client.spec.ts — OPPOSED_FLOWS (#787: a player and the GM each answering the other).
const OPPOSED_TEST_FLOWS = [
    'player-initiates',
    'gm-prompted',
    'gm-changes-test',
    'player-card-resolved',
    'gm-initiates',
    'player-answers',
    'opponent-outside-encounter',
];
recordDimension('opposed-test.flow', covered['opposed-test.flow'], OPPOSED_TEST_FLOWS);
// tests/e2e/party-roll-two-client.spec.ts — PARTY_ROLL_FLOWS (#785: two players and the GM fill one party roll card, open and hidden).
const PARTY_ROLL_FLOWS = [
    'gm-requests',
    'player-rolls-own-row',
    'second-player-rolls',
    'gm-rolls-npc-row',
    'filled-in-place',
    'hidden-public-card',
    'hidden-gm-view',
    'hidden-nothing-sent',
    'hidden-survives-reload',
];
recordDimension('party-roll.flow', covered['party-roll.flow'], PARTY_ROLL_FLOWS);
// tests/e2e/pull-to-level.spec.ts — PULL_TO_LEVEL_FLOWS (the Players list sends one player to the GM's scene level).
const PULL_TO_LEVEL_FLOWS = ['one-player-up', 'other-player-stays', 'same-scene-down', 'hidden-when-there'];
recordDimension('pull-to-level.flow', covered['pull-to-level.flow'], PULL_TO_LEVEL_FLOWS);
// tests/e2e/reload-ammunition.spec.ts — RELOAD_FLOWS (#786: tracked ammunition fits its own weapon type; a bearer without any is told so).
const RELOAD_AMMUNITION_FLOWS = ['wrong-type-refused', 'lean-wrong-type-refused', 'own-type-reloads', 'none-carried'];
recordDimension('reload-ammunition.flow', covered['reload-ammunition.flow'], RELOAD_AMMUNITION_FLOWS);
// tests/e2e/auto-fire-cap.spec.ts — AUTO_FIRE_FLOWS.
const AUTO_FIRE_FLOWS = ['dh2-capped', 'dh2-under-cap', 'dh1-capped', 'dh1-under-cap'];
recordDimension('auto-fire.flow', covered['auto-fire.flow'], AUTO_FIRE_FLOWS);
// tests/e2e/roll-dialog-breakdown.spec.ts — ROLL_DIALOG_FLOWS.
const ROLL_DIALOG_FLOWS = [
    'parry-rows',
    'environment-rows',
    'passive-note',
    'dh1-burst-and-degrees',
    'dh2-full-auto',
    'fit-availability',
    'dh1-ritual-degrees',
];
recordDimension('roll-dialog.flow', covered['roll-dialog.flow'], ROLL_DIALOG_FLOWS);
// tests/e2e/talent-test-hooks.spec.ts — TALENT_HOOK_FLOWS.
const TALENT_HOOK_FLOWS = ['push-the-limit-row', 'push-the-limit-crit-risk', 'push-the-limit-spent', 'leaping-dodge-spray', 'field-vivisection-swap'];
recordDimension('talent-hooks.flow', covered['talent-hooks.flow'], TALENT_HOOK_FLOWS);
// tests/e2e/grapple-controller-panel.spec.ts — GRAPPLE_FLOWS; tests/e2e/grapple-damage-push.spec.ts — GRAPPLE_RESOLUTION_FLOWS.
const GRAPPLE_FLOWS = ['controller-options', 'target-options', 'take-control', 'slip-free', 'damage-opponent', 'push-opponent', 'use-item'];
recordDimension('grapple.flow', covered['grapple.flow'], GRAPPLE_FLOWS);
// tests/e2e/ow-comrade-combat.spec.ts — OW_COMRADE_FLOWS (#152).
const OW_COMRADE_FLOWS = ['cohesion-broken', 'pinning-mirrored', 'recovery-order', 'ranged-volley-bs-card'];
recordDimension('ow-comrade.flow', covered['ow-comrade.flow'], OW_COMRADE_FLOWS);
// tests/e2e/passive-modifiers.spec.ts — PASSIVE_MODIFIER_FLOWS.
const PASSIVE_MODIFIER_FLOWS = ['skill-test', 'weapon-attack'];
recordDimension('passive-modifiers.flow', covered['passive-modifiers.flow'], PASSIVE_MODIFIER_FLOWS);

// Rogue Trader starship play, all driven from the voidcraft sheet (#184, #186, #187, #188, #189).
// tests/e2e/ship-actions.spec.ts + starship-crew-morale.spec.ts — the Extended / Manoeuvre tab actions.
const SHIP_ACTION_FLOWS = [
    'action-lists',
    'row-icons',
    'aid-the-machine-spirit',
    'lock-on-target',
    'flank-speed',
    'come-to-new-heading',
    'evasive-manoeuvres',
    'hold-fast',
    'triage',
];
recordDimension('ship-action.flow', covered['ship-action.flow'], SHIP_ACTION_FLOWS);
// tests/e2e/ship-ramming.spec.ts, ship-boarding.spec.ts, ship-hit-and-run.spec.ts — the Ship Assault panel.
const SHIP_ASSAULT_FLOWS = ['ram', 'ram-miss', 'board', 'boarding-round', 'hit-and-run', 'hit-and-run-shot-down', 'hit-and-run-turned-back'];
recordDimension('ship-assault.flow', covered['ship-assault.flow'], SHIP_ASSAULT_FLOWS);
// tests/e2e/ship-weapon-fire.spec.ts — the Weapons tab's Fire dialog and the Weapon Component sheet.
const SHIP_WEAPON_FLOWS = ['macrobattery', 'crippled-half-strength', 'macrobattery-salvo', 'lance-critical', 'miss', 'other-line-gated', 'item-sheet-labels'];
recordDimension('ship-weapon.flow', covered['ship-weapon.flow'], SHIP_WEAPON_FLOWS);
// tests/e2e/ship-crippled.spec.ts — Crippled and destroyed RT ships (#187).
const SHIP_CRIPPLED_FLOWS = ['crippled-condition', 'combined-test-row', 'crippled-target-critical', 'destroyed-by-critical', 'other-line-unchanged'];
recordDimension('ship-crippled.flow', covered['ship-crippled.flow'], SHIP_CRIPPLED_FLOWS);

// Character-generation modes (point-buy + roll) exercised by
// tests/e2e/char-gen-modes.spec.ts. Keep in sync with CHAR_GEN_MODES there.
const CHAR_GEN_MODES = ['mode-tabs-present', 'point-buy-mode-renders', 'roll-mode-renders'];
recordDimension('char-gen.mode', covered['char-gen.mode'], CHAR_GEN_MODES);

// Token + scene-embedded token document dimension exercised by
// tests/e2e/token.spec.ts. Drives source-code coverage on
// `src/module/documents/token.ts` (TokenDocumentWH40K, the registered
// CONFIG.Token.documentClass) — each scene token instance is an instance
// of this subclass, so its update / delete / actorLink toggle paths
// exercise the subclass's _preUpdate / _onUpdate / delta-resolution
// branches that no other spec hits.
recordDimension('token.flow', covered['token.flow'], TOKEN_FLOWS);

// Token-ring art dimension exercised by tests/e2e/token-ring-art.spec.ts.
// Verifies the DH2 art pipeline's circular busts against the real
// TokenDocument/RingData schema, prototype->scene-token ring inheritance,
// and that the webp serves over the Foundry static route. Keep in sync
// with TOKEN_RING_FLOWS there.
const TOKEN_RING_FLOWS = [
    'pack-actor-ring-art-found',
    'ring-survives-document-schema',
    'scene-token-inherits-ring',
    'token-webp-served',
    'ring-renders-on-canvas',
];
recordDimension('token-ring.flow', covered['token-ring.flow'], TOKEN_RING_FLOWS);

// Runtime token-mask dimension exercised by tests/e2e/token-mask.spec.ts.
// Drives source-code coverage on src/module/canvas/token-mask.ts: the
// flags.wh40k-rpg.tokenFrame circular bust generated from a rectangular
// portrait at draw time, with an opted-out ringless control token left untouched.
// Keep in sync with TOKEN_MASK_FLOWS there.
const TOKEN_MASK_FLOWS = ['flag-generates-bust', 'control-token-untouched', 'renders-circular-with-band'];
recordDimension('token-mask.flow', covered['token-mask.flow'], TOKEN_MASK_FLOWS);

// PC vs NPC bust-diameter parity (#501) exercised by tests/e2e/token-bust-parity.spec.ts.
// Keep in sync with TOKEN_BUST_PARITY_FLOWS there.
const TOKEN_BUST_PARITY_FLOWS = ['ringless-npc-busted', 'pc-and-npc-same-diameter', 'npc-bust-same-opacity'];
recordDimension('token-bust-parity.flow', covered['token-bust-parity.flow'], TOKEN_BUST_PARITY_FLOWS);

// Status-effect token visuals (#595) exercised by tests/e2e/status-visuals.spec.ts:
// a condition's authored visual starts, follows its stacks, filters the token art
// and stops on removal or token deletion on a live canvas. Keep in sync with
// STATUS_VISUAL_FLOWS there.
const STATUS_VISUAL_FLOWS = [
    'condition-item-starts-visual',
    'filter-applied-to-token-art',
    'stacks-update-in-place',
    'removal-stops-visual',
    'catalog-status-toggle',
    'token-delete-destroys-visuals',
];
recordDimension('status-visual.flow', covered['status-visual.flow'], STATUS_VISUAL_FLOWS);

// The world-time widget's day-phase line (#593), tests/e2e/world-time-day-phase.spec.ts.
// Keep in sync with WORLD_TIME_FLOWS there.
const WORLD_TIME_FLOWS = ['phase-label-renders', 'phase-follows-clock'];
recordDimension('world-time.flow', covered['world-time.flow'], WORLD_TIME_FLOWS);

// The world-time widget's Undo (#703), tests/e2e/world-time-undo.spec.ts.
// Keep in sync with WORLD_TIME_UNDO_FLOWS there.
const WORLD_TIME_UNDO_FLOWS = ['undo-restores-clock', 'undo-restores-fatigue', 'undo-restores-effects', 'undo-single-level'];
recordDimension('world-time-undo.flow', covered['world-time-undo.flow'], WORLD_TIME_UNDO_FLOWS);

// The compendium join of lean owned weapons (#574, #598), tests/e2e/lean-weapon-hydrate.spec.ts.
// Keep in sync with LEAN_WEAPON_HYDRATE_FLOWS there.
const LEAN_WEAPON_HYDRATE_FLOWS = ['lean-weapon-joins-canonical', 'instance-state-kept', 'optional-field-writable'];
recordDimension('lean-weapon-hydrate.flow', covered['lean-weapon-hydrate.flow'], LEAN_WEAPON_HYDRATE_FLOWS);

// Weapons created on an actor arrive with a full magazine (#574), tests/e2e/npc-magazine-loaded.spec.ts.
// Keep in sync with NPC_MAGAZINE_FLOWS there.
const NPC_MAGAZINE_FLOWS = ['compendium-npc-arrives-loaded', 'added-weapon-arrives-loaded'];
recordDimension('npc-magazine.flow', covered['npc-magazine.flow'], NPC_MAGAZINE_FLOWS);

// Worn armour sets an NPC's AP (#611), tests/e2e/npc-worn-armour.spec.ts.
// Keep in sync with NPC_ARMOUR_FLOWS there.
const NPC_ARMOUR_FLOWS = [
    'breacher-stat-block-shows',
    'arbitrator-before-equipping',
    'arbitrator-carapace-equipped',
    'listed-armour-without-stat-block',
    'all-lines-worn-armour',
];
recordDimension('npc-armour.flow', covered['npc-armour.flow'], NPC_ARMOUR_FLOWS);

// An NPC skill row labels and rolls one characteristic (#725), tests/e2e/npc-skill-characteristic.spec.ts.
// Keep in sync with NPC_SKILL_CHARACTERISTIC_FLOWS there.
const NPC_SKILL_CHARACTERISTIC_FLOWS = ['blank-skill-labelled-from-catalog', 'blank-skill-target-on-its-label', 'stored-characteristic-wins'];
recordDimension('npc-skill-characteristic.flow', covered['npc-skill-characteristic.flow'], NPC_SKILL_CHARACTERISTIC_FLOWS);

// An NPC's specialisation rows show, roll and export (#725), tests/e2e/npc-specialist-skills.spec.ts.
// Keep in sync with NPC_SPECIALIST_SKILLS_FLOWS there.
const NPC_SPECIALIST_SKILLS_FLOWS = [
    'specialisation-rows-listed',
    'row-prints-entry-target',
    'roll-button-carries-position',
    'entry-roll-opens-on-entry-target',
    'stat-block-lists-specialisations',
];
recordDimension('npc-specialist-skills.flow', covered['npc-specialist-skills.flow'], NPC_SPECIALIST_SKILLS_FLOWS);

// Building an NPC's skills, talents and traits by hand (#815), tests/e2e/npc-skill-edits.spec.ts.
// Keep in sync with FlowName there.
const NPC_SKILL_EDITS_FLOWS = [
    'play-mode-ranks-are-labels',
    'rank-click-sets-skill',
    'rank-click-again-lowers-skill',
    'rank-click-sets-specialisation',
    'dialog-adds-specialisation',
    'drop-zones-show-in-edit-mode',
    'talent-deletes',
    'trait-name-shows-whole',
    'skill-name-opens-without-error',
    'edits-survive-reload',
];
recordDimension('npc-skill-edits.flow', covered['npc-skill-edits.flow'], NPC_SKILL_EDITS_FLOWS);

// The portrait's token art switch (circular bust or whole art), tests/e2e/portrait-token-art-toggle.spec.ts.
// Keep in sync with PORTRAIT_TOKEN_ART_FLOWS there.
const PORTRAIT_TOKEN_ART_FLOWS = ['switch-starts-on-bust', 'switch-writes-full', 'token-draws-whole-art', 'switch-restores-bust'];
recordDimension('portrait-token-art.flow', covered['portrait-token-art.flow'], PORTRAIT_TOKEN_ART_FLOWS);

// The BC Chaos Space Marine race's talents, traits, XP and base (#727), tests/e2e/bc-chaos-space-marine-origin.spec.ts.
// Keep in sync with BC_CSM_ORIGIN_FLOWS there.
const BC_CSM_ORIGIN_FLOWS = ['csm-talents-granted', 'csm-traits-granted', 'csm-starting-xp', 'csm-characteristic-base', 'sidebar-shows-race'];
recordDimension('bc-csm-origin.flow', covered['bc-csm-origin.flow'], BC_CSM_ORIGIN_FLOWS);

// An origin's starting kit arrives whole, a slash-named item included (content#40), tests/e2e/origin-starting-kit.spec.ts.
// Keep in sync with ORIGIN_KIT_FLOWS there.
const ORIGIN_KIT_FLOWS = ['sororitas-kit-complete', 'slash-named-item-granted'];
recordDimension('origin-kit.flow', covered['origin-kit.flow'], ORIGIN_KIT_FLOWS);

// An owned item whose canonical has an all-null line field still joins it, tests/e2e/hydrate-all-null-variant.spec.ts.
// Keep in sync with HYDRATE_NULL_VARIANT_FLOWS there.
const HYDRATE_NULL_VARIANT_FLOWS = ['robes-joined', 'no-skipped-join'];
recordDimension('hydrate-null-variant.flow', covered['hydrate-null-variant.flow'], HYDRATE_NULL_VARIANT_FLOWS);

// The Advancement dialog finds a career through its own line, tests/e2e/advancement-line-career.spec.ts.
// Keep in sync with ADVANCEMENT_CAREER_FLOWS there.
const ADVANCEMENT_CAREER_FLOWS = ['dh1-career-recognised', 'rt-career-advances-listed'];
recordDimension('advancement-career.flow', covered['advancement-career.flow'], ADVANCEMENT_CAREER_FLOWS);

// A DH1 character gets its career and home world (content#43, #44), tests/e2e/dh1-career-content.spec.ts.
// Keep in sync with DH1_CAREER_FLOWS there.
const DH1_CAREER_FLOWS = [
    'rank1-advances-listed',
    'advance-bought',
    'levelled-advance-shown',
    'rank-from-experience',
    'branch-chosen',
    'gm-override-rank',
    'feral-world-dh1',
];
recordDimension('dh1-career.flow', covered['dh1-career.flow'], DH1_CAREER_FLOWS);

// In-Game Record Creation's "+" and Freeform Item Editing's gate, tests/e2e/in-game-record-creation.spec.ts.
// Keep in sync with RECORD_CREATION_FLOWS there.
const RECORD_CREATION_FLOWS = ['plus-hidden-when-off', 'talent-created', 'equipment-asks-type', 'builder-custom-origin', 'owned-equipment-gated'];
recordDimension('record-creation.flow', covered['record-creation.flow'], RECORD_CREATION_FLOWS);

// An NPC's Custom Stat Overrides take effect, tests/e2e/npc-custom-stats.spec.ts.
// Keep in sync with NPC_CUSTOM_STATS_FLOWS there.
const NPC_CUSTOM_STATS_FLOWS = ['overrides-applied', 'overrides-off-restores'];
recordDimension('npc-custom-stats.flow', covered['npc-custom-stats.flow'], NPC_CUSTOM_STATS_FLOWS);

// A GM's hand edits on an NPC sheet are saved, tests/e2e/npc-sheet-edits.spec.ts.
// Keep in sync with NPC_SHEET_EDIT_FLOWS there.
const NPC_SHEET_EDIT_FLOWS = ['opens-in-play-mode', 'hostile-npc', 'friendly-base-actor-npc', 'dh1-npc', 'owned-item', 'after-reload', 'second-client'];
recordDimension('npc-sheet-edits.flow', covered['npc-sheet-edits.flow'], NPC_SHEET_EDIT_FLOWS);

// A DH1 character takes an alternative career, tests/e2e/alternative-careers.spec.ts.
// Keep in sync with ALTERNATIVE_CAREER_FLOWS there.
const ALTERNATIVE_CAREER_FLOWS = ['listed-for-host', 'closed-by-requirement', 'taken-at-rank', 'advances-replaced'];
recordDimension('alternative-careers.flow', covered['alternative-careers.flow'], ALTERNATIVE_CAREER_FLOWS);

// The books' Alternate Rank: one made in the world, taken in place of one rank, the career going on
// (tests/e2e/alternative-careers.spec.ts). Keep in sync with ALTERNATE_RANK_FLOWS there.
const ALTERNATE_RANK_FLOWS = ['world-alternate-offered', 'taken-in-place-of-rank', 'career-goes-on'];
recordDimension('alternate-ranks.flow', covered['alternate-ranks.flow'], ALTERNATE_RANK_FLOWS);

// The books' Alternate Rank Structure: a career replacing its host from rank 1, chosen at creation
// (tests/e2e/alternative-careers.spec.ts). Keep in sync with ALTERNATE_STRUCTURE_FLOWS there.
const ALTERNATE_STRUCTURE_FLOWS = ['offered-at-creation', 'starting-rank-offered-at-creation', 'created-into-structure'];
recordDimension('alternate-structures.flow', covered['alternate-structures.flow'], ALTERNATE_STRUCTURE_FLOWS);

// An Alternate Starting Rank's own cost table, a "choose one" advance and a repeatable one, tests/e2e/alternative-careers.spec.ts.
const STARTING_RANK_FLOWS = ['own-cost-table', 'specialisation-picked', 'taken-twice'];
recordDimension('starting-ranks.flow', covered['starting-ranks.flow'], STARTING_RANK_FLOWS);

// Modifications fitted to an NPC's own weapon take effect, tests/e2e/npc-weapon-modifications.spec.ts.
// Keep in sync with NPC_WEAPON_MODIFICATION_FLOWS there.
const NPC_WEAPON_MODIFICATION_FLOWS = [
    'targeter-in-attack',
    'red-dot-single-shot',
    'clip-raised',
    'compact-halves-clip',
    'mono-loses-primitive',
    'clip-edit-applies',
    'own-values-edited',
    'own-values-reverted',
];
recordDimension('npc-weapon-modifications.flow', covered['npc-weapon-modifications.flow'], NPC_WEAPON_MODIFICATION_FLOWS);

// A record made in play works like a compendium one: a hand-made career's advance table,
// its place in the builder, and the shared field sections, tests/e2e/custom-career.spec.ts.
// Keep in sync with CUSTOM_CAREER_FLOWS there.
const CUSTOM_CAREER_FLOWS = [
    'advance-table-saved',
    'characteristic-costs-saved',
    'alternative-switch',
    'offered-in-builder',
    'alternative-not-offered',
    'gear-cost-saved',
];
recordDimension('custom-career.flow', covered['custom-career.flow'], CUSTOM_CAREER_FLOWS);

// A GM edits items in a compendium they unlocked, tests/e2e/unlocked-compendium-edit.spec.ts.
// Keep in sync with the flows recorded there.
const UNLOCKED_COMPENDIUM_FLOWS = ['locked-read-only', 'row-added', 'reaches-advancement', 'line-copy-saved', 'actor-line-copy-saved'];
recordDimension('unlocked-compendium.flow', covered['unlocked-compendium.flow'], UNLOCKED_COMPENDIUM_FLOWS);

// Every ringed token draws its ring on the bust's edge, tests/e2e/ring-subject-scale.spec.ts.
// Keep in sync with RING_SUBJECT_SCALE_FLOWS there.
const RING_SUBJECT_SCALE_FLOWS = ['actor-created-at-bust-scale', 'token-created-at-bust-scale', 'ring-switched-on-at-bust-scale', 'chosen-scale-kept'];
recordDimension('ring-subject-scale.flow', covered['ring-subject-scale.flow'], RING_SUBJECT_SCALE_FLOWS);

// The weapon sheet's Damage tile adds SB by the rules (#744) and its own qualities can be
// edited (#745), tests/e2e/weapon-sheet-sb-and-qualities.spec.ts. Keep in sync with WEAPON_SHEET_EDIT_FLOWS there.
const WEAPON_SHEET_EDIT_FLOWS = [
    'melee-damage-adds-sb',
    'thrown-damage-adds-sb',
    'grenade-damage-no-sb',
    'sb-label-follows-rule',
    'rated-quality-needs-level',
    'quality-added-from-picker',
    'own-quality-removed',
    'derived-quality-not-removable',
    'dropped-quality-added',
];
recordDimension('weapon-sheet-edit.flow', covered['weapon-sheet-edit.flow'], WEAPON_SHEET_EDIT_FLOWS);

// Each line refuses its own skills untrained (#757), tests/e2e/untrained-skill-rule.spec.ts.
// Keep in sync with CASES there.
const UNTRAINED_SKILL_RULE_CASES = [
    'dh2:forbiddenLore:refused',
    'dh2:acrobatics:rolled',
    'rt:acrobatics:refused',
    'rt:awareness:rolled',
    'bc:operate:refused',
    'bc:operate:rolled',
];
recordDimension('untrained-skill.rule', covered['untrained-skill.rule'], UNTRAINED_SKILL_RULE_CASES);

// A BC characteristic choice reaches the character (#729), tests/e2e/bc-perfection-motivation.spec.ts.
// Keep in sync with BC_PERFECTION_FLOWS there.
const BC_PERFECTION_FLOWS = ['picks-become-modifiers', 'builder-applies-picks'];
recordDimension('bc-perfection.flow', covered['bc-perfection.flow'], BC_PERFECTION_FLOWS);

// Power-armour sub-systems fit, cap and change AP (#730), tests/e2e/bc-power-armour-subsystems.spec.ts.
// Keep in sync with BC_POWER_ARMOUR_FLOWS there.
const BC_POWER_ARMOUR_FLOWS = ['three-subsystems-fit', 'fourth-subsystem-refused', 'ceramite-raises-body-ap', 'careful-maintenance-adds-slots'];
recordDimension('bc-power-armour.flow', covered['bc-power-armour.flow'], BC_POWER_ARMOUR_FLOWS);

// The typed settings table (#712), tests/e2e/settings-table.spec.ts. Keep in sync with SETTINGS_TABLE_FLOWS there.
const SETTINGS_TABLE_FLOWS = ['table-keys-registered', 'accessor-reads-stored-value', 'movement-automation-off-plain-cost'];
recordDimension('settings-table.flow', covered['settings-table.flow'], SETTINGS_TABLE_FLOWS);

// The bundled client build (#705), tests/e2e/boot-bundle.spec.ts. Keep in sync with BOOT_BUNDLE_FLOWS there.
const BOOT_BUNDLE_FLOWS = ['boot-fetches-one-module', 'class-names-survive-minify', 'module-map-shares-instances', 'templates-load-without-requests'];
recordDimension('boot-bundle.flow', covered['boot-bundle.flow'], BOOT_BUNDLE_FLOWS);

// Compendium reads on ready (#706), tests/e2e/ready-pack-reads.spec.ts. Keep in sync with READY_PACK_READS_FLOWS there.
const READY_PACK_READS_FLOWS = [
    'ready-indexes-each-pack-once',
    'ready-reads-no-pack-documents',
    'owned-items-one-read-per-pack',
    'name-cache-asks-no-pack',
    'skill-tooltips-from-index',
];
recordDimension('ready-pack-reads.flow', covered['ready-pack-reads.flow'], READY_PACK_READS_FLOWS);

// Self-hosted fonts (#709), tests/e2e/self-hosted-fonts.spec.ts. Keep in sync with SELF_HOSTED_FONTS_FLOWS there.
const SELF_HOSTED_FONTS_FLOWS = ['no-google-font-requests', 'system-faces-load', 'material-icons-render-as-glyphs'];
recordDimension('self-hosted-fonts.flow', covered['self-hosted-fonts.flow'], SELF_HOSTED_FONTS_FLOWS);

// The origin-path prompt skips authored-build pregens (#541), tests/e2e/pregen-origin-prompt.spec.ts.
// Keep in sync with ORIGIN_PROMPT_FLOWS there.
const ORIGIN_PROMPT_FLOWS = ['pregen-opens-without-prompt', 'unbuilt-character-prompted'];
recordDimension('origin-prompt.flow', covered['origin-prompt.flow'], ORIGIN_PROMPT_FLOWS);

// A character sheet reads its own line from its class (#596), tests/e2e/per-line-sheet-theme.spec.ts.
// Keep in sync with PER_LINE_SHEET_THEME_FLOWS there.
const PER_LINE_SHEET_THEME_FLOWS = ['dh2-sheet-reads-its-line', 'rt-sheet-reads-its-line', 'lines-theme-differently', 'rt-frames-in-void'];
recordDimension('per-line-sheet-theme.flow', covered['per-line-sheet-theme.flow'], PER_LINE_SHEET_THEME_FLOWS);

// Psychic powers charge the XP their own line prints (content#30), tests/e2e/psychic-printed-xp.spec.ts.
// Keep in sync with PSYCHIC_PRINTED_XP_FLOWS there.
const PSYCHIC_PRINTED_XP_FLOWS = [
    'dh2-charges-dh2-printing',
    'bc-charges-bc-printing',
    'cauterise-carries-300',
    'dh2-tiers-by-printed-psy-rating',
    'bc-lists-every-book-once',
    'disciplines-as-printed',
];
recordDimension('psychic-printed-xp.flow', covered['psychic-printed-xp.flow'], PSYCHIC_PRINTED_XP_FLOWS);

// Psychic power prerequisites are stored and enforced (#673), tests/e2e/psychic-prerequisites.spec.ts.
// Keep in sync with PSYCHIC_PREREQUISITE_FLOWS there.
const PSYCHIC_PREREQUISITE_FLOWS = [
    'smite-loads-printed-prerequisite',
    'willpower-gate-blocks',
    'willpower-gate-clears',
    'sheet-keeps-prerequisites',
    'bc-alignment-and-corruption-gate',
    'gated-names-not-truncated',
    'available-only-toggle',
    'gate-chips-full-contrast',
    'gate-chips-langpack-labels',
];
recordDimension('psychic-prerequisites.flow', covered['psychic-prerequisites.flow'], PSYCHIC_PREREQUISITE_FLOWS);

// The weapon sheet's Penetration tile (#614), tests/e2e/weapon-sheet-penetration.spec.ts.
// Keep in sync with WEAPON_PENETRATION_FLOWS there.
const WEAPON_PENETRATION_FLOWS = ['label-fits-default-width', 'label-fits-min-width', 'banded-weapon-shows-band-penetration', 'own-penetration-unchanged'];
recordDimension('weapon-penetration.flow', covered['weapon-penetration.flow'], WEAPON_PENETRATION_FLOWS);

// The damage card's chrome (#615), tests/e2e/damage-card-layout.spec.ts.
// Keep in sync with DAMAGE_CARD_LAYOUT_FLOWS there.
const DAMAGE_CARD_LAYOUT_FLOWS = ['overline-from-langpack', 'effective-value-one-line', 'card-reads-on-dark-theme'];
recordDimension('damage-card-layout.flow', covered['damage-card-layout.flow'], DAMAGE_CARD_LAYOUT_FLOWS);

// The area results card's provenance rows (#616), tests/e2e/area-difficulty-row.spec.ts.
// Keep in sync with AREA_DIFFICULTY_ROW_FLOWS there.
const AREA_DIFFICULTY_ROW_FLOWS = ['no-zero-difficulty-row', 'tests-and-statement-kept', 'results-read-on-dark-theme'];
recordDimension('area-difficulty-row.flow', covered['area-difficulty-row.flow'], AREA_DIFFICULTY_ROW_FLOWS);

// The Combat tab's Armour | Movement row fits the sheet (#617, #620), tests/e2e/combat-tab-layout.spec.ts.
// Keep in sync with COMBAT_TAB_LAYOUT_FLOWS there.
const COMBAT_TAB_LAYOUT_FLOWS = ['pc-default-width', 'pc-min-width', 'npc-default-width', 'npc-min-width'];
recordDimension('combat-tab-layout.flow', covered['combat-tab-layout.flow'], COMBAT_TAB_LAYOUT_FLOWS);

// The Event Tracker's window title (#618), tests/e2e/event-tracker-title.spec.ts.
// Keep in sync with EVENT_TRACKER_TITLE_FLOWS there.
const EVENT_TRACKER_TITLE_FLOWS = ['adventure-world-titled-after-adventure', 'campaign-world-titled-after-world'];
recordDimension('event-tracker-title.flow', covered['event-tracker-title.flow'], EVENT_TRACKER_TITLE_FLOWS);

// Grenade detection from structured weapon data (#619) and grenade riders read from
// pack data (#135), tests/e2e/grenade-throw.spec.ts. Keep in sync with GRENADE_THROW_FLOWS there.
const GRENADE_THROW_FLOWS = [
    'frag-reads-as-grenade',
    'grenade-needs-no-training',
    'grenade-damage-adds-no-strength-bonus',
    'damage-prompt-type-unclipped',
    'damage-prompt-rolls-and-cancels',
    'save-grenade-opens-dialog-on-it',
    'dialog-lists-only-rider-grenades',
    'dialog-selection-shows-its-rider',
    'save-grenade-card-posted',
    'rider-card-reads-pack-data',
    'damage-grenade-throws-with-blast',
    'damaging-rider-grenade-takes-weapon-roll',
    'damaging-rider-follows-damage',
    'rider-area-placed-on-throw',
    'rider-resolve-rolls-each-caught',
    'rider-condition-applied-to-token',
    'damaging-rider-resolves-after-damage',
    'rider-psyker-only-condition-with-visual',
    'rad-rider-damage-penalty-row',
];
recordDimension('grenade-throw.flow', covered['grenade-throw.flow'], GRENADE_THROW_FLOWS);

// A lean item added to an existing actor joins at once (#621), tests/e2e/created-item-hydrate.spec.ts.
// Keep in sync with CREATED_ITEM_HYDRATE_FLOWS there.
const CREATED_ITEM_HYDRATE_FLOWS = ['created-item-joined-at-once', 'joined-without-db-write', 'item-sheet-shows-profile'];
recordDimension('created-item-hydrate.flow', covered['created-item-hydrate.flow'], CREATED_ITEM_HYDRATE_FLOWS);

// Spray / Blast area templates and the no-damage area card (#599, #600, #601),
// tests/e2e/area-attacks.spec.ts. Keep in sync with AREA_ATTACK_FLOWS there.
const AREA_ATTACK_FLOWS = [
    'spray-places-cone',
    'spray-card-no-attack-roll',
    'spray-card-qualities-spaced',
    'spray-resolves-caught',
    'blast-places-circle',
    'blast-resolves-caught',
    'blast-rolls-damage-per-creature',
    'no-damage-area-card',
];
recordDimension('area-attack.flow', covered['area-attack.flow'], AREA_ATTACK_FLOWS);

// Smokescreens and the Quick Template tool as Regions (#758),
// tests/e2e/smoke-and-quick-template.spec.ts. Keep in sync with AREA_REGION_FLOWS there.
const AREA_REGION_FLOWS = [
    'smoke-places-cloud',
    'smoke-blocks-sight',
    'smoke-card-states-cloud',
    'smoke-blinds-inside-when-set',
    'smoke-blind-lifts-on-leaving',
    'quick-template-places-region',
    'quick-template-blinds-inside',
];
recordDimension('area-region.flow', covered['area-region.flow'], AREA_REGION_FLOWS);

// Character generation per line (#760), tests/e2e/char-gen-line-rules.spec.ts.
// Keep in sync with CHAR_GEN_LINE_RULES there.
const CHAR_GEN_LINE_RULES = ['dh2-home-world-keeps-dice', 'dh2-roll-adds-no-home-world-bonus', 'dh2-point-buy-start-and-cap', 'rt-rolls-on-25'];
recordDimension('char-gen.line-rule', covered['char-gen.line-rule'], CHAR_GEN_LINE_RULES);

// DH2 starting Influence generated as a characteristic (#807), tests/e2e/influence-generation.spec.ts.
// Keep in sync with INFLUENCE_GENERATION there.
const INFLUENCE_GENERATION = ['highborn-keeps-highest', 'feral-world-keeps-lowest', 'hive-world-rolls-2d10'];
recordDimension('char-gen.influence', covered['char-gen.influence'], INFLUENCE_GENERATION);

// Auspex scans (#759), tests/e2e/auspex-scan.spec.ts. Keep in sync with AUSPEX_FLOWS there.
const AUSPEX_FLOWS = [
    'scan-finds-contact-in-range',
    'scan-wall-blocks',
    'scan-out-of-range-missed',
    'scan-card-states-contacts',
    'scan-failure-reads-nothing',
    'scan-once-per-round',
    'wall-config-shows-scan-fields',
];
recordDimension('auspex.flow', covered['auspex.flow'], AUSPEX_FLOWS);

// Scene mechanisms (locked doors, cogitator consoles), tests/e2e/scene-mechanisms.spec.ts.
// Keep in sync with MECHANISM_FLOWS there.
const MECHANISM_FLOWS = [
    'door-control-installed',
    'door-offers-methods',
    'door-pass-unlocks',
    'door-card-shows-difficulty',
    'door-fail-holds',
    'door-pass-forces-open',
    'sealed-door-refuses',
    'cogitator-hud-button',
    'cogitator-sealed-until-passed',
    'cogitator-command-opens-door',
    'cogitator-submenu-light',
    'cogitator-submenu-region',
    'cogitator-records-open-terminal',
];
recordDimension('mechanism.flow', covered['mechanism.flow'], MECHANISM_FLOWS);

// Exploration rounds (metered movement outside combat), tests/e2e/exploration-rounds.spec.ts.
// Keep in sync with EXPLORATION_FLOWS there.
const EXPLORATION_FLOWS = [
    'toolbar-opens-window',
    'window-starts-rounds',
    'hud-shows-remaining',
    'move-within-allowance',
    'spend-recorded',
    'move-past-queued',
    'queue-walks-on',
    'queue-dropped',
    'queue-player-client',
    'queue-waits-while-paused',
    'tick-refills',
    'gm-move-exempt',
    'teleport-exempt',
    'combat-suspends',
    'switch-off-frees',
    'window-lists-characters',
    'window-lists-once',
    'window-stays-on-escape',
    'window-next-round',
    'window-speed-limit',
    'movement-style',
    'window-timer',
];
recordDimension('exploration.flow', covered['exploration.flow'], EXPLORATION_FLOWS);

// Burst damage on its attack card, Apply all hits, Undo, Standard Attack +10 and the evasion
// row's button sizing, tests/e2e/combat-burst-undo.spec.ts. Keep in sync with COMBAT_BURST_FLOWS there.
const COMBAT_BURST_FLOWS = [
    'standard-attack-plus-ten',
    'evasion-buttons-size-to-labels',
    'evasion-warns-reaction-loses-full-aim',
    'burst-damage-on-attack-card',
    'apply-all-hits-one-card',
    'apply-all-hits-wounds',
    'undo-restores-wounds',
];
recordDimension('combat-burst.flow', covered['combat-burst.flow'], COMBAT_BURST_FLOWS);

// The tests a hit demands of its target, rolled, applied and ruled by the GM (#769),
// tests/e2e/hit-tests.spec.ts. Keep in sync with HIT_TEST_FLOWS there.
const HIT_TEST_FLOWS = [
    'hit-tests-card-after-damage',
    'hit-test-row-shows-rating-modifier',
    'concussive-failure-stuns-target',
    'gm-ruling-passed-takes-stun-back',
    'toxic-rolled-at-once-out-of-combat',
    'toxic-failure-deals-damage',
];
recordDimension('hit-tests.flow', covered['hit-tests.flow'], HIT_TEST_FLOWS);

// Creatures that repair themselves in combat, tests/e2e/self-repair.spec.ts. Keep in sync with
// SELF_REPAIR_FLOWS there.
const SELF_REPAIR_FLOWS = [
    'necron-carries-printed-traits',
    'unnatural-strength-counts',
    'regeneration-heals-at-turn-start',
    'dead-necron-keeps-its-body',
    'reanimation-stands-it-up',
    'gm-ruling-puts-it-down-and-up',
    'bad-failure-ends-it',
    'body-settles-a-round-later',
];
recordDimension('self-repair.flow', covered['self-repair.flow'], SELF_REPAIR_FLOWS);

// Critical Effects that throw the target: rolled, stated on the card and moved by the GM (#767),
// tests/e2e/crit-movement.spec.ts. Keep in sync with CRIT_MOVEMENT_FLOWS there.
const CRIT_MOVEMENT_FLOWS = [
    'thrown-card-states-distance',
    'away-moves-token-from-attacker',
    'wall-stops-thrown-token',
    'scatter-card-draws-diagram',
    'scatter-moves-token-rolled-distance',
];
recordDimension('crit-movement.flow', covered['crit-movement.flow'], CRIT_MOVEMENT_FLOWS);

// The combat rules the attack dialog applies by itself (Half Aim, bracing, Defensive Stance,
// the dead out of melee, the target list outside combat), tests/e2e/combat-dialog-rules.spec.ts.
// Keep in sync with COMBAT_DIALOG_FLOWS there.
const COMBAT_DIALOG_FLOWS = [
    'half-aim-greys-after-half-action',
    'unbraced-heavy-selected',
    'braced-heavy-clears',
    'defensive-stance-penalty',
    'into-melee-penalty',
    'dead-target-not-in-melee',
    'target-list-outside-combat',
    'target-list-unmet-by-disposition',
    'target-list-hidden-combatant',
];
recordDimension('combat-dialog.flow', covered['combat-dialog.flow'], COMBAT_DIALOG_FLOWS);

// What a turn's actions are spent on and given back (#768), tests/e2e/turn-budget.spec.ts.
// Keep in sync with TURN_BUDGET_FLOWS there.
const TURN_BUDGET_FLOWS = [
    'aim-taken-is-selected',
    'attack-spends-and-uses-aim',
    'full-action-closed-for-player',
    'sheet-action-greys',
    'free-attack-after-move',
    'free-attack-spends-nothing',
    'free-attack-once',
    'undo-refunds-move',
    'undo-refunds-attack',
    'full-move-on-first-step',
    'diagonals-cost-what-the-ruler-shows',
    'gm-moves-past-limit',
];
recordDimension('turn-budget.flow', covered['turn-budget.flow'], TURN_BUDGET_FLOWS);

// A creature entering and leaving a body (#763), tests/e2e/hosted-profile.spec.ts.
recordDimension('hosted-profile.flow', covered['hosted-profile.flow'], ['enters-the-body', 'leaves-as-itself']);

// Actor sheets redraw only the open tab (#747), tests/e2e/open-tab-render.spec.ts. Keep in sync with OPEN_TAB_RENDER_FLOWS there.
const OPEN_TAB_RENDER_FLOWS = ['update-draws-open-tab-only', 'opened-tab-shows-the-edit', 'unchanged-tab-not-redrawn'];
recordDimension('open-tab-render.flow', covered['open-tab-render.flow'], OPEN_TAB_RENDER_FLOWS);

// Range on a feet grid, retargeting and Fate re-rolls (#233, #761, #762, #764),
// tests/e2e/range-feet-and-retarget.spec.ts. Keep in sync with RANGE_RETARGET_FLOWS there.
const RANGE_RETARGET_FLOWS = [
    'feet-diagonal-neighbour-engaged',
    'feet-orthogonal-neighbour-engaged',
    'feet-distance-in-metres',
    'retarget-recomputes-size',
    'canvas-target-survives-form-change',
    'fate-reroll-spends-ammo-once',
    'card-buttons-have-tooltips',
    'clipless-natural-weapon-fires',
];
recordDimension('range-retarget.flow', covered['range-retarget.flow'], RANGE_RETARGET_FLOWS);

// The Session 26 bundle (#777, #782, …), tests/e2e/session-26-bundle.spec.ts.
// Keep in sync with SESSION_26_FLOWS there.
const SESSION_26_FLOWS = [
    'per-token-reaction-budget',
    'proxy-heals-unowned-token',
    'sub-square-token-centred',
    'crit-condition-duration',
    'party-xp-from-sheet',
    'npc-faction-holds',
    'npc-custom-stats-editable',
    'npc-combat-tab-fatigue',
    'npc-sidebar-rows-stacked',
    'effect-picker-falls-back-to-statuses',
    'armour-notice-equips',
];
recordDimension('session-26.flow', covered['session-26.flow'], SESSION_26_FLOWS);

// Melee engagement, leaving melee, declared moves and Charge (#804, #770, #805, #806),
// tests/e2e/melee-engagement.spec.ts. Keep in sync with MELEE_ENGAGEMENT_FLOWS there.
const MELEE_ENGAGEMENT_FLOWS = [
    'tracker-shows-engaged',
    'container-engages-no-one',
    'gm-resets-and-disengages',
    'gang-up-ratio-on-card',
    'shooting-into-melee-auto',
    'ranged-refused-while-engaged',
    'leave-melee-held-then-released',
    'move-declared-as-half',
    'charge-greys-and-moves',
];
recordDimension('melee-engagement.flow', covered['melee-engagement.flow'], MELEE_ENGAGEMENT_FLOWS);

// No-damage weapons and range-band damage (#601, #608), tests/e2e/damage-profiles.spec.ts.
// Keep in sync with DAMAGE_PROFILE_FLOWS there.
const DAMAGE_PROFILE_FLOWS = [
    'no-damage-attack-card',
    'no-damage-weapon-card',
    'no-damage-sheet-dash',
    'band-near-damage',
    'band-far-damage',
    'weapon-card-unwrapped',
];
recordDimension('damage-profile.flow', covered['damage-profile.flow'], DAMAGE_PROFILE_FLOWS);

// Attack cues on a live canvas (#594), tests/e2e/attack-cues.spec.ts.
// Keep in sync with ATTACK_CUE_FLOWS there.
const ATTACK_CUE_FLOWS = ['hit-draws-cue', 'miss-draws-cue', 'world-switch-off-draws-nothing', 'settings-listed'];
recordDimension('attack-cue.flow', covered['attack-cue.flow'], ATTACK_CUE_FLOWS);
// tests/e2e/attack-cue-outcomes.spec.ts — ATTACK_CUE_OUTCOMES: every cue event drawn on the GM's and a player's client (#594).
const ATTACK_CUE_OUTCOMES = [
    'fire',
    'hit',
    'miss',
    'critical',
    'jam',
    'overheat',
    'explode',
    'scatter',
    'blast',
    'spray',
    'melee-hit',
    'melee-miss',
    'parry',
    'dodge',
    'manifest',
    'phenomena',
    'perils',
];
recordDimension('attack-cue.outcome', covered['attack-cue.outcome'], ATTACK_CUE_OUTCOMES);

// The move mode cleared at turn end and encounter end (#610), tests/e2e/move-mode-turn-end.spec.ts.
// Keep in sync with MOVE_MODE_FLOWS there.
const MOVE_MODE_FLOWS = ['toggle-sets-mode', 'turn-change-clears-mode', 'combat-end-clears-mode'];
recordDimension('move-mode.flow', covered['move-mode.flow'], MOVE_MODE_FLOWS);

// Event completion hooks, adventure graphs and the PC portrait journal (#591, #592, #590),
// tests/e2e/event-tracker-auto.spec.ts. Keep in sync with EVENT_TRACKER_AUTO_FLOWS there.
const EVENT_TRACKER_AUTO_FLOWS = ['item-acquired-auto-resolves', 'gm-undo-persists', 'adventure-graph-loads', 'pc-portrait-journal-opens'];
recordDimension('event-tracker-auto.flow', covered['event-tracker-auto.flow'], EVENT_TRACKER_AUTO_FLOWS);

// Subtlety adjuster dimension exercised by tests/e2e/subtlety.spec.ts.
// Direction #7: per-flow drive of the content-agnostic adjuster surface
// (manual / inquest primitives, talent-borne event / passive / clamp
// adjusters with the equip gate and loss floor, post-delete teardown).
recordDimension('subtlety.flow', covered['subtlety.flow'], SUBTLETY_FLOWS);

// Damage pipeline dimension exercised by tests/e2e/damage.spec.ts.
// Drives source-code coverage on `src/module/documents/base-actor.ts`,
// `src/module/documents/acolyte.ts`, and `src/module/documents/npc.ts`
// (applyDamage / applyFatigue / spendFate / healWounds + the
// `prepareDerivedData` paths re-run on every actor.update).
recordDimension('damage.flow', covered['damage.flow'], DAMAGE_FLOWS);

// Modifier / equipment-effect pipeline dimension exercised by
// tests/e2e/modifiers.spec.ts. Pushes source-code coverage on the
// modifier-template + creature.prepareEmbeddedData chain (talent/trait/
// condition modifiers, equippable AP aggregation, transferred AEs, and
// the unequip rollback path that re-runs _computeItemModifiers on item
// update).
recordDimension('modifier.flow', covered['modifier.flow'], MODIFIER_FLOWS);

// Dark-Heresy-flavoured item DataModel dimension exercised by
// tests/e2e/dh-special-items.spec.ts. Pushes source-code coverage on the
// per-type DataModels under src/module/data/item/ (mutation, mental-disorder,
// critical-injury, malignancy, cybernetic, plus the drug→GearData and
// peer→PeerEnemyData type-id aliases registered in hooks-manager.ts).
recordDimension('dh-special-item.flow', covered['dh-special-item.flow'], DH_SPECIAL_ITEM_FLOWS);

// Vehicle + starship gameplay dimension exercised by
// tests/e2e/vehicle-starship.spec.ts. Pushes source-code coverage on
// `src/module/data/actor/vehicle.ts` (integrity / altitude /
// _applyVehicleTraitModifiers / derived getters),
// `src/module/data/actor/starship.ts` (prepareEmbeddedData walk over
// shipComponent / shipWeapon / shipUpgrade, _prepareResources +
// _prepareCombatStats deriving hull / morale percentages), and the
// item-bucketing branches in `src/module/applications/actor/{vehicle,starship}-sheet.ts`.
recordDimension('vehicle-starship.flow', covered['vehicle-starship.flow'], VEHICLE_STARSHIP_FLOWS);

// WH40KVehicle Document-class coverage exercised by
// tests/e2e/vehicle-methods.spec.ts. Pushes source-code coverage on
// `src/module/documents/vehicle.ts` — every public getter (faction /
// subfaction / subtype / threatLevel / armour / front / side / rear /
// availability / manoeuverability / carryingCapacity / integrity /
// speed / crew / vehicleClass / size) and the four rollItem branches
// (missing item, no user character, non-weapon warn, weapon-attack
// delegation through DHTargetedActionManager). Complements
// vehicle-starship.flow, which covers the DataModel + sheet surfaces.
const VEHICLE_METHODS_FLOWS = [
    'getter-faction',
    'getter-subfaction',
    'getter-subtype',
    'getter-threat-level',
    'getter-armour',
    'getter-front',
    'getter-side',
    'getter-rear',
    'getter-availability',
    'getter-manoeuverability',
    'getter-carrying-capacity',
    'getter-integrity',
    'getter-speed',
    'getter-crew',
    'getter-vehicle-class',
    'getter-size',
    'rollItem-missing-item',
    'rollItem-no-character',
    'rollItem-non-weapon',
    'rollItem-weapon-delegation',
];
recordDimension('vehicle-methods.flow', covered['vehicle-methods.flow'], VEHICLE_METHODS_FLOWS);

// XP gain + advancement flows exercised by tests/e2e/xp-advancement.spec.ts.
// Each key is a recordCoverage('xp.flow', ...) call in the spec. Pushes
// source-code coverage on character.ts experience schema / _prepareExperience
// / _computeExperienceSpent, creature.ts skill schema + _prepareSkills, and
// the AdvancementDialog + AddXPDialog application classes.
const XP_FLOWS = [
    'xp-earned-increments',
    'xp-spent-tracks',
    'xp-remaining-calculates',
    'add-xp-prompt-render',
    'advancement-dialog-render',
    'purchase-talent-grants-modifier',
    'purchase-skill-advance',
];
recordDimension('xp.flow', covered['xp.flow'], XP_FLOWS);

// Data-migration and compendium-resync flows exercised by
// tests/e2e/migrations.spec.ts. Pushes source-code coverage on
// `src/module/wh40k-rpg-migrations.ts` (checkAndMigrateWorld baseline write),
// `src/module/compendium-resync.ts` (resyncWorldFromCompendiums + name-index
// build path via getNameIndexFor), and DataModel `_migrateData` overrides
// (TalentData prerequisites/aptitudes/specialization migration). Keys MUST
// match the recordCoverage('migration.flow', ...) calls in the spec.
const MIGRATION_FLOWS = [
    'talent-lists-and-specialisation-read-on-create',
    'active-effect-label-migrates-to-name',
    'system-version-migration-runs',
    'compendium-resync-runs',
    'icon-deprecation-migrates-to-img',
    'migration-doesnt-break-existing-records',
];
recordDimension('migration.flow', covered['migration.flow'], MIGRATION_FLOWS);

recordDimension('dh2.fate', covered['dh2.fate'], ['fate-track']);
recordDimension('dh2.corruption', covered['dh2.corruption'], ['corruption-track']);
recordDimension('dh2.insanity', covered['dh2.insanity'], ['insanity-track']);
recordDimension('dh2.origin-path', covered['dh2.origin-path'], ['create-and-embed']);
recordDimension('dh2.elite-advance', covered['dh2.elite-advance'], ['compendium-read']);

// OriginPathBuilder dialog flows driven by tests/e2e/origin-path-builder.spec.ts.
// Each flow drives a distinct cluster of actions in
// src/module/applications/character-creation/origin-path-builder.ts: step
// navigation (#goToStep, #goToLineage, #skipLineage), origin preview/confirm
// (#previewOriginCard, #confirmSelection), reset of in-memory state, and a
// multi-step walk through every DH2 origin step. Keys MUST match the
// recordCoverage('origin-builder.flow', ...) calls in the spec.
const ORIGIN_BUILDER_FLOWS = [
    'builder-renders-step-list',
    'builder-advance-to-next-step',
    'builder-back-to-previous-step',
    'builder-select-origin-card',
    'builder-confirm-origin-embeds-on-actor',
    'builder-cancel-or-reset',
    'builder-completes-full-path',
];
recordDimension('origin-builder.flow', covered['origin-builder.flow'], ORIGIN_BUILDER_FLOWS);

// Per-system gameplay flows for the 5 non-DH2 FFG-family systems, exercised
// by tests/e2e/per-system-flows.spec.ts. One key per system covers the
// signature surface that is actually present on CharacterBaseData today
// (chaosAlignment for BC, corruption+insanity for DH1, originPath.chapter
// for DW, originPath.regiment for OW, rogueTrader.profitFactor+endeavour
// for RT). Pushes source-code coverage on
// src/module/data/actor/concrete/{bc,dh1,dw,ow,rt}-character.ts and the
// per-system config dispatch in src/module/config/game-systems/.
const PER_SYSTEM_FLOWS = ['bc-infamy', 'dh1-corruption-insanity', 'dw-renown-and-chapter', 'ow-comrades-and-regiment', 'rt-profit-factor-and-dynasty'];
recordDimension('per-system.flow', covered['per-system.flow'], PER_SYSTEM_FLOWS);

// Wealth / currency mechanic flows exercised by tests/e2e/wealth.spec.ts.
// One key per system's signature currency track (Influence for DH1/DH2,
// Requisition for DW/OW, throneGelt for BC, Profit Factor spending for RT)
// plus the AcquisitionDialog construction + _prepareContext + _logAcquisition
// + PF critical-failure decrement flow. Pushes source-code coverage on
// src/module/data/actor/character.ts (the shared influence / requisition /
// throneGelt / rogueTrader.profitFactor schema fields + their update paths)
// and src/module/applications/dialogs/acquisition-dialog.ts (constructor +
// availability/craftsmanship modifier tables + flag-backed history log).
// Keys MUST match the recordCoverage('wealth.flow', ...) calls in the spec.
const WEALTH_FLOWS = [
    'dh2-influence-track',
    'dh1-influence-track',
    'dw-requisition-track',
    'ow-requisition-track',
    'bc-gelt-track',
    'rt-profit-factor-spending',
    'acquisition-dialog-flow',
];
recordDimension('wealth.flow', covered['wealth.flow'], WEALTH_FLOWS);

// CompendiumBrowser + uuid-name-cache flows exercised by
// tests/e2e/compendium-browser.spec.ts. Pushes source-code coverage on
// `src/module/applications/compendium-browser.ts` (constructor, render,
// _prepareContext, _getFilteredResults, _passesFilters search + source +
// pack-prefix branches, _onSearch, _onItemClick) and
// `src/module/utils/uuid-name-cache.ts` (build, getName hit + miss/broken,
// expandTemplates token + passthrough, isReady). Keys MUST match the
// recordCoverage('compendium-browser.flow', ...) calls in the spec.
const COMPENDIUM_BROWSER_FLOWS = [
    'browser-renders',
    'browser-filter-by-pack',
    'browser-filter-by-system',
    'browser-search-by-name',
    'browser-select-result',
    'uuid-cache-resolves-name',
    'uuid-cache-expand-templates',
    'uuid-cache-warm',
];
recordDimension('compendium-browser.flow', covered['compendium-browser.flow'], COMPENDIUM_BROWSER_FLOWS);

// GrantsManager + TransactionManager flows exercised by
// tests/e2e/managers.spec.ts. Pushes source-code coverage on
// `src/module/managers/grants-manager.ts` (applyItemGrants /
// reverseAppliedGrants / loadAppliedState / hasAppliedGrants paths via
// talent items declaring `system.grantsV2` skill + item grants, plus the
// legacy `system.grants.specialAbilities` round-trip on TalentData). Keys
// MUST match the recordCoverage('managers.flow', ...) calls in the spec.
// (The native transaction-manager flows were removed with the Item Piles
// trading consolidation.)
const MANAGER_FLOWS = ['grants-talent-grants-skill', 'grants-talent-grants-talent', 'grants-revoke-on-item-delete', 'grants-special-ability-on-actor'];
recordDimension('managers.flow', covered['managers.flow'], MANAGER_FLOWS);

// Handlebars helpers, typed i18n wrapper, uuid-name-cache helper paths,
// and the @UUID enricher pipeline exercised by tests/e2e/helpers.spec.ts.
// Pushes source-code coverage on src/module/handlebars/handlebars-helpers.ts
// (themeClassFor / select-block / concat / dhlog / isPsychicAttack /
// uuid-name / uuid-expand helper bodies), src/module/i18n/t.ts (the
// `params === undefined` short-circuit + format path), src/module/utils/
// uuid-name-cache.ts (getName + expandTemplates lookups), and the
// CONFIG.TextEditor.enrichers @UUID resolution path that
// src/module/enrichers.ts registers alongside its custom enrichers. Keys
// MUST match the recordCoverage('helper.flow', ...) calls in the spec.
const HELPER_FLOWS = [
    'handlebars-themeClassFor-helper',
    'handlebars-select-block-helper',
    'handlebars-concat-helper',
    'handlebars-dhlog-helper',
    'handlebars-isPsychicAttack',
    'handlebars-uuid-name',
    'handlebars-uuid-expand',
    'i18n-t-wrapper',
    'enricher-@UUID-resolves',
    // Extended in round-8 to push helpers/* coverage on the two modules
    // no other Tier B spec touched (skill-uuid-helper.ts at 0% / 40.9%,
    // helpers/effects.ts at 0% / 50.8%).
    'skill-uuid-helper-parseSkillName',
    'skill-uuid-helper-findSkillUuid',
    'helpers-effects-summarizeChange',
];
recordDimension('helper.flow', covered['helper.flow'], HELPER_FLOWS);

// Pure-logic calculator + utility flows exercised by tests/e2e/calculators.spec.ts.
// Pushes v8 source-code coverage on `src/module/utils/armour-calculator.ts`
// (computeArmour location aggregation + equipped-only filter),
// `src/module/utils/range-calculator.ts` (calculateRangeBracket buckets,
// applyQualityModifiers, isAtMeltaRange, calculateRangeModifier, isOutOfRange,
// formatRangeDisplay), and `src/module/rules/subtlety-adjusters.ts` (clampSubtletyLoss
// passthrough + active-clamp + truncation branches, isSubtletyPrimitive both arms).
// Keys MUST match the recordCoverage('calculator.flow', ...) calls in the spec.
const CALCULATOR_FLOWS = [
    'armour-calculator-aggregates-locations',
    'armour-calculator-equipped-only',
    'range-calculator-band',
    'range-calculator-extreme',
    'subtlety-clamp-edge-cases',
];
recordDimension('calculator.flow', covered['calculator.flow'], CALCULATOR_FLOWS);

// Action-manager dispatch dimension exercised by tests/e2e/action-managers.spec.ts.
// Pushes source-code coverage on `src/module/actions/basic-action-manager.ts`
// (renderChatMessageHTML hook + .roll-control__* click handlers),
// `src/module/actions/combat-action-manager.ts`
// (combatTurn / combatRound hook handlers), `src/module/actions/targeted-action-manager.ts`
// (getSourceToken / getTargetToken /
// createSourceAndTargetData early-return branches), and
// `src/module/actions/reload-action-manager.ts` (static reloadWeapon entry
// point + findSpareAmmunition / hasSpareAmmunition / getEffectiveReloadTime
// helpers). Keys MUST match the recordCoverage('action-manager.flow', ...)
// calls in the spec.
const ACTION_MANAGER_FLOWS = [
    'basic-action-dispatch',
    'combat-action-on-turn',
    'reload-action-dispatch',
    'targeted-action-with-target',
    'chat-card-button-click',
];
recordDimension('action-manager.flow', covered['action-manager.flow'], ACTION_MANAGER_FLOWS);

// Scene-controls toolbar + Token HUD overlay flows exercised by
// tests/e2e/scene-controls-hud.spec.ts. Drills into the
// `getSceneControlButtons` and `renderTokenHUD` hook PAYLOADS — where
// hooks.spec.ts only asserts firing, this dimension verifies the
// system actually installs buttons under the expected category, the
// registered onChange handlers dispatch, and the Token HUD
// `.wh40k-token-movement` button container is injected with working
// click handlers. Drives source coverage on
// `src/module/actions/basic-action-manager.ts` (assignDamage tool
// registration + assignDamageTool dispatch),
// `src/module/actions/targeted-action-manager.ts` (Attack tool
// registration + performWeaponAttack early-returns), and
// `src/module/documents/token.ts` (onTokenHUDRender button-injection
// loop + #setMovementAction click handler). `token-hud-renders` is
// canvas-gated and may not exercise without an activated scene. Keys
// MUST match the recordCoverage('scene-hud.flow', ...) calls in the spec.
const SCENE_HUD_FLOWS = [
    'scene-controls-button-registered',
    'scene-controls-button-onclick',
    'token-hud-renders',
    'token-hud-system-buttons',
    'token-effects-via-hud',
    'scene-controls-per-category',
];
recordDimension('scene-hud.flow', covered['scene-hud.flow'], SCENE_HUD_FLOWS);

// NPC tooling pipeline flows exercised by tests/e2e/npc-tools.spec.ts.
// Pushes source-code coverage on `src/module/applications/npc/stat-block-parser.ts`
// (parse / parseJSON / parseText + the _parseCharacteristics / _parseWounds /
// _parseMovement / _parseArmour / _parseSkills / _parseWeapons branches that
// fire on a sample DH2 stat block), `src/module/applications/npc/stat-block-exporter.ts`
// (toJSON + toText against a real NPC actor), `src/module/applications/npc/threat-calculator.ts`
// (scaleToThreat in both +1 and -1 directions, getTierInfo, _scaleDamage),
// `src/module/applications/npc/threat-scaler-dialog.ts` (constructor +
// #originalThreat capture + render path), `src/module/applications/npc/difficulty-calculator-dialog.ts`
// (every branch of _getDifficultyRating across ratio buckets + _prepareContext),
// `src/module/applications/npc/encounter-builder.ts` (singleton show + addNPC
// programmatic path + clear + getData snapshot), and
// `src/module/applications/npc/combat-preset-dialog.ts` (library-mode render +
// createPresetFromNPC + addPreset + getPresets + getPreset + applyPresetToNPC
// + deletePresetById round-trip via the static API surface). Keys MUST match
// the recordCoverage('npc-tool.flow', ...) calls in the spec.
const NPC_TOOL_FLOWS = [
    'stat-block-parser-imports-npc',
    'stat-block-exporter-roundtrip',
    'threat-scaler-up-and-down',
    'difficulty-calculator-computes',
    'encounter-builder-add-remove-NPCs',
    'combat-preset-save-and-load-library',
];
recordDimension('npc-tool.flow', covered['npc-tool.flow'], NPC_TOOL_FLOWS);

// Weapon-attack pipeline flows exercised by tests/e2e/weapon-attack.spec.ts.
// Pushes source-code coverage on `src/module/data/item/weapon.ts` (defineSchema
// getters: usesAmmo, isEmpty, isRangedWeapon, isMeleeWeapon; prepareDerivedData
// / _computeModifiers paths; clip + rateOfFire schema fields round-tripping
// through update writes), `src/module/applications/prompts/damage-roll-dialog.ts` (prepareDamageRoll +
// _performRoll → Roll.evaluate + sendActionDataToChat). Also covers the
// `src/module/documents/acolyte.ts` rollItem weapon / psychicPower branches +
// `src/module/documents/npc.ts` applyDamage armour-reduction branch. Keys MUST
// match the recordCoverage('weapon-attack.flow', ...) calls in the spec.
const WEAPON_ATTACK_FLOWS = [
    'weapon-attack-rolls-to-hit',
    'weapon-attack-consumes-ammo',
    'weapon-attack-out-of-ammo',
    'damage-roll-applies-armour',
    'psychic-power-roll',
    'weapon-modes',
];
recordDimension('weapon-attack.flow', covered['weapon-attack.flow'], WEAPON_ATTACK_FLOWS);

// Macro-manager flows exercised by tests/e2e/macros.spec.ts. Drives
// source-code coverage on `src/module/macros/macro-manager.ts` —
// the create-and-assign-to-hotbar paths (`createItemMacro`,
// `createSkillMacro`, `createCharacteristicMacro`) and the
// dispatch-from-hotbar paths (`rollItemMacro`, `rollSkillMacro`,
// `rollCharacteristicMacro`) wired into `game.wh40k.*` by
// `src/module/hooks-manager.ts`. Keys MUST match the
// recordCoverage('macro.flow', ...) calls in the spec.
const MACRO_FLOWS = [
    'create-item-macro',
    'create-skill-macro',
    'create-characteristic-macro',
    'roll-item-macro',
    'roll-skill-macro',
    'roll-characteristic-macro',
];
recordDimension('macro.flow', covered['macro.flow'], MACRO_FLOWS);

// Rules-engine pure-logic flows exercised by tests/e2e/rules-engine.spec.ts.
// Each key maps to a single dynamic-imported entry point on a rules/
// module that no other Tier B spec drives directly. Pushes source-code
// coverage on `src/module/rules/damage-type.ts`, `weapon-jam.ts`,
// `weapon-quality-effects.ts`, `critical-damage.ts`, `config.ts`, and
// the formatter side of `ammo.ts` (actor-bound ammo paths are covered
// by weapon-attack / modifiers). Keys MUST match the
// recordCoverage('rule.flow', ...) calls in the spec.
const RULE_FLOWS = [
    'damage-type-dropdown',
    'damage-type-names',
    'damage-type-array',
    'weapon-jam-floor',
    'weapon-jam-shouldRoll',
    'quality-weaponHasQuality',
    'quality-rollDataHasQuality',
    'quality-weaponParryModifiers',
    'critical-damage-getFuzzy',
    'critical-damage-loadTable',
    'critical-damage-invalidateCache',
    'config-fieldMatch',
    'config-toggleUIExpanded',
    'ammo-ammoText',
];
recordDimension('rule.flow', covered['rule.flow'], RULE_FLOWS);

// Second batch of pure-logic rules flows exercised by
// tests/e2e/rules-pure-logic.spec.ts. Each key maps to a canonical RAW
// resolver on a rules/ module that no other Tier B spec drives directly
// (the difficulty ladder, scatter, surprise, retry, two-weapon,
// untrained, cover, pinning, fatigue, fear, hit-locations, hazards,
// healing, attack-options helpers). Pushes source-code coverage on
// `src/module/rules/{difficulties,scatter,surprise,trying-again,
// two-weapon-fighting,untrained-skill,cover,pinning,fatigue,fear,
// hit-locations,hazards,healing,attack-options}.ts` — each at 0% Tier B
// function coverage before this spec landed. Keys MUST match the
// recordCoverage('rule-pure.flow', ...) calls in the spec.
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
];
recordDimension('rule-pure.flow', covered['rule-pure.flow'], RULE_PURE_FLOWS);

// Third batch of pure-logic rules flows exercised by
// tests/e2e/rules-pure-logic-2.spec.ts. Each key maps to a canonical
// affliction / social / vehicle resolver on a rules/ module that no
// other Tier B spec drives directly. Pushes source-code coverage on
// `src/module/rules/{addiction,assistance,disposition,
// hatred,phenomena-modifier,reinforcement,requisition-test,
// test-substitution}.ts` — each at 0% Tier B function
// coverage before this spec landed. Keys MUST match the
// recordCoverage('rule-affliction.flow', ...) calls in the spec.
const RULE_AFFLICTION_FLOWS = [
    'addiction-resolveCheck',
    'addiction-treatmentDays',
    'assistance-bonus',
    'disposition-ladder',
    'disposition-personality',
    'phenomena-modifier-compose',
    'reinforcement-callPlan',
    'requisition-test-target',
    'requisition-test-influenceLoss',
    'area-avoidance-resolve',
];
recordDimension('rule-affliction.flow', covered['rule-affliction.flow'], RULE_AFFLICTION_FLOWS);

// Fourth batch of pure-logic rules flows exercised by
// tests/e2e/rules-occult.spec.ts. Each key maps to a canonical occult /
// chaos / progression resolver on a rules/ module that no other Tier B
// spec drives directly. Pushes source-code coverage on
// `src/module/rules/{daemonic-mastery,dark-pact,exorcism,
// malefic-corruption,possession,psychic-push,summoning-ritual,
// xenos-equipment,inquest,malignancy-test,chaos-backgrounds}.ts` —
// each at 0% Tier B function coverage before this spec landed. Keys
// MUST match the recordCoverage('rule-occult.flow', ...) calls in the
// spec.
const RULE_OCCULT_FLOWS = [
    'daemonic-mastery-buildTest',
    'dark-pact-adjustDisposition',
    'dark-pact-startingDisposition',
    'exorcism-threshold',
    'exorcism-prepareAttempt',
    'exorcism-hostSurvival',
    'malefic-corruption-cost',
    'possession-canUnleash',
    'possession-spendUnleash',
    'possession-resistTarget',
    'psychic-push-resolveMode',
    'summoning-prepareRitual',
    'summoning-bindingDuration',
    'xenos-equipment-isXenos',
    'xenos-equipment-repair',
    'inquest-revelationsCrossed',
    'inquest-revelationThresholds',
    'malignancy-thresholdsCrossed',
    'malignancy-testTarget',
    'chaos-backgrounds-predicates',
];
recordDimension('rule-occult.flow', covered['rule-occult.flow'], RULE_OCCULT_FLOWS);

// Fifth batch of pure-logic rules flows exercised by
// tests/e2e/rules-tactical.spec.ts. Each key maps to a side-effect-free
// tactical / registry resolver on a rules/ module that no other Tier B
// spec drives directly. Several of these modules ship NO vitest unit
// test, so they were at 0% on every coverage surface before this spec
// landed. Pushes source-code coverage on
// `src/module/rules/{aim,attack-specials,
// medicae-mechadendrite,combat-actions,daemon-weapon,daemonhost}.ts`.
// Keys MUST match the recordCoverage('rule-tactical.flow', ...) calls
// in the spec.
const RULE_TACTICAL_FLOWS = [
    'aim-modifiers',
    'aim-calculateBonus',
    'attack-specials-list',
    'attack-specials-names',
    'medicae-mechadendrite-data',
    'combat-actions-all',
    'daemon-weapon-profiles',
    'daemonhost-tiers',
];
recordDimension('rule-tactical.flow', covered['rule-tactical.flow'], RULE_TACTICAL_FLOWS);

// ─────────────────────────────────────────────────────────────────────────
// Parallel-subagent expansion batch — ten new Tier B specs, each driving a
// previously-uncovered source area in its own disjoint spec file. For each,
// the *_FLOWS list below MUST stay in sync with the matching constant /
// recordCoverage('<dimension>', ...) keys in the named spec (the spec is the
// source of truth). The storybook story-render spec
// (tests/storybook/extra-story-render.spec.ts) is intentionally absent here —
// it runs under the separate playwright.storybook config, not Tier B.
// ─────────────────────────────────────────────────────────────────────────

// tests/e2e/rolls-builders.spec.ts — src/module/rolls/* pure builders
// (roll-helpers, roll-data, action-data, extended-test-data, damage-data)
// + dice/basic-roll, none driven by rolls-data.spec.ts.
const ROLLS_BUILDER_FLOWS = [
    'helpers-uuid-shape',
    'helpers-get-degree',
    'helpers-opposed-degrees-matrix',
    'helpers-recursive-update-coerce',
    'helpers-handle-dotnotation-delete',
    'roll-data-clamp-modifier-cap',
    'roll-data-constructor-defaults',
    'roll-data-modified-target-getter',
    'roll-data-active-modifiers-getter',
    'roll-data-attack-special-lookup',
    'roll-data-modifiers-to-rolldata',
    'roll-data-calculate-total-modifiers',
    'roll-data-weapon-subclass-template',
    'roll-data-psychic-subclass-template',
    'action-data-constructor',
    'action-data-effect-switch',
    'action-data-weapon-subclass',
    'action-data-psychic-subclass',
    'extended-test-threshold-and-ladder',
    'extended-test-failure-budget',
    'damage-replace-die-with-dos',
    'damage-hit-totals-and-reset',
    'damage-scatter-direction',
    'basic-roll-construct-formula',
];
recordDimension('rolls-builder.flow', covered['rolls-builder.flow'], ROLLS_BUILDER_FLOWS);

// tests/e2e/dice-engine.spec.ts — src/module/dice/* (barrel, BasicRollWH40K,
// D100Roll subclass) deeper than rolls-data.spec.ts / d100-roll-extras.spec.ts.
const DICE_ENGINE_FLOWS = [
    'dice-module-barrel-exports',
    'basic-roll-construct-formula-base',
    'basic-roll-construct-formula-positive-mod',
    'basic-roll-construct-formula-negative-mod',
    'basic-roll-evaluate-static-no-chat',
    'basic-roll-tojson-fromdata-roundtrip',
    'd100-construct-formula-ignores-modifier',
    'd100-target-getter',
    'd100-success-degrees-of-success',
    'd100-failure-degrees-of-failure',
    'd100-degrees-signed-and-absolute',
    'd100-critical-success',
    'd100-critical-failure',
    'd100-doubles-righteous-fury',
    'd100-evaluate-static-no-dialog',
    'd100-get-tooltip-enhances',
];
recordDimension('dice-engine.flow', covered['dice-engine.flow'], DICE_ENGINE_FLOWS);

// tests/e2e/utils-extra.spec.ts — src/module/utils/* not owned by
// calculators.spec.ts / utils-validators.spec.ts (8 distinct modules).
const UTILS_EXTRA_FLOWS = [
    'encumbrance-carry-capacity',
    'encumbrance-table-exported',
    'origin-ui-characteristic-info',
    'origin-ui-training-label',
    'text-pattern-split-list',
    'text-pattern-to-key',
    'text-pattern-parse-range',
    'text-pattern-parse-value-with-modifier',
    'text-pattern-clean-entry',
    'item-variant-normalize-line-key',
    'item-variant-is-line-container',
    'item-variant-resolve-variant',
    'xp-calculate-total-cost',
    'actor-converter-is-convertible-type',
    'stat-block-validator-validate',
    'origin-chart-layout-compute-full-chart',
];
recordDimension('utils-extra.flow', covered['utils-extra.flow'], UTILS_EXTRA_FLOWS);

// tests/e2e/rules-progression.spec.ts — remaining uncovered src/module/rules/*
// (xenos-features, weapon-training, weapon-modifiers, range).
const RULE_PROGRESSION_FLOWS = [
    'xenos-features-constants',
    'weapon-training-check-noTraining',
    'weapon-training-check-untrained',
    'weapon-training-modifier',
    'weapon-training-description',
    'weapon-modifiers-update',
    'weapon-modifiers-attackBonuses',
    'weapon-modifiers-conditionalToHit',
    'range-calculateWeaponRange-melee',
    'range-calculateWeaponRange-noWeapon',
];
recordDimension('rule-progression.flow', covered['rule-progression.flow'], RULE_PROGRESSION_FLOWS);

// tests/e2e/managers-extra.spec.ts — src/module/managers/{event-tracker,
// item-drop-manager,inventory-generator-manager}.ts (managers.spec.ts owns
// grants/transaction).
const MANAGERS_EXTRA_FLOWS = [
    'event-tracker-register-settings',
    'event-tracker-set-and-get-resolved',
    'event-tracker-is-available',
    'event-tracker-blocking-reasons',
    'event-tracker-compute-character-states',
    'event-tracker-build-content-html',
    'event-tracker-open-dialog',
    'event-tracker-macro-and-scene-control',
    'event-tracker-day-bar-and-resolve-toggle',
    'event-tracker-pc-attitude-edit',
    'event-tracker-journal-links',
    'event-tracker-scene-buttons',
    'item-drop-non-droppable-returns-null',
    'item-drop-no-token-returns-null',
    'item-drop-creates-loot-pile',
    'item-drop-pickup-loot',
    'inventory-generator-collect-candidates',
    'inventory-generator-apply-to-actor',
    'inventory-generator-permission-denied',
];
recordDimension('managers-extra.flow', covered['managers-extra.flow'], MANAGERS_EXTRA_FLOWS);

// tests/e2e/event-tracker.spec.ts — the GM's Event Tracker dashboard and the
// portrait journal link, clicked through with screenshots (#589, #590).
const EVENT_TRACKER_FLOWS = ['timeline-day-resolve', 'pc-attitude-edit', 'journal-links-spawn-scene', 'vehicle-portrait-journal'];
recordDimension('event-tracker.flow', covered['event-tracker.flow'], EVENT_TRACKER_FLOWS);

// tests/e2e/fatigue-structured-time.spec.ts — DH2 fatigue halves only in combat;
// in narrative time the card says the task takes twice as long (#772).
const FATIGUE_FLOWS = ['structured-time-halving'];
recordDimension('fatigue.flow', covered['fatigue.flow'], FATIGUE_FLOWS);

// tests/e2e/inquest-tracker.spec.ts — the DH2 Party Overview Inquest panel and
// the GM tracker's Revelation / Influence cards (#90).
const INQUEST_FLOWS = ['panel-tracker-revelation-resolution', 'absent-on-dh1'];
recordDimension('inquest.flow', covered['inquest.flow'], INQUEST_FLOWS);

// tests/e2e/reinforcement-call.spec.ts — calling a Reinforcement Character from
// its NPC sheet (#77).
const REINFORCEMENT_FLOWS = ['daemonhost-caller-terms', 'enemies-without-peer-contribution'];
recordDimension('reinforcement.flow', covered['reinforcement.flow'], REINFORCEMENT_FLOWS);

// tests/e2e/weapon-modification.spec.ts (+ weapon-modification-clip.spec.ts, #740) — fitting and removing a weapon
// modification personally from the weapon sheet (#136).
const WEAPON_MODIFICATION_FLOWS = ['dh2-fit-and-remove', 'dh2-xenos-lore-then-fit', 'absent-on-dw', 'modification-clip'];
recordDimension('weapon-modification.flow', covered['weapon-modification.flow'], WEAPON_MODIFICATION_FLOWS);

// tests/e2e/handlebars-helpers-extra.spec.ts — src/module/handlebars/* +
// src/module/helpers/* not driven by helpers.spec.ts.
const HANDLEBARS_EXTRA_FLOWS = [
    'handlebars-number-formatters',
    'handlebars-iteration-helpers',
    'handlebars-logic-helpers',
    'handlebars-collection-helpers',
    'handlebars-string-helpers',
    'handlebars-sanity-ladders',
    'handlebars-weapon-display-helpers',
    'handlebars-talent-trait-helpers',
    'handlebars-option-object-helpers',
    'handlebars-specialQualities',
    'handlebars-standalone-exports',
    'helpers-icon-lookups',
    'helpers-skillkey-rt-family',
    'helpers-skillkey-dh2-family',
];
recordDimension('handlebars-extra.flow', covered['handlebars-extra.flow'], HANDLEBARS_EXTRA_FLOWS);

// tests/e2e/data-item-models.spec.ts — src/module/data/item/* derived math
// not asserted by dh-special-items.spec.ts / item-types.spec.ts /
// weapon-attack.spec.ts.
const DATA_ITEM_MODEL_FLOWS = [
    'armour-ap-aggregation',
    'armour-craftsmanship-ap',
    'armour-coverage-derivation',
    'armour-stealth-penalty',
    'gear-weight-math',
    'gear-uses-exhausted',
    'talent-prerequisites',
    'talent-grants-summary',
    'talent-specialization-fullname',
    'ammunition-modifiers',
    'force-field-overload',
    'force-field-craftsmanship',
    'trait-level-variable',
    'skill-derived-labels',
    'condition-duration',
    'weapon-modification-restrictions',
    'psychic-power-pr-cost',
    'ritual-activation-label',
    'special-ability-modifiers',
    'order-test-label',
    'mutation-shape',
];
recordDimension('data-item-model.flow', covered['data-item-model.flow'], DATA_ITEM_MODEL_FLOWS);

// tests/e2e/data-actor-models.spec.ts — src/module/data/actor/templates +
// concrete derived math (creature/character) across all 7 systems.
const DATA_ACTOR_MODEL_FLOWS = [
    'characteristic-total-and-bonus::dh2',
    'characteristic-total-and-bonus::im',
    'characteristic-unnatural-multiplies-bonus::dh2',
    'characteristic-damage-subtracts::dh2',
    'skill-rank-flags::dh2',
    'skill-current-aptitude-untrained::dh2',
    'skill-current-aptitude-untrained::bc',
    'skill-current-aptitude-untrained::ow',
    'skill-current-aptitude-untrained::im',
    'skill-current-career-untrained::rt',
    'skill-current-career-untrained::dh1',
    'skill-current-career-untrained::dw',
    'skill-trained-uses-full-characteristic::dh2',
    'movement-derives-from-ab-and-size::dh2',
    'lifting-and-leap-from-strength-bonus::dh2',
    'fatigue-max-from-toughness-bonus::dh2',
    'psy-current-rating-and-isPsyker::dh2',
    'experience-available-derived::dh2',
    'wounds-fate-resources-roundtrip::dh2',
    'corruption-level-and-insanity-degrees::dh1',
    'subtlety-and-influence-roundtrip::dh2',
    'influence-clamps-to-percentile-ceiling::dh2',
    'roll-data-exposes-characteristic-keys::dh2',
];
recordDimension('data-actor-model.flow', covered['data-actor-model.flow'], DATA_ACTOR_MODEL_FLOWS);

// tests/e2e/applications-tours-extra.spec.ts — src/module/tours/* + uncovered
// src/module/applications/api|components (no overlap with dialogs/sheet-mixins/
// sheet-action-handlers specs).
const APP_TOURS_EXTRA_FLOWS = [
    'tour-wh40k-base-class',
    'tour-main-construct',
    'tour-main-steps-shape',
    'tour-registered-in-game',
    'tooltip-mixin-prepare',
    'whatif-mixin-state',
    'statbreakdown-mixin-action',
    'collapsible-panel-mixin-toggle',
    'enhanced-animations-counter',
    'appv2-mixin-number-autoselect',
    'effect-actions-crud',
    'item-target-resolve',
    'item-preview-card-toggle',
    'talent-editor-dialog-render',
];
recordDimension('app-tours-extra.flow', covered['app-tours-extra.flow'], APP_TOURS_EXTRA_FLOWS);

// tests/e2e/game-system-configs.spec.ts — src/module/config/game-systems/*.
// 10 single-flow registry/base-helper keys + 7 per-system families × the 7
// canonical GameSystemIds (bc,dh1,dh2,dw,ow,rt,im), `<family>::<id>` shape.
const GAME_SYSTEM_CONFIG_SINGLE_FLOWS = [
    'registry-get-all-systems',
    'registry-getOrNull-and-has',
    'aptitude-cost-tables-dh2',
    'aptitude-resolution-fallback',
    'advance-match-info',
    'career-cost-null-contract',
    'bc-alignment-cost-modifier',
    'skill-level-to-rank',
    'starting-xp-divergence',
    'step-short-labels',
];
const GAME_SYSTEM_CONFIG_FAMILIES = [
    'themeClassFor',
    'config-identity',
    'skill-rank-shape',
    'characteristic-tier-shape',
    'origin-step-config',
    'fate-point-uses',
    'visible-skills',
];
const GAME_SYSTEM_CONFIG_IDS = ['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt', 'im'];
const GAME_SYSTEM_CONFIG_FLOWS = [
    ...GAME_SYSTEM_CONFIG_SINGLE_FLOWS,
    ...GAME_SYSTEM_CONFIG_FAMILIES.flatMap((fam) => GAME_SYSTEM_CONFIG_IDS.map((id) => `${fam}::${id}`)),
];
recordDimension('game-system-config.flow', covered['game-system-config.flow'], GAME_SYSTEM_CONFIG_FLOWS);

// ─────────────────────────────────────────────────────────────────────────
// Full-depth + screenshot expansion (round: 12 parallel worktree agents).
// Closes the 7 thin sub-areas (documents-extra, data/{abstract,fields,grant,
// shared}, character-creation wizard, sheet-action handlers for item +
// actor sheets, canvas/token-HUD) plus adds full UI screenshot rendering
// for actor sheets, item sheets, dialogs + chat cards. Storybook all-stories
// screenshots run under playwright.storybook (no Tier B dimension).
// ─────────────────────────────────────────────────────────────────────────

// tests/e2e/documents-extra.spec.ts
const DOCUMENTS_EXTRA_FLOWS = [
    'actor-proxy-dispatches-by-type',
    'actor-proxy-falls-back-on-unknown-type',
    'actor-proxy-registered-on-config',
    'item-container-isNestedItem-false-on-owned',
    'item-container-setNested-roundtrip',
    'item-container-createNestedDocuments-appends',
    'item-container-updateNestedDocuments-merges',
    'item-container-deleteNestedDocuments-removes',
    'item-container-convertNestedToItems-builds-collection',
    'item-container-update-injects-id',
    'chat-message-class-registered',
    'chat-message-getters',
    'chat-message-calculateDegrees-real-roll',
    'chat-message-onChatCardAction-routes',
    'chat-message-enrichActionButtons-stamps-messageId',
    'module-exports-match-config-documentClass',
];
recordDimension('documents-extra.flow', covered['documents-extra.flow'], DOCUMENTS_EXTRA_FLOWS);

// tests/e2e/data-abstract-fields.spec.ts
const DATA_ABSTRACT_FIELDS_FLOWS = [
    'system-data-model-metadata-default',
    'system-data-model-mergeSchema',
    'system-data-model-migrateData-empty',
    'system-data-model-cleanData-empty',
    'system-data-model-mixin-both-branches',
    'system-data-model-initializationOrder-generator',
    'item-data-model-metadata-merged',
    'item-data-model-migrate-description-promotion',
    'item-data-model-migrate-source-promotion',
    'item-data-model-migrate-coverage-array-to-set',
    'actor-data-model-metadata-supportsAdvancement',
    'actor-data-model-migrate-noop',
    'formula-field-defaults-deterministic',
    'formula-field-validateType-branches',
    'identifier-field-defaults-blank',
    'identifier-field-validateType-branches',
    'identifier-field-fromName-kebab',
];
recordDimension('data-abstract-fields.flow', covered['data-abstract-fields.flow'], DATA_ABSTRACT_FIELDS_FLOWS);

// tests/e2e/data-grants-extra.spec.ts
const DATA_GRANTS_EXTRA_FLOWS = [
    'base-grant-null-actor-rejects',
    'item-grant-apply-creates-item',
    'item-grant-reverse-removes-item',
    'item-grant-duplicate-name-skipped',
    'item-grant-validate-and-summary',
    'skill-grant-apply-writes-advance',
    'skill-grant-reverse-restores-previous',
    'skill-grant-schema-key-normalisation',
    'characteristic-grant-apply-advance-delta',
    'characteristic-grant-reverse-restores-advance',
    'characteristic-grant-rejects-invalid-key',
    'resource-grant-apply-flat-wounds-bonus',
    'resource-grant-reverse-rolls-back',
    'resource-grant-auto-value-rejects-dice',
    'choice-grant-apply-non-empty-selection',
    'choice-grant-reverse-round-trip',
    'choice-grant-auto-value-always-false',
];
recordDimension('data-grants-extra.flow', covered['data-grants-extra.flow'], DATA_GRANTS_EXTRA_FLOWS);

// tests/e2e/data-shared-templates.spec.ts
const DATA_SHARED_FLOWS = [
    'module-barrel-exports',
    'activation-schema-roundtrip',
    'activation-derived-labels',
    'activation-uses-helpers',
    'attack-schema-roundtrip',
    'attack-derived-getters',
    'body-locations-helpers',
    'damage-schema-roundtrip',
    'damage-derived-labels',
    'description-schema-roundtrip',
    'description-source-reference',
    'equippable-schema-roundtrip',
    'origin-steps-labels',
    'physical-schema-roundtrip',
    'physical-derived-labels',
    'stat-fields-builders',
];
recordDimension('data-shared.flow', covered['data-shared.flow'], DATA_SHARED_FLOWS);

// tests/e2e/character-creation-wizard.spec.ts
const CHARGEN_WIZARD_FLOWS = [
    'system-builders-actor-type-dispatch',
    'system-builders-dh2-stamps-game-system',
    'system-builders-rt-six-core-steps',
    'system-builders-im-falls-back-to-dh2',
    'normalize-origin-from-raw-compendium-doc',
    'normalize-choice-handles-string-options',
    'builder-randomize-fills-selections',
    'builder-set-mode-toggles-guided',
    'builder-clear-origin-removes-selection',
    'builder-go-to-characteristics-step',
    'builder-roll-characteristics-bank-populates',
    'builder-char-reset-clears-assignments',
    'builder-char-toggle-advanced-flips',
    'builder-set-char-gen-mode-changes-state',
    'builder-go-to-equipment-step',
    'builder-clear-equipment-empties-map',
    'builder-toggle-equipment-by-uuid',
    'builder-export-emits-json-blob',
];
recordDimension('chargen-wizard.flow', covered['chargen-wizard.flow'], CHARGEN_WIZARD_FLOWS);

// tests/e2e/sheet-action-handlers-item.spec.ts
const SHEET_ACTION_ITEM_FLOWS = [
    'weapon-sheet::rollAttack',
    'weapon-sheet::rollDamage',
    'weapon-sheet::expendAmmo',
    'weapon-sheet::loadAmmo',
    'weapon-sheet::toggleFab',
    'weapon-sheet::onAddModification',
    'armour-sheet::toggleCoverage',
    'armour-sheet::addProperty',
    'armour-sheet::removeProperty',
    'armour-sheet::addModification',
    'armour-sheet::removeMod',
    'armour-mod-sheet::toggleArmourType',
    'armour-mod-sheet::adjustModifier',
    'armour-mod-sheet::addProperty',
    'armour-mod-sheet::removeProperty',
    'ammo-sheet::addQuality',
    'ammo-sheet::removeAddedQuality',
    'ammo-sheet::removeRemovedQuality',
    'talent-sheet::rollTalent',
    'talent-sheet::postToChat',
    'talent-sheet::adjustRank',
    'talent-sheet::switchTab',
    'gear-sheet::resetUses',
    'gear-sheet::consumeUse',
    'container-item-sheet::nestedItemCreate',
    'container-item-sheet::nestedItemRoll',
    'endeavour-sheet::addObjective',
    'endeavour-sheet::removeObjective',
    'npc-template-sheet::addSkill',
    'npc-template-sheet::removeSkill',
    'npc-template-sheet::addTrait',
    'npc-template-sheet::updatePreview',
];
recordDimension('sheet-action-item.flow', covered['sheet-action-item.flow'], SHEET_ACTION_ITEM_FLOWS);

// tests/e2e/sheet-action-handlers-actor.spec.ts
const SHEET_ACTION_ACTOR_FLOWS = [
    'character-sheet::toggleEquip',
    'character-sheet::stowItem',
    'character-sheet::unstowItem',
    'character-sheet::filterEquipment',
    'character-sheet::toggleFavoriteSkill',
    'character-sheet::toggleFavoriteTalent',
    'character-sheet::adjustSubtletyManually',
    'npc-sheet::toggleHordeMode',
    'npc-sheet::applyMagnitudeDamage',
    'npc-sheet::setSkillLevel',
    'npc-sheet::addTag',
    'npc-sheet::removeTag',
    'npc-sheet::adjustInteractionCount',
    'npc-sheet::scaleToThreat-im',
    'vehicle-sheet::adjustIntegrity',
    'vehicle-sheet::repairDamage',
    'starship-sheet::raiseVoidShield',
    'starship-sheet::lowerVoidShield',
    'starship-sheet::restoreVoidShields',
    'starship-sheet::validateBuild',
    'loot-sheet::pickupAll',
];
recordDimension('sheet-action-actor.flow', covered['sheet-action-actor.flow'], SHEET_ACTION_ACTOR_FLOWS);

// tests/e2e/canvas-token-hud-extra.spec.ts
const CANVAS_EXTRA_FLOWS = [
    'ruler-instantiates-with-token',
    'ruler-waypoint-style-budget-green',
    'ruler-waypoint-style-double-yellow',
    'ruler-waypoint-style-triple-red',
    'ruler-segment-style-respects-speed',
    'ruler-grid-highlight-style',
    'ruler-teleport-action-skips-color',
    'ruler-no-movement-returns-default',
    'token-hud-active-button-class',
    'token-hud-no-movement-skips-injection',
    'token-hud-button-localizes-label',
    'token-hud-set-movement-action-flag-update',
    'token-hud-button-mouseenter-mouseleave-styles',
    'register-movement-actions-config-population',
];
recordDimension('canvas-extra.flow', covered['canvas-extra.flow'], CANVAS_EXTRA_FLOWS);

// tests/e2e/applications-api-components-depth.spec.ts
const APP_API_DEPTH_FLOWS = [
    'drag-drop-api-allowed-behaviors',
    'drag-drop-api-default-behavior',
    'drag-drop-api-modifier-keys',
    'drag-drop-visual-ghost-and-split',
    'drag-drop-visual-validate-slot',
    'drag-drop-visual-favorites-api',
    'expandable-tooltip-toggle-action',
    'expandable-tooltip-programmatic-api',
    'visual-feedback-find-and-classify',
    'visual-feedback-animate-counter',
    'visual-feedback-visualize-changes',
    'wh40k-tooltip-builders',
    'wh40k-tooltip-static-data-helpers',
    'icons-helper-resolution',
    'icons-handlebars-registration',
    'appv2-mixin-subtitle-and-disable',
    'whatif-mixin-exit-and-direct-apply',
    'statbreakdown-mixin-variant-rows',
    'collapsible-panel-roundtrip',
    'collapsible-panel-apply-preset',
    'enhanced-animations-skip-and-flash',
];
recordDimension('app-api-depth.flow', covered['app-api-depth.flow'], APP_API_DEPTH_FLOWS);

// ── Screenshot dimensions ── outputs go to tests/e2e/screenshots/ (gitignored).

// tests/e2e/screenshots-actor-sheets.spec.ts — every (actorType × systemId × {view,edit}).
const SCREENSHOT_ACTOR_FLOWS = [
    'bc-character::bc::view',
    'bc-character::bc::edit',
    'bc-npc::bc::view',
    'bc-npc::bc::edit',
    'bc-vehicle::bc::view',
    'bc-vehicle::bc::edit',
    'loot::bc::view',
    'loot::bc::edit',
    'dh1-character::dh1::view',
    'dh1-character::dh1::edit',
    'dh1-npc::dh1::view',
    'dh1-npc::dh1::edit',
    'dh1-vehicle::dh1::view',
    'dh1-vehicle::dh1::edit',
    'loot::dh1::view',
    'loot::dh1::edit',
    'dh2-character::dh2::view',
    'dh2-character::dh2::edit',
    'dh2-npc::dh2::view',
    'dh2-npc::dh2::edit',
    'dh2-vehicle::dh2::view',
    'dh2-vehicle::dh2::edit',
    'loot::dh2::view',
    'loot::dh2::edit',
    'dw-character::dw::view',
    'dw-character::dw::edit',
    'dw-npc::dw::view',
    'dw-npc::dw::edit',
    'dw-vehicle::dw::view',
    'dw-vehicle::dw::edit',
    'loot::dw::view',
    'loot::dw::edit',
    'ow-character::ow::view',
    'ow-character::ow::edit',
    'ow-npc::ow::view',
    'ow-npc::ow::edit',
    'ow-vehicle::ow::view',
    'ow-vehicle::ow::edit',
    'loot::ow::view',
    'loot::ow::edit',
    'rt-character::rt::view',
    'rt-character::rt::edit',
    'rt-npc::rt::view',
    'rt-npc::rt::edit',
    'rt-vehicle::rt::view',
    'rt-vehicle::rt::edit',
    'rt-voidcraft::rt::view',
    'rt-voidcraft::rt::edit',
    'loot::rt::view',
    'loot::rt::edit',
    'im-character::im::view',
    'im-character::im::edit',
    'im-npc::im::view',
    'im-npc::im::edit',
    'im-vehicle::im::view',
    'im-vehicle::im::edit',
    'loot::im::view',
    'loot::im::edit',
];
recordDimension('screenshot.actor.flow', covered['screenshot.actor.flow'], SCREENSHOT_ACTOR_FLOWS);

// tests/e2e/screenshots-item-sheets.spec.ts — every itemType × {view,edit}; weapon/armour add ::im::view.
const SCREENSHOT_ITEM_FLOWS = [
    'weapon::view',
    'weapon::edit',
    'weapon::im::view',
    'armour::view',
    'armour::edit',
    'armour::im::view',
    'ammunition::view',
    'ammunition::edit',
    'gear::view',
    'gear::edit',
    'cybernetic::view',
    'cybernetic::edit',
    'forceField::view',
    'forceField::edit',
    'backpack::view',
    'backpack::edit',
    'storageLocation::view',
    'storageLocation::edit',
    'talent::view',
    'talent::edit',
    'trait::view',
    'trait::edit',
    'skill::view',
    'skill::edit',
    'originPath::view',
    'originPath::edit',
    'aptitude::view',
    'aptitude::edit',
    'peer::view',
    'peer::edit',
    'enemy::view',
    'enemy::edit',
    'condition::view',
    'condition::edit',
    'psychicPower::view',
    'psychicPower::edit',
    'navigatorPower::view',
    'navigatorPower::edit',
    'ritual::view',
    'ritual::edit',
    'shipComponent::view',
    'shipComponent::edit',
    'shipWeapon::view',
    'shipWeapon::edit',
    'shipUpgrade::view',
    'shipUpgrade::edit',
    'shipRole::view',
    'shipRole::edit',
    'order::view',
    'order::edit',
    'vehicleTrait::view',
    'vehicleTrait::edit',
    'vehicleUpgrade::view',
    'vehicleUpgrade::edit',
    'weaponModification::view',
    'weaponModification::edit',
    'armourModification::view',
    'armourModification::edit',
    'weaponQuality::view',
    'weaponQuality::edit',
    'attackSpecial::view',
    'attackSpecial::edit',
    'specialAbility::view',
    'specialAbility::edit',
    'criticalInjury::view',
    'criticalInjury::edit',
    'mutation::view',
    'mutation::edit',
    'malignancy::view',
    'malignancy::edit',
    'mentalDisorder::view',
    'mentalDisorder::edit',
    'journalEntry::view',
    'journalEntry::edit',
    'endeavour::view',
    'endeavour::edit',
    'lead::view',
    'lead::edit',
    'npcTemplate::view',
    'npcTemplate::edit',
];
recordDimension('screenshot.item.flow', covered['screenshot.item.flow'], SCREENSHOT_ITEM_FLOWS);

// tests/e2e/screenshots-dialogs-chat.spec.ts — union of dialog classes + chat templates.
const SCREENSHOT_DIALOG_CLASSES = [
    'AcquisitionDialog',
    'AdvancementDialog',
    'AmmoPickerDialog',
    'CharacteristicSetupDialog',
    'ConfirmationDialog',
    'ConvertActorSystemDialog',
    'WH40KCreateActorDialog',
    'FateUsesDialog',
    'RollConfigurationDialog',
    'TransactionRequestDialog',
    'AddXPDialog',
    'AssignDamageDialog',
    'BaseRollDialog',
    'DamageRollDialog',
    'EffectCreationDialog',
    'SpecialistSkillDialog',
    'UnifiedRollDialog',
];
const SCREENSHOT_CHAT_TEMPLATES = [
    'acquisition-test',
    'action-roll-chat',
    'armour-card-chat',
    'assign-damage-chat',
    'combat-action-card',
    'condition-card',
    'condition-tick-chat',
    'critical-injury-card',
    'damage-roll-chat',
    'force-field-roll-chat',
    'item-card-chat',
    'item-vocalize-chat',
    'movement-card',
    'navigator-power-chat',
    'order-roll-chat',
    'origin-roll-card',
    'psychic-action-chat',
    'reload-action-chat',
    'ritual-roll-chat',
    'ship-weapon-chat',
    'simple-roll-chat',
    'skill-card',
    'talent-card',
    'talent-roll-chat',
    'trait-card',
    'weapon-card-chat',
];
const SCREENSHOT_DIALOG_CHAT_FLOWS = [...SCREENSHOT_DIALOG_CLASSES.map((c) => `dialog::${c}`), ...SCREENSHOT_CHAT_TEMPLATES.map((t) => `chat::${t}`)];
recordDimension('screenshot.dialog-chat.flow', covered['screenshot.dialog-chat.flow'], SCREENSHOT_DIALOG_CHAT_FLOWS);

// ─────────────────────────────────────────────────────────────────────────
// Gap-closure wave (round: 5 parallel worktree agents). Targets the
// remaining structural gaps: compendium pack content validation, Foundry
// CONFIG registration audit, form-submit round-trip across many sheets,
// hook-handler observable side-effects. (The Storybook visual-regression
// spec uses Playwright's toHaveScreenshot baselines — no Tier B dim.)
// ─────────────────────────────────────────────────────────────────────────

// tests/e2e/foundry-config-audit.spec.ts
const FOUNDRY_CONFIG_FLOWS = [
    'config::Actor.documentClass',
    'config::Actor.documentClasses-map',
    'config::Item.documentClass',
    'config::ActiveEffect.documentClass',
    'config::ChatMessage.documentClass',
    'config::Token.documentClass',
    'config::Token.rulerClass',
    'config::Token.movement.costAggregator',
    'config::Combat.initiative.formula',
    'config::RegionBehavior.applyCondition',
    'config::Dice.rolls.BasicRollWH40K',
    'config::Dice.rolls.D100Roll',
    'config::wh40k.config-installed',
    'config::Actor.dataModels.bc-all',
    'config::Actor.dataModels.dh1-all',
    'config::Actor.dataModels.dh2-all',
    'config::Actor.dataModels.rt-all',
    'config::Actor.dataModels.ow-all',
    'config::Actor.dataModels.dw-all',
    'config::Actor.dataModels.im-all',
    'config::Actor.dataModels.loot',
    'config::Item.dataModels.equipment',
    'config::Item.dataModels.features',
    'config::Item.dataModels.powers',
    'config::Item.dataModels.ship-vehicle',
    'config::Item.dataModels.modifications',
    'config::Item.dataModels.misc',
    'config::Actor.sheetClasses.bc-all',
    'config::Actor.sheetClasses.dh1-all',
    'config::Actor.sheetClasses.dh2-all',
    'config::Actor.sheetClasses.rt-all',
    'config::Actor.sheetClasses.ow-all',
    'config::Actor.sheetClasses.dw-all',
    'config::Actor.sheetClasses.im-all',
    'config::Actor.sheetClasses.loot',
    'config::Actor.sheetClasses.no-anonymous-collisions',
    'config::Item.sheetClasses.populated',
    'config::Item.sheetClasses.no-anonymous-collisions',
    'config::TextEditor.enrichers.populated',
    'config::statusEffects.populated',
    'config::game.wh40k.namespace',
    'config::game.wh40k.log',
    'config::game.wh40k.warn',
    'config::game.wh40k.error',
    'config::game.wh40k.rollItemMacro',
    'config::game.wh40k.rollSkillMacro',
    'config::game.wh40k.rollCharacteristicMacro',
    'config::game.wh40k.rollTable',
    'config::game.wh40k.openCompendiumBrowser',
    'config::game.wh40k.OriginPathBuilder',
    'config::game.wh40k.openOriginPathBuilder',
    'config::game.wh40k.npc',
    'config::game.wh40k.dice',
    'config::game.wh40k.BasicRollWH40K',
    'config::game.wh40k.D100Roll',
];
recordDimension('foundry-config.flow', covered['foundry-config.flow'], FOUNDRY_CONFIG_FLOWS);

// tests/e2e/compendium-content-validation.spec.ts
const COMPENDIUM_CONTENT_FLOWS = [
    'bc-talents::validated',
    'bc-weapons::validated',
    'bc-origins-archetypes::validated',
    'dh1-talents::validated',
    'dh1-weapons::validated',
    'dh2-talents::validated',
    'dh2-weapons::validated',
    'dh2-skills::validated',
    'dh2-conditions::validated',
    'dh2-traits::validated',
    'dh2-origins-homeworlds::validated',
    'dh2-actors-bestiary::validated',
    'dh2-rolltables::validated',
    'dh2-journals::validated',
    'dw-talents::validated',
    'dw-weapons::validated',
    'dw-origins-chapters::validated',
    'hb-dh2-items-weapons::validated',
    'hb-dh2-items-actors::validated',
    'ow-talents::validated',
    'ow-weapons::validated',
    'ow-origins-homeworlds::validated',
    'rt-talents::validated',
    'rt-weapons::validated',
    'rt-vehicles-voidcraft::validated',
    'rt-traits::validated',
];
recordDimension('compendium-content.flow', covered['compendium-content.flow'], COMPENDIUM_CONTENT_FLOWS);

// tests/e2e/sheet-form-submit-extra.spec.ts
const SHEET_FORM_SUBMIT_EXTRA_FLOWS = [
    'character-dh2-sheet::system.wounds.max',
    'character-dh2-sheet::system.insanity',
    'character-dh2-sheet::system.corruption',
    'character-dh2-sheet::system.requisition',
    'character-dh2-sheet::system.throneGelt',
    'character-dh2-sheet::system.experience.total',
    'character-dh2-sheet::system.bio.age',
    'character-dh2-sheet::system.bio.eyes',
    'character-rt-sheet::system.wounds.value',
    'character-rt-sheet::system.bio.age',
    'character-rt-sheet::system.rogueTrader.profitFactor.current',
    'character-rt-sheet::system.throneGelt',
    'character-bc-sheet::system.wounds.value',
    'character-bc-sheet::system.insanity',
    'character-bc-sheet::system.corruption',
    'character-bc-sheet::system.bio.gender',
    'npc-dh2-sheet::system.wounds.value',
    'npc-dh2-sheet::system.wounds.max',
    'npc-dh2-sheet::system.armour.total',
    'npc-dh2-sheet::system.armour.locations.body',
    'npc-dh2-sheet::system.faction',
    'npc-dh2-sheet::system.threatLevel',
    'vehicle-dh2-sheet::system.integrity.value',
    'vehicle-dh2-sheet::system.integrity.max',
    'vehicle-dh2-sheet::system.armour.front.value',
    'vehicle-dh2-sheet::system.speed.cruising',
    'vehicle-dh2-sheet::system.crew.required',
    'starship-rt-sheet::system.hullIntegrity.value',
    'starship-rt-sheet::system.hullIntegrity.max',
    'starship-rt-sheet::system.speed',
    'starship-rt-sheet::system.armour',
    'starship-rt-sheet::system.voidShields',
    'starship-rt-sheet::system.crew.population',
    'weapon-sheet::system.damage.bonus',
    'weapon-sheet::system.damage.penetration',
    'weapon-sheet::system.clip.value',
    'weapon-sheet::system.clip.max',
    'weapon-sheet::system.attack.modifier',
    'weapon-sheet::system.attack.range.value',
    'weapon-sheet::system.attack.rateOfFire.semi',
    'armour-sheet::system.armourPoints.head',
    'armour-sheet::system.armourPoints.body',
    'armour-sheet::system.armourPoints.leftArm',
    'armour-sheet::system.armourPoints.leftLeg',
    'armour-sheet::system.primitive',
    'talent-sheet::system.tier',
    'talent-sheet::system.cost',
    'talent-sheet::system.rank',
    'talent-sheet::system.isPassive',
    'gear-sheet::system.quantity',
    'gear-sheet::system.uses.value',
    'gear-sheet::system.uses.max',
    'gear-sheet::system.consumable',
];
recordDimension('sheet-form-submit-extra.flow', covered['sheet-form-submit-extra.flow'], SHEET_FORM_SUBMIT_EXTRA_FLOWS);

// tests/e2e/hook-handler-effects.spec.ts
const HOOK_HANDLER_EFFECT_FLOWS = [
    'hook-effect::init::config-actor-document',
    'hook-effect::ready::game-wh40k-namespace',
    'hook-effect::renderChatMessageHTML::wh40k-ancestor',
    'hook-effect::updateActor::derived-data-recomputed',
    'hook-effect::updateItem::derived-modifiers-applied',
    'hook-effect::combatStart::condition-applied',
    'hook-effect::combatTurn::on-turn-effects-resolved',
    'hook-effect::combatRound::bleed-tick',
    'hook-effect::deleteCombat::cleanup-flag-cleared',
    'hook-effect::getSceneControlButtons::assignDamage-tool',
    'hook-effect::getActorSheetClass::default-fallthrough',
    'hook-effect::hotbarDrop::item-shortcircuit',
    'hook-effect::getActorDirectoryEntryContext::convert-system-entry',
    'hook-effect::createItem::uuid-cache-warm',
    'hook-effect::deleteItem::uuid-cache-evicts',
    'hook-effect::registration::all-hooks-installed',
];
recordDimension('hook-handler-effect.flow', covered['hook-handler-effect.flow'], HOOK_HANDLER_EFFECT_FLOWS);

// Roll-data plumbing flows exercised by tests/e2e/rolls-data.spec.ts. Drives
// source-code coverage on `src/module/rolls/assign-damage-data.ts` (the
// damage allocator's reduce-then-distribute branch matrix between wounds,
// criticals, and fatigue), `src/module/rolls/force-field-data.ts` (every
// `craftsmanshipToOverload` case + `finalize` roll+threshold path), and
// the canonical `src/module/dice/d100-roll.ts` entry point. Keys MUST
// match the recordCoverage('roll-data.flow', ...) calls in the spec.
const ROLL_DATA_FLOWS = [
    'assign-damage-constructor',
    'assign-damage-update-armour-resolved',
    'assign-damage-finalize-reduces-wounds',
    'assign-damage-finalize-empty-wounds-criticals',
    'assign-damage-finalize-fatigue',
    'force-field-constructor',
    'force-field-craftsmanship-overload',
    'force-field-finalize',
    'd100-roll-test',
];
recordDimension('roll-data.flow', covered['roll-data.flow'], ROLL_DATA_FLOWS);

// Character-creation dialog render flows exercised by
// tests/e2e/character-creation-dialogs.spec.ts. Drives source-code
// coverage on the three per-step dialogs that origin-path-builder.spec.ts
// never opens (it drives only the outer builder shell):
// `src/module/applications/character-creation/origin-roll-dialog.ts`,
// `origin-path-choice-dialog.ts`, `origin-detail-dialog.ts`. Each was
// below 10% function coverage before this spec landed.
const CHARGEN_FLOWS = ['origin-roll-dialog-renders', 'origin-path-choice-dialog-renders', 'origin-detail-dialog-renders'];
recordDimension('chargen.flow', covered['chargen.flow'], CHARGEN_FLOWS);

// NPC-creation dialog render flows exercised by tests/e2e/npc-creation.spec.ts.
// Drives source-code coverage on the three creation dialogs that
// npc-tools.spec.ts never opens (it targets the parser / exporter /
// scaler / encounter-builder):
// `src/module/applications/npc/quick-create-dialog.ts`,
// `batch-create-dialog.ts`, `template-selector.ts`. Each was below
// 10% function coverage before this spec landed.
const NPC_CREATE_FLOWS = ['quick-create-dialog-renders', 'batch-create-dialog-renders', 'template-selector-renders'];
recordDimension('npc-create.flow', covered['npc-create.flow'], NPC_CREATE_FLOWS);

// Canvas/ruler module-shape flows exercised by tests/e2e/canvas-ruler.spec.ts.
// Drives source-code coverage on `src/module/canvas/ruler.ts` (0% / 50.7%).
// The TokenRulerWH40K override is a canvas-bound class — its method
// overrides require a real PIXI WebGL context. The spec confirms the
// module imports cleanly under a PIXI stub and the class extends
// `foundry.canvas.placeables.tokens.TokenRuler`. Full method-level
// coverage of `_getWaypointStyle` / `_getSegmentStyle` /
// `_getGridHighlightStyle` requires either a placed-token canvas
// scenario (out of scope here) or a future GL-mock layer.
const CANVAS_FLOWS = ['ruler-module-imports', 'ruler-class-extends-token-ruler'];
recordDimension('canvas.flow', covered['canvas.flow'], CANVAS_FLOWS);

// Active-effects rule helpers exercised by tests/e2e/active-effects-rules.spec.ts.
// Drives source-code coverage on `src/module/rules/active-effects.ts` (was
// 0% fn / 34.7% line). active-effects.spec.ts covers Foundry's native
// ActiveEffect application modes (add/multiply/override/etc.); this
// dimension covers the WH40K-side factory + lifecycle helpers that
// author effects from a higher-level intent (e.g. "characteristic +10
// for 3 rounds", "create stunned condition"). Keys MUST match the
// recordCoverage('active-effects-rule.flow', ...) calls in the spec.
const ACTIVE_EFFECTS_RULES_FLOWS = [
    'createEffect',
    'createCharacteristicEffect',
    'createSkillEffect',
    'createCombatEffect',
    'createConditionEffect',
    'createTemporaryEffect',
    'removeEffectByName',
    'removeEffects',
    'toggleEffect',
    'processConditionTicks',
];
recordDimension('active-effects-rule.flow', covered['active-effects-rule.flow'], ACTIVE_EFFECTS_RULES_FLOWS);

// Sheet action-handler flows exercised by tests/e2e/sheet-action-handlers.spec.ts.
// Drives source-code coverage on two UI-adjacent modules that no other
// spec exercises directly:
//   - applications/components/quick-actions-bar.ts (was 0% / 21.7%) —
//     `QuickActionsBar.getActionsForItem` per-item-type factory.
//   - applications/api/stat-adjustment-actions.ts (was 0% / 32.4%) —
//     the (this: Host, event, target) sheet-action handlers wired into
//     character/NPC sheets for incrementing/decrementing characteristics,
//     setting critical pips / fate stars / fatigue bolts / corruption /
//     insanity, restoring + spending fate.
// Keys MUST match the recordCoverage('sheet-action.flow', ...) calls
// in the spec.
const SHEET_ACTION_FLOWS = [
    'quick-actions-weapon',
    'quick-actions-armour',
    'quick-actions-talent',
    'quick-actions-gear',
    'stat-adjustStat',
    'stat-increment',
    'stat-decrement',
    'stat-setCriticalPip',
    'stat-setFateStar',
    'stat-setFatigueBolt',
    'stat-setCorruption',
    'stat-setInsanity',
    'stat-restoreFate',
    'stat-spendFate',
];
recordDimension('sheet-action.flow', covered['sheet-action.flow'], SHEET_ACTION_FLOWS);

// utils/prerequisite-validator + utils/roll-table-utils flows exercised
// by tests/e2e/utils-validators.spec.ts. Drives source-code coverage on
// `src/module/utils/prerequisite-validator.ts` (0% / 39.2% pre-spec) and
// `src/module/utils/roll-table-utils.ts` (0% / 45.2% pre-spec). The
// roll-table-* domain wrappers tolerate a null return when the named
// roll table isn't packed in the test world — coverage attribution
// happens via the call, not the outcome. Keys MUST match the
// recordCoverage('utils-validators.flow', ...) calls in the spec.
const UTILS_VALIDATORS_FLOWS = [
    'prereq-parse-characteristic',
    'prereq-parse-skill',
    'prereq-parse-empty',
    'prereq-check-empty',
    'prereq-check-unmet-characteristic',
    'prereq-check-unmet-skill',
    'roll-table-findInCompendiums',
    'roll-table-rollPsychicPhenomena',
    'roll-table-rollPerilsOfTheWarp',
    'roll-table-rollMutation',
    'roll-table-rollMalignancy',
    'roll-table-rollNavigatorMutation',
    'roll-table-rollGiftOfTheGods',
    'roll-table-rollFearEffects',
    'roll-table-rollCriticalInjury',
];
recordDimension('utils-validators.flow', covered['utils-validators.flow'], UTILS_VALIDATORS_FLOWS);

// Data-layer flows exercised by tests/e2e/data-layer.spec.ts. Drives
// source-code coverage on uncovered data modules:
//   - config/advancements/index.ts (was 0% / 60.8%) — all 7 pure
//     career-registry getters.
//   - data/grant/choice-grant.ts (was 11.1% / 32.6%) and
//     data/grant/resource-grant.ts (was 11.1% / 35.2%) — the
//     `_applyGrant` paths driven synthetically against a seeded actor.
// Keys MUST match the recordCoverage('data-layer.flow', ...) calls
// in the spec.
const DATA_LAYER_FLOWS = [
    'advancements-getAvailableCareers',
    'advancements-getCareerKeyFromName',
    'advancements-hasCareer',
    'advancements-getCareerAdvancements',
    'advancements-getCharacteristicCosts',
    'advancements-getRankAdvancements',
    'advancements-getNextCharacteristicCost',
    'choice-grant-applyEmpty',
    'choice-grant-applyDuplicateRejected',
    'resource-grant-applyEmpty',
];
recordDimension('data-layer.flow', covered['data-layer.flow'], DATA_LAYER_FLOWS);

// Loot drop/pickup feature dimension exercised by tests/e2e/loot.spec.ts.
// Keys MUST match the recordCoverage('loot.flow', ...) calls in that spec.
// Canvas/HUD placement is a runtime-render concern; the document-layer
// transfer + DataModel + sheet render are fully driveable headlessly.
const LOOT_FLOWS = [
    'loot-actor-type-registered',
    'loot-datamodel-prepares',
    'loot-pile-reports-contents',
    'manager-pure-helpers',
    'loot-sheet-renders',
    'pickup-transfers-items',
    'drop-non-droppable-rejected',
];
recordDimension('loot.flow', covered['loot.flow'], LOOT_FLOWS);

// Item Piles integration dimension exercised by
// tests/e2e/item-piles-integration.spec.ts. Real-runtime coverage of the
// wh40k-rpg ↔ Item Piles surface (currency registry + per-line wallet-path
// resolution + pickupLoot ammo/condition/stack preservation) that the unit
// tests (item-piles.test.ts, item-drop-manager.test.ts) cannot reach. Keys MUST
// match the recordCoverage('itempiles.flow', ...) calls in that spec. The real
// Item Piles MODULE flows live in item-piles-module.spec.ts (skip-gated).
const ITEM_PILES_FLOWS = [
    'currency-registry-complete',
    'currency-wallet-throne',
    'currency-wallet-influence',
    'currency-wallet-profitFactor',
    'currency-wallet-requisition',
    'currency-wallet-infamy',
    'currency-wallet-logistics',
    'pickup-preserves-ammo-quantity',
    'pickup-preserves-weapon-condition',
    'pickup-merges-into-existing-stack',
    'pickup-empty-pile-rejected',
];
recordDimension('itempiles.flow', covered['itempiles.flow'], ITEM_PILES_FLOWS);

// Real Item Piles MODULE dimension exercised by
// tests/e2e/item-piles-module.spec.ts (skip-gated on the module being installed
// + active). 0% when the module cache is absent, 100% when the real
// game.itempiles.API drives currency/item transfer + pile detection. Keys MUST
// match the recordCoverage('itempiles-module.flow', ...) calls in that spec.
const ITEM_PILES_MODULE_FLOWS = [
    'module-active-and-integrated',
    'currency-add-and-read',
    'currency-remove',
    'currency-transfer-between-actors',
    'item-add-and-read',
    'item-transfer-between-actors',
    'pile-flag-detected',
];
recordDimension('itempiles-module.flow', covered['itempiles-module.flow'], ITEM_PILES_MODULE_FLOWS);

// WH40KStarship document-layer methods exercised by
// tests/e2e/starship-methods.spec.ts. vehicle-starship.spec.ts drives the
// underlying DataModel (component embedding, morale, hull-and-shields);
// this dimension covers the Document class itself — every getter on
// `src/module/documents/starship.ts` plus `prepareData`, `fireWeapon`
// (valid + invalid weapon-id branches), and the `rollInitiative`
// override. Was 8.3% fn / 55.8% line pre-spec. Keys MUST match the
// recordCoverage('starship-methods.flow', ...) calls in the spec.
const STARSHIP_METHODS_FLOWS = [
    'get-hullType',
    'get-hullClass',
    'get-hullIntegrity',
    'get-speed',
    'get-manoeuvrability',
    'get-detection',
    'get-detectionBonus',
    'get-armour',
    'get-voidShields',
    'get-turretRating',
    'get-crew',
    'get-power',
    'get-space',
    'get-weaponCapacity',
    'get-isCrippled-false',
    'get-isCrippled-true',
    'get-isDestroyed-false',
    'get-isDestroyed-true',
    'get-shipComponents',
    'get-shipWeapons',
    'get-shipUpgrades',
    'get-weaponsByLocation',
    'method-prepareData',
    'method-fireWeapon-valid',
    'method-fireWeapon-invalid',
    'method-rollInitiative',
];
recordDimension('starship-methods.flow', covered['starship-methods.flow'], STARSHIP_METHODS_FLOWS);

const total = passed + failed + skipped + timedOut;
const dimensionWeights = Object.values(dimensions);
const aggregatePercent = dimensionWeights.length ? Math.round((dimensionWeights.reduce((a, d) => a + d.percent, 0) / dimensionWeights.length) * 100) / 100 : 0;

// --- source-code coverage on src/module/**/*.ts (lines/statements/functions/branches) ---
let source = null;
const srcRun = spawnSync(process.execPath, ['scripts/e2e-source-coverage.mjs'], {
    stdio: 'inherit',
});
if (srcRun.status === 0) {
    const summaryPath = '.e2e-source-coverage/coverage-summary.json';
    if (existsSync(summaryPath)) {
        const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
        const t = summary.total ?? {};
        source = {
            lines: t.lines ?? null,
            statements: t.statements ?? null,
            functions: t.functions ?? null,
            branches: t.branches ?? null,
            fileCount: Object.keys(summary).filter((k) => k !== 'total').length,
        };
    }
} else {
    console.warn('e2e-source-coverage produced no report (skipped or errored)');
}

const coverage = {
    generatedAt: new Date().toISOString(),
    passed,
    failed,
    skipped,
    timedOut,
    total,
    perSpec,
    dimensions,
    aggregatePercent,
    source,
};

writeFileSync(OUTPUT, `${JSON.stringify(coverage, null, 2)}\n`);

console.log(`e2e:coverage — ${passed} passed / ${failed} failed / ${skipped} skipped / ${timedOut} timed out — aggregate ${aggregatePercent}%`);
for (const [name, d] of Object.entries(dimensions)) {
    console.log(
        `  ${name}: ${d.covered}/${d.total} (${d.percent}%)${
            d.missing.length ? ` — missing: ${d.missing.slice(0, 5).join(', ')}${d.missing.length > 5 ? `, +${d.missing.length - 5} more` : ''}` : ''
        }`,
    );
}
console.log(`  → ${OUTPUT}`);
