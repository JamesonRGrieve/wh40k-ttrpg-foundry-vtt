// Import data models

// Import dice/roll classes

// Import V2 Actor Sheets (ApplicationV2-based)

// Import V2 Item Sheets (ApplicationV2-based)

import { performAuspexScan } from './actions/auspex-scan.ts';
import { DHBasicActionManager } from './actions/basic-action-manager.ts';
import { DHCombatActionManager } from './actions/combat-action-manager.ts';
import { endEffectsOnDeathFromHook, registerDeathRevive } from './actions/death-sweep-actions.ts';
import { registerFatigueIconSync } from './actions/fatigue-icon-actions.ts';
import { type HitTestActor, resolvePendingHitTests, wireHitTestCard } from './actions/hit-test-actions.ts';
import { registerItemLightSync } from './actions/item-light-actions.ts';
import { clearComradeFearAtCombatEnd } from './actions/ow-comrade-actions.ts';
import { awaitsReanimation, type RecoveringActor, registerRecovery, wireRecoveryCard } from './actions/recovery-actions.ts';
import { registerStructuredTimeRefresh } from './actions/structured-time-refresh.ts';
import { DHTargetedActionManager } from './actions/targeted-action-manager.ts';
import { wireHeldDropCard } from './actions/weapon-readiness-actions.ts';
import { ACTOR_SHEETS } from './applications/actor/actor-sheet-registry.ts';
import * as characterCreation from './applications/character-creation/_module.ts';
import { CogitatorConsole } from './applications/cogitator/cogitator-console.ts';
import { CogitatorTerminal, type CogitatorTerminalOptions } from './applications/cogitator/cogitator-terminal.ts';
import { registerCombatTrackerEconomy } from './applications/combat/combat-tracker-economy.ts';
import { registerCombatantTurnControls } from './applications/combat/combatant-turn-controls.ts';
import { RTCompendiumBrowser } from './applications/compendium-browser.ts';
import { TooltipsWH40K } from './applications/components/_module.ts';
import { ConvertActorSystemDialog } from './applications/dialogs/convert-actor-system-dialog.ts';
import { registerExplorationWindow } from './applications/hud/exploration-window-hooks.ts';
import { registerPullToLevel } from './applications/hud/pull-to-level.ts';
import { registerSceneEnvironment } from './applications/hud/scene-environment-hooks.ts';
import WorldTimeWidget from './applications/hud/world-time-widget.ts';
import { ITEM_SHEETS } from './applications/item/item-sheet-registry.ts';
import * as npcApplications from './applications/npc/_module.ts';
import { openCyberneticsInstallDialog } from './applications/prompts/cybernetics-install-dialog.ts';
import { promptDaemonWeaponAttributes } from './applications/prompts/daemon-weapon-attribute-dialog.ts';
import { openDaemonhostBindingDialog } from './applications/prompts/daemonhost-binding-dialog.ts';
import { prepareDamageRoll } from './applications/prompts/damage-roll-dialog.ts';
import { openDisorderRollDialog } from './applications/prompts/disorder-roll-dialog.ts';
import { openFearTestDialog } from './applications/prompts/fear-test-dialog.ts';
import { openHomeworldInfoDialog } from './applications/prompts/homeworld-info-dialog.ts';
import { openMedicaeMechadendriteDialog } from './applications/prompts/medicae-mechadendrite-dialog.ts';
import { openMutantBackgroundDialog } from './applications/prompts/mutant-background-dialog.ts';
import { openMutationRollDialog } from './applications/prompts/mutation-roll-dialog.ts';
import { addPartyRollTrackerButton } from './applications/prompts/party-roll-dialog.ts';
import { openQuickTemplateDialog } from './applications/prompts/quick-template-dialog.ts';
import { openServicesDialog } from './applications/prompts/services-dialog.ts';
import { openSisterOfBattleDialog } from './applications/prompts/sister-of-battle-dialog.ts';
import { prepareUnifiedRoll } from './applications/prompts/unified-roll-dialog.ts';
import { openWarpTravelDialog } from './applications/prompts/warp-travel-dialog.ts';
import { registerAreaRegionBehavior } from './canvas/apply-condition-behavior.ts';
import { registerAreaRegions, registerAreaRegionSocket } from './canvas/area-regions.ts';
import { registerAuspexScanSocket } from './canvas/auspex-scan-canvas.ts';
import { onRenderWallConfig } from './canvas/auspex-wall-config.ts';
import { registerBloodDecals } from './canvas/blood-decals.ts';
import { registerBracing } from './canvas/brace.ts';
import { onCogitatorTokenHUD } from './canvas/cogitator-hud.ts';
import { registerExplorationMovement } from './canvas/exploration-movement-canvas.ts';
import { registerGmNotesMode } from './canvas/gm-notes-mode.ts';
import { onHeldWeaponTokenHUD } from './canvas/held-weapon-hud.ts';
import { registerLeaveMelee } from './canvas/leave-melee-canvas.ts';
import TokenRulerWH40K from './canvas/ruler.ts';
import { registerMechanismDoorControl, registerMechanismSocket } from './canvas/scene-mechanisms-canvas.ts';
import { registerStackedTokenPicker } from './canvas/stacked-token-picker-hook.ts';
import { refreshAllStatusVisuals, registerStatusVisuals } from './canvas/status-visual-layer.ts';
import { onRefreshToken, onTokenArtActorUpdate, onTokenArtTokenUpdate } from './canvas/token-mask.ts';
import { onRefreshRoundedToken } from './canvas/token-rounded-ring.ts';
import { forgetJoined, hydrateActorInMemory, hydrateCreatedItemInMemory, prefetchActorJoins } from './compendium-hydrate.ts';
import { buildCareerAdvancementIndex, isWorldCareerItem, type WorldCareerItemLike } from './config/advancements/career-advancement-cache.ts';
import type { WH40KSystemConfig } from './config.ts';
import { DEAD_STATUS_ID, SYSTEM_ID } from './constants.ts';
import * as dataModels from './data/_module.ts';
import { grantDefaultItemsToActor, repairDuplicateGrants } from './default-grants.ts';
import * as dice from './dice/_module.ts';
import * as documents from './documents/_module.ts';
import { noteActorDeleting } from './documents/actor-liveness.ts';
import { WH40KActorProxy } from './documents/actor-proxy.ts';
import { isCharacterActorType, WH40KBaseActor } from './documents/base-actor.ts';
import { registerDocumentActionHandlers } from './documents/document-actions.ts';
import { WH40KItem } from './documents/item.ts';
import { registerArmouryRequisitionGate } from './integrations/armoury-requisition.ts';
import { type FlaggableActor, isItemPilesPile, registerItemPilesValuation } from './integrations/item-piles.ts';
import { registerMonksModules } from './integrations/monks-modules.ts';
import { syncSceneSuns } from './integrations/zephyr-cartography.ts';
import {
    createCharacteristicMacro,
    createItemMacro,
    createSkillMacro,
    rollCharacteristicMacro,
    rollItemMacro,
    rollSkillMacro,
} from './macros/macro-manager.ts';
import { registerEventCompletionHooks } from './managers/event-completion.ts';
import { EventTracker } from './managers/event-tracker.ts';
import { ItemDropManager } from './managers/item-drop-manager.ts';
import { ORIGINS_RECONCILED_HOOK, reconcileWorldOriginGrants } from './origin-grant-reconcile.ts';
import type { ActionData } from './rolls/action-data.ts';
import { HIT_TEST_RESULTS_TEMPLATE, hitTestIo } from './rolls/assign-damage-data.ts';
import { registerAttackCueSocket } from './rolls/attack-cue-trigger.ts';
import { registerPartyRollSocket } from './rolls/party-roll-flow.ts';
import { registerKeepExtremeModifier } from './rolls/roll-keep.ts';
import { registerRollPrompts } from './rolls/roll-prompt.ts';
import { registerActionEconomy } from './rules/action-economy.ts';
import { ensureInquisitionArmoury } from './rules/armoury.ts';
import { registerCombatTurnHooks } from './rules/combat-turn-hooks.ts';
import {
    type ActorCanvasDrop,
    adoptCompendiumTokenDocuments,
    ensureCompendiumTokenActor,
    placeCompendiumToken,
    preloadCompendiumTokenActors,
    shouldPlaceTokenOnly,
} from './rules/compendium-token-actors.ts';
import { captureCoreDeadStatus, loadConditionCatalog, registerConditionStatusEffects } from './rules/condition-registry.ts';
import { WH40K } from './rules/config.ts';
import { convertDeadActorToPile, lootPileToken } from './rules/death-loot.ts';
import { registerGMProxy } from './rules/gm-proxy.ts';
import { clearTurnMoveMode, type MoveModeToken } from './rules/movement-budget.ts';
import { registerMovementEnforcement } from './rules/movement-enforcement.ts';
import { localHourOfDay } from './rules/planetary-calendar.ts';
import {
    applyPortraitOnPreCreate,
    applyPortraitOnPreCreateToken,
    collectUsedPortraitImgs,
    PendingPortraitPicks,
    type PortraitActorLike,
    type PortraitTokenLike,
} from './rules/portrait-spawn.ts';
import {
    applyRingScaleOnPreCreateActor,
    applyRingScaleOnPreCreateToken,
    applyRingScaleOnPreUpdateActor,
    applyRingScaleOnPreUpdateToken,
    normalizeRingSubjectScales,
    type RingScaleActor,
    type RingScaleScene,
} from './rules/ring-subject-scale.ts';
import { buildCelestialBodyField, buildLatitudeField, sceneBodyKey, sceneLatitude, syncSceneLighting } from './rules/scene-lighting.ts';
import { buildSkillPackIndex } from './rules/skill-pack-index.ts';
import { SURPRISED_STATUS_ID, surpriseHasExpired } from './rules/surprise.ts';
import { runTokenImageGeneration, type TokenImageActor } from './rules/token-image-gen-runtime.ts';
import { buildWarpWeaknessField, isWarpWeak, WARP_WEAKNESS_INPUT_NAME, type WarpWeaknessScene } from './rules/warp-weakness.ts';
import { buildWeaponQualityPayloadIndex } from './rules/weapon-quality-payloads.ts';
import type { FatigueChange } from './rules/world-time-undo.ts';
import { DHTourMain } from './tours/main-tour.ts';
import { isConvertibleCharacterActorType } from './utils/actor-system-converter.ts';
import { isFlaggedMessage } from './utils/chat-message-guard.ts';
import { hooksOn, onWorldSettingChange } from './utils/hooks-on.ts';
import { inferActiveGameLine } from './utils/item-variant-utils.ts';
import { backfillOriginPathUuids } from './utils/origin-path-uuid-backfill.ts';
import { RollTableUtils } from './utils/roll-table-utils.ts';
import { reloadOnReconnectDuring } from './utils/startup-connection.ts';
import { uuidNameCache } from './utils/uuid-name-cache.ts';
import { isWorldWriter } from './utils/world-writer.ts';
import { checkAndMigrateWorld } from './wh40k-rpg-migrations.ts';
import { WH40KSettings } from './wh40k-rpg-settings.ts';

interface DirectoryContextOption {
    name: string;
    icon: string;
    condition: (element: HTMLElement) => boolean;
    callback: (element: HTMLElement) => void | Promise<void>;
}

/**
 * Minimal SceneConfig shape needed by the Warp-weakness toggle injection.
 * Both `document` (ApplicationV2) and `object` (V1 sheets) are read so the hook
 * works across Foundry's sheet generations.
 */
interface WarpWeaknessSceneConfig {
    document?: WarpWeaknessScene | null;
    object?: WarpWeaknessScene | null;
}

/** Minimal Token HUD shape needed by the loot pickup-button injection. */
interface LootTokenHUDLike {
    object?: {
        document?: { actor?: WH40KBaseActor | null };
    };
}

/** Minimal TokenDocument shape needed by the loot-move veto (preUpdateToken). */
interface LootMoveTokenLike {
    actor?: (FlaggableActor & { type?: string }) | null;
}

/** The narrow slice of a freshly-created Actor the token-image generator (#576) reads/writes. */
// biome-ignore lint/complexity/noStaticOnlyClass: stable system-bootstrap API surface with many callers
export class HooksManager {
    static registerHooks(): void {
        Hooks.once('init', () => {
            HooksManager.init();
            registerItemPilesValuation();
            // #496: requisition gates every draw from the Inquisition Armoury merchant.
            registerArmouryRequisitionGate();
        });
        hooksOn('ready', () => {
            void reloadOnReconnectDuring(HooksManager.ready(), game.socket.io, () => {
                foundry.utils.debouncedReload();
            });
        });
        // #456: the GM advancing the in-universe clock changes every world-time
        // effect's remaining duration — re-render open actor sheets so the effects
        // panel counts down live instead of going stale until the next open.
        // #431: the elapsed time also recovers fatigue (rest), so pass the delta.
        hooksOn('updateWorldTime', (worldTime: number, dt: number) => {
            void HooksManager.onUpdateWorldTime(dt, worldTime);
        });
        // eslint-disable-next-line no-restricted-syntax -- boundary: hotbarDrop hook payload is an untyped Record from Foundry
        hooksOn('hotbarDrop', (bar: unknown, data: Record<string, unknown>, slot: number) => HooksManager.hotbarDrop(bar, data, slot));
        /* eslint-disable no-restricted-syntax, @typescript-eslint/no-deprecated -- boundary: Foundry hook payloads use deprecated globals (CompendiumDirectory, ActorDirectory, Application); migration tracked separately */
        hooksOn('renderCompendiumDirectory', (app: CompendiumDirectory, html: JQuery, data: Record<string, unknown>) =>
            HooksManager.renderCompendiumDirectory(app, html, data),
        );
        hooksOn('renderActorDirectory', (app: ActorDirectory, html: JQuery, data: Record<string, unknown>) =>
            HooksManager.renderActorDirectory(app, html, data),
        );
        hooksOn('renderDocumentSheetConfig', (app: Application, html: JQuery, data: Record<string, unknown>) =>
            HooksManager.renderDocumentSheetConfig(app, html, data),
        );
        /* eslint-enable no-restricted-syntax, @typescript-eslint/no-deprecated */
        // Per-scene Warp weakness (#137). Injects the GM toggle into Scene Config;
        // Foundry submits `flags.<scope>.<key>` inputs onto the document itself, so
        // the checkbox name is the entire wiring — no submit handler needed.
        hooksOn('renderSceneConfig', (app: WarpWeaknessSceneConfig, html: HTMLElement | JQuery) => HooksManager.onRenderSceneConfig(app, html));
        // A wall's thickness and shielding, for an auspex scan (#759).
        hooksOn('renderWallConfig', (app: Parameters<typeof onRenderWallConfig>[0], html: HTMLElement) => onRenderWallConfig(app, html));
        hooksOn('getActorDirectoryEntryContext', (_html: JQuery, options: DirectoryContextOption[]) => HooksManager.getActorDirectoryEntryContext(options));
        hooksOn('renderTokenHUD', (app: LootTokenHUDLike, html: HTMLElement | JQuery) => HooksManager.onLootTokenHUD(app, html));
        // A token within reach of a cogitator terminal gets "Use Cogitator" (scene mechanisms).
        hooksOn('renderTokenHUD', (app: Parameters<typeof onCogitatorTokenHUD>[0], html: HTMLElement | JQuery) => onCogitatorTokenHUD(app, html));
        // A token whose actor holds a weapon gets "Drop held" (#778): a Free Action into a pile at its feet.
        hooksOn('renderTokenHUD', (app: Parameters<typeof onHeldWeaponTokenHUD>[0], html: HTMLElement | JQuery) => onHeldWeaponTokenHUD(app, html));
        // The drop's chat card offers Undo to the GM and the dropping actor's owners.
        hooksOn('renderChatMessageHTML', (message: ChatMessage, html: HTMLElement) => {
            if (isFlaggedMessage(message)) wireHeldDropCard(message, html);
        });
        // A hit's tests card (#769) offers the GM Re-roll, Pass and Fail on each test.
        hooksOn('renderChatMessageHTML', (message: ChatMessage, html: HTMLElement) => {
            if (!isFlaggedMessage(message)) return;
            wireHitTestCard(message, html, hitTestIo(), async (card) => foundry.applications.handlebars.renderTemplate(HIT_TEST_RESULTS_TEMPLATE, { ...card }));
        });
        // A Regeneration or Reanimation card offers the GM the same rulings.
        hooksOn('renderChatMessageHTML', (message: ChatMessage, html: HTMLElement) => {
            if (isFlaggedMessage(message)) wireRecoveryCard(message, html);
        });
        // Loot piles are dropped in place — non-GM players can't drag them around.
        hooksOn('preUpdateToken', (doc: LootMoveTokenLike, change: { x?: number; y?: number }) => HooksManager.onPreUpdateToken(doc, change));
        // Runtime token art: a non-square token in rounded-rect ring mode (#587)
        // gets its rounded frame; every other token gets the circular bust from
        // its plain portrait (flags.wh40k-rpg.tokenFrame).
        hooksOn('refreshToken', (token: Parameters<typeof onRefreshRoundedToken>[0] & Parameters<typeof onRefreshToken>[0]) => {
            if (!onRefreshRoundedToken(token)) onRefreshToken(token);
        });
        // The portrait's art toggle (flags.wh40k-rpg.tokenArt) changes only a flag,
        // which core never redraws for: redraw the affected tokens.
        hooksOn('updateToken', (token: Parameters<typeof onTokenArtTokenUpdate>[0], changed: Parameters<typeof onTokenArtTokenUpdate>[1]) =>
            onTokenArtTokenUpdate(token, changed),
        );
        hooksOn('updateActor', (actor: Parameters<typeof onTokenArtActorUpdate>[0], changed: Parameters<typeof onTokenArtActorUpdate>[1]) =>
            onTokenArtActorUpdate(actor, changed),
        );
        // The bust is baked for one ring subject scale (rules/ring-subject-scale.ts):
        // every ringed actor and token gets it when created or when its ring is
        // switched on, and the world writer fixes what already exists at ready.
        hooksOn('preCreateActor', (actor: Parameters<typeof applyRingScaleOnPreCreateActor>[0]) => {
            applyRingScaleOnPreCreateActor(actor);
        });
        hooksOn('preCreateToken', (token: Parameters<typeof applyRingScaleOnPreCreateToken>[0]) => {
            applyRingScaleOnPreCreateToken(token);
        });
        hooksOn(
            'preUpdateActor',
            (actor: Parameters<typeof applyRingScaleOnPreUpdateActor>[0], changes: Parameters<typeof applyRingScaleOnPreUpdateActor>[1]) => {
                applyRingScaleOnPreUpdateActor(actor, changes);
            },
        );
        hooksOn(
            'preUpdateToken',
            (token: Parameters<typeof applyRingScaleOnPreUpdateToken>[0], changes: Parameters<typeof applyRingScaleOnPreUpdateToken>[1]) => {
                applyRingScaleOnPreUpdateToken(token, changes);
            },
        );
        hooksOn('ready', () => {
            if (!isWorldWriter()) return;
            // eslint-disable-next-line no-restricted-syntax -- boundary: game.actors / game.scenes are Foundry WorldCollections typed loosely by fvtt-types; narrowed to the slices the pass reads and writes
            const actors = game.actors as unknown as Iterable<RingScaleActor>;
            // eslint-disable-next-line no-restricted-syntax -- boundary: game.scenes is a Foundry WorldCollection typed loosely by fvtt-types; narrowed to the slice the pass reads and writes
            const scenes = game.scenes as unknown as Iterable<RingScaleScene>;
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            normalizeRingSubjectScales(actors, scenes).catch((err: unknown) => {
                console.error('ring-subject-scale: ready pass failed', err);
            });
        });
        // Token-only compendium drops (#586): an NPC/vehicle dragged from a
        // compendium becomes a compendium-backed unlinked token, not a world Actor.
        // Every client caches the compendium actors behind such tokens — at world
        // setup for existing tokens, and as new ones are created.
        hooksOn('dropCanvasData', (_canvas: object, data: ActorCanvasDrop, event: DragEvent) => HooksManager.onDropCanvasData(data, event));
        // Monk's modules publish themselves at `init` and set their system handlers up at `setup`.
        hooksOn('setup', () => {
            void registerMonksModules();
        });
        hooksOn('setup', () => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            preloadCompendiumTokenActors(game.scenes).catch((err: unknown) => {
                console.error('compendium-token-actors: preload failed', err);
            });
        });
        // The active GM copies into each token-only token's delta every compendium
        // item or effect it does not own yet, so the server can edit it (#779).
        hooksOn('ready', () => {
            if (game.users.activeGM?.isSelf !== true) return;
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            adoptCompendiumTokenDocuments(game.scenes).catch((err: unknown) => {
                console.error('compendium-token-actors: delta adoption failed', err);
            });
        });
        // Scene lighting from in-universe time + weather (#588): re-sync at load,
        // when the GM edits the bodies/weather, and when a scene's binding changes.
        // (The clock advancing re-syncs from onUpdateWorldTime.)
        const resyncLighting = (): void => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            HooksManager.syncSceneLighting().catch((err: unknown) => {
                console.error('scene-lighting: sync failed', err);
            });
        };
        hooksOn('ready', resyncLighting);
        onWorldSettingChange(new Set([`${SYSTEM_ID}.${WH40KSettings.SETTINGS.celestialBodies}`]), resyncLighting);
        hooksOn('updateScene', (_scene: object, changed: { flags?: { [SYSTEM_ID]?: object } }) => {
            if (changed.flags?.[SYSTEM_ID] !== undefined) resyncLighting();
        });
        hooksOn('createToken', (token: Parameters<typeof ensureCompendiumTokenActor>[0]) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            ensureCompendiumTokenActor(token).catch((err: unknown) => {
                console.error('compendium-token-actors: token actor load failed', err);
            });
        });
        // Stacked-token bust palette: pick a specific token out of an overlapping
        // stack instead of Foundry's invisible click-to-cycle (#569).
        registerStackedTokenPicker();
        // Status-effect visuals on tokens (#595), rendered from document state on every client.
        registerStatusVisuals();

        DHBasicActionManager.initializeHooks();
        DHCombatActionManager.initializeHooks();
        // Documents start rolls through this slot instead of importing the managers,
        // which import the documents back (see documents/document-actions.ts).
        registerDocumentActionHandlers({
            performWeaponAttack: (attacker, weapon) => {
                if (weapon instanceof WH40KItem && (attacker === null || attacker instanceof WH40KBaseActor)) {
                    DHTargetedActionManager.performWeaponAttack(attacker, null, weapon);
                }
            },
            performPsychicCast: (caster, power) => {
                if (power instanceof WH40KItem && caster instanceof WH40KBaseActor) DHTargetedActionManager.performPsychicCast(caster, null, power);
            },
            performAuspexScan: (user, scanner) => {
                if (scanner instanceof WH40KItem && user instanceof WH40KBaseActor) performAuspexScan(user, scanner);
            },
            sendItemVocalizeChat: async (data) => DHBasicActionManager.sendItemVocalizeChat(data),
        });

        // #521: top-level WH40K scene control group with all system tools
        hooksOn('getSceneControlButtons', (controls: Record<string, foundry.applications.ui.SceneControls.Control>) => {
            const tools: Record<string, foundry.applications.ui.SceneControls.Tool> = {};
            let order = 0;
            tools['worldTime'] = {
                name: 'worldTime',
                title: 'WH40K.WorldTime.Title',
                icon: 'fa-solid fa-hourglass-half',
                visible: true,
                onChange: () => {
                    WorldTimeWidget.show();
                },
                button: true,
                order: order++,
            };
            tools['eventTracker'] = {
                name: 'eventTracker',
                title: 'WH40K.SceneControls.EventTracker',
                icon: 'fa-solid fa-project-diagram',
                visible: game.user.isGM,
                onChange: () => {
                    EventTracker.open();
                },
                button: true,
                order: order++,
            };
            tools['batchXP'] = {
                name: 'batchXP',
                title: 'WH40K.SceneControls.BatchXP',
                icon: 'fa-solid fa-coins',
                visible: game.user.isGM,
                onChange: () => {
                    void import('./applications/prompts/batch-xp-dialog.ts').then(({ openBatchXPDialog }) => openBatchXPDialog());
                },
                button: true,
                order: order++,
            };
            // #785: one test called for from several characters, on one card.
            tools['partyRoll'] = {
                name: 'partyRoll',
                title: 'WH40K.PartyRoll.Request',
                icon: 'fa-solid fa-people-group',
                visible: game.user.isGM,
                onChange: () => {
                    void import('./applications/prompts/party-roll-dialog.ts').then(({ openPartyRollDialog }) => openPartyRollDialog());
                },
                button: true,
                order: order++,
            };
            // #118: falling / suffocation for the selected tokens, per their own game line.
            tools['hazard'] = {
                name: 'hazard',
                title: 'WH40K.SceneControls.Hazard',
                icon: 'fa-solid fa-person-falling',
                visible: game.user.isGM,
                onChange: () => {
                    void import('./applications/prompts/hazard-dialog.ts').then(({ openHazardDialog }) => openHazardDialog());
                },
                button: true,
                order: order++,
            };
            controls['wh40k'] = {
                name: 'wh40k',
                title: 'WH40K.SceneControls.GroupTitle',
                icon: 'fa-solid fa-skull',
                visible: true,
                activeTool: '',
                tools,
                order: Object.keys(controls).length,
            };
        });

        // Single system-level turn-start / turn-end boundary derivation (#413);
        // downstream features subscribe through it (must register before them).
        registerCombatTurnHooks();
        // Regeneration and Reanimation, off the same turn boundaries.
        registerRecovery(async (body) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: the combatant's actor is the real Foundry Actor document, read through its LootableActor surface
            const lootable = body as unknown as Parameters<typeof convertDeadActorToPile>[0];
            await convertDeadActorToPile(lootable, lootPileToken(lootable, canvas.tokens?.placeables ?? []), WH40KSettings.isDeathLootPilesEnabled());
        });

        // Turn-gate + rate-limit token movement during combat (#235).
        registerMovementEnforcement();

        // Per-scene gravity / weather / vacuum, its widget and its scene-control button (#604).
        // After the WH40K control group is registered, so the button joins it.
        registerSceneEnvironment();

        // Exploration rounds: metered movement outside combat, with the GM's switch and round tick.
        // After the WH40K control group is registered, so its tools join it.
        registerExplorationMovement();
        registerExplorationWindow();

        // Players list: the GM sends one player to the scene and level on view.
        registerPullToLevel();

        // GM notes (zephyr-cartography): a tool that shows only the GM's hidden map notes, when the module is active.
        registerGmNotesMode();

        // Ground blood decals under a bleeding token, and the GM's clear tool (#790).
        registerBloodDecals();

        // Brace Heavy Weapon: the brace holds until the token moves.
        registerBracing();

        // Areas as V14 Regions (#758): timed areas expire with their combat's rounds; the
        // quick-template button joins the WH40K control group.
        registerAreaRegions(openQuickTemplateDialog);

        // Per-turn action-economy reset (Full/Half/Free/Reaction) during combat (#264).
        registerActionEconomy();

        // Fatigue halving follows structured time (#772): re-derive fatigued actors as a combat starts or ends.
        registerStructuredTimeRefresh();

        // A Comrade's Fear lasts until the end of combat (OW, #152).
        Hooks.on('deleteCombat', (combat: Combat) => {
            void clearComradeFearAtCombatEnd(Array.from(combat.combatants, (combatant) => combatant.actor));
        });

        // Surface each combatant's action budget on the combat-tracker sidebar
        // and keep open combat tabs live (#264).
        registerCombatTrackerEconomy();
        registerCombatantTurnControls();
        // #785: the GM's Request Party Roll among the tracker's encounter controls.
        hooksOn('renderCombatTracker', (_app: object, html: HTMLElement) => {
            if (game.user.isGM) addPartyRollTrackerButton(html);
        });

        // Keep the UUID → display-name cache warm as world docs change.
        // eslint-disable-next-line no-restricted-syntax -- boundary: Foundry document hook payloads carry framework-typed loose shapes
        const onDocChange = (doc: { uuid?: string; name?: string }): void => {
            if (typeof doc.uuid === 'string' && typeof doc.name === 'string') {
                uuidNameCache.set(doc.uuid, doc.name);
            }
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: see above
        const onDocDelete = (doc: { uuid?: string }): void => {
            if (typeof doc.uuid === 'string') uuidNameCache.remove(doc.uuid);
        };
        // An updated item or actor is joined to its compendium body again on its next pass (#747).
        for (const docType of ['Item', 'Actor'] as const) {
            hooksOn(`update${docType}`, forgetJoined);
            hooksOn(`delete${docType}`, forgetJoined);
        }
        for (const docType of ['Item', 'Actor', 'JournalEntry', 'RollTable'] as const) {
            hooksOn(`create${docType}`, onDocChange);
            hooksOn(`update${docType}`, onDocChange);
            hooksOn(`delete${docType}`, onDocDelete);
        }

        // Record a requested actor deletion BEFORE it is dispatched, so the
        // system's fire-and-forget reactions (default grants, deferred talent
        // grants, the Subtlety adjuster sync) stop writing to it immediately
        // rather than a socket round-trip later, when `game.actors` finally drops
        // it. Without this the write is rejected server-side and Foundry shows
        // the user a red "does not exist in actors" toast. See
        // documents/actor-liveness.ts.
        // eslint-disable-next-line no-restricted-syntax -- boundary: preDeleteActor hook payload is a framework-typed Foundry Actor
        hooksOn('preDeleteActor', (actor: { id?: string | null }) => {
            noteActorDeleting(actor.id);
        });

        // Grant content-flagged default weapons (e.g. Unarmed) to every new
        // creature actor. Only the creating client performs the grant — gated on
        // the triggering userId — so concurrent clients don't stack duplicate copies.
        // eslint-disable-next-line no-restricted-syntax -- boundary: createActor hook payload is framework-typed; the grant surface is narrowed in default-grants.ts
        hooksOn('createActor', (actor: Parameters<typeof grantDefaultItemsToActor>[0], _options: unknown, userId: string) => {
            if (game.user.id !== userId) return;
            void grantDefaultItemsToActor(actor).then(
                // Repair actors that accumulated copies before the intra-batch
                // de-dupe landed (#228 — a live hybrid was carrying ~8 Unarmed).
                // Runs after the grant so the two can never race on the same list.
                // eslint-disable-next-line no-restricted-syntax -- boundary: the createActor hook payload is a Foundry Actor; the two narrow surfaces here describe disjoint slices of it
                async () => repairDuplicateGrants(actor as unknown as Parameters<typeof repairDuplicateGrants>[0]),
            );
        });

        // Death → lootable pile (#477), keyed off the `dead` status (#495) rather
        // than a bespoke death hook, so damage, fatigue-death and a GM toggling
        // the token icon all convert identically. First active GM only: the pile
        // is a world write that must happen exactly once.
        // eslint-disable-next-line no-restricted-syntax -- boundary: `ActiveEffect#parent` is a Document union (Actor | Item); narrowed structurally below before use
        const onDeadStatusChange = (effect: { parent?: unknown; statuses?: ReadonlySet<string> }): void => {
            if (effect.statuses?.has(DEAD_STATUS_ID) !== true) return;
            const firstGM = game.users.contents.find((u) => u.active && u.isGM)?.id;
            if (game.user.id !== firstGM) return;
            const actor = effect.parent;
            if (actor === null || typeof actor !== 'object' || !('items' in actor)) return;
            // eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect#parent is a Document union; narrowed structurally above to the LootableActor surface
            const lootable = actor as Parameters<typeof convertDeadActorToPile>[0];
            // The dying token itself for an unlinked NPC (its synthetic actor knows it), never another copy's body.
            const token = lootPileToken(lootable, canvas.tokens?.placeables ?? []);
            const enabled = WH40KSettings.isDeathLootPilesEnabled();
            // A creature that can still reanimate keeps its body; the encounter settles it later.
            // eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect#parent is a Document union; narrowed structurally above to an actor
            const waits = awaitsReanimation(actor as unknown as RecoveringActor);
            // Death first ends what needs a living subject (#771), then the body becomes a pile.
            void endEffectsOnDeathFromHook(effect).then(async () => (waits ? false : convertDeadActorToPile(lootable, token, enabled)));
        };
        // eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect hook payloads are framework-typed; narrowed inside the handler
        hooksOn('createActiveEffect', (effect: Parameters<typeof onDeadStatusChange>[0]) => onDeadStatusChange(effect));

        // Compendium actors ship LEAN inventories (compendiumSource / variantOf join
        // keys; see docs/pack-authoring.md). Join the canonical body IN MEMORY on import —
        // updateSource + reset, never a database write. NOT gated on the triggering
        // userId: every client must hydrate its own in-memory copy of the new actor
        // (unlike a DB write, which only one client should perform).
        // eslint-disable-next-line no-restricted-syntax -- boundary: createActor hook payload is framework-typed; narrowed inside compendium-hydrate.ts
        hooksOn('createActor', (actor: Parameters<typeof hydrateActorInMemory>[0]) => {
            // Fire-and-forget, but the rejection MUST be handled: an unhandled
            // rejection here surfaces as an uncaught page error during creation.
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            hydrateActorInMemory(actor).catch((err: unknown) => {
                console.error('compendium-hydrate: createActor hydration failed', err);
            });
        });
        // A lean compendium item dropped on an EXISTING actor joins its compendium body
        // the moment it is created (#621) — the same in-memory contract, every client.
        // eslint-disable-next-line no-restricted-syntax -- boundary: createItem hook payload is framework-typed; narrowed inside compendium-hydrate.ts
        hooksOn('createItem', (item: Parameters<typeof hydrateCreatedItemInMemory>[0]) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            hydrateCreatedItemInMemory(item).catch((err: unknown) => {
                console.error('compendium-hydrate: createItem hydration failed', err);
            });
        });

        // A career or alternate rank made in the world (In-Game Record Creation) is offered
        // like a compendium one: changing one rebuilds the career index on every client.
        for (const hook of ['createItem', 'updateItem', 'deleteItem'] as const) {
            hooksOn(hook, (item: WorldCareerItemLike) => {
                if (!isWorldCareerItem(item)) return;
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                buildCareerAdvancementIndex().catch((err: unknown) => {
                    console.error('career-advancement-cache: rebuild after a world career change failed', err);
                });
            });
        }

        // Portrait pool (#567): when an actor is spawned into the world (compendium
        // import, or dropped as a linked world actor), pick a portrait from its
        // pool — the default `img` plus system.portraits.variants — and stamp it
        // onto the pending source (img + prototype-token bust frame). preCreate
        // mutates the source before the write, so the choice is baked in with no
        // post-create DB write and no per-client divergence. A no-op for actors
        // with no extra variants. `system.portraits.pinned` disables the roll.
        // The pick avoids portraits already used by actors in the world (sampling
        // without replacement across the placed set), repeating only once the
        // pool is exhausted, so a crowd of the same statblock stays varied.
        // eslint-disable-next-line no-restricted-syntax -- boundary: preCreateActor payload is a framework-typed Actor; narrowed to PortraitActorLike inside portrait-spawn.ts
        // Picks still awaiting creation are reserved in a ledger so actors created in
        // one batch do not all roll the same face; `createActor` releases each.
        const pendingActorPortraits = new PendingPortraitPicks();
        hooksOn('preCreateActor', (actor: Parameters<typeof applyPortraitOnPreCreate>[0]) => {
            // eslint-disable-next-line no-restricted-syntax -- boundary: game.actors is a Foundry WorldCollection typed loosely by fvtt-types; narrowed to the { img } surface collectUsedPortraitImgs reads
            const worldActors = game.actors as unknown as Iterable<{ img?: string | null }>;
            const chosen = applyPortraitOnPreCreate(actor, Math.random, pendingActorPortraits.withPending(collectUsedPortraitImgs(worldActors)));
            if (chosen !== null) pendingActorPortraits.reserve(chosen.img);
        });
        hooksOn('createActor', (actor: { img?: string | null }) => {
            pendingActorPortraits.release(actor.img);
        });

        // Per-token portrait variance (#567): when an UNLINKED token of a pooled
        // actor is placed (dragging a mob from the sidebar or the compendium),
        // roll a distinct portrait for THAT token so the squad doesn't share one
        // face. Avoids portraits already on sibling tokens of the same actor on the
        // scene, and portraits picked earlier in the same drop batch (the ledger is
        // released per token on `createToken`). Linked tokens and pool-less actors
        // are a no-op inside the handler.
        const pendingTokenPortraits = new PendingPortraitPicks();
        // eslint-disable-next-line no-restricted-syntax -- boundary: preCreateToken payload is a framework-typed TokenDocument; narrowed to the slice the per-token roll reads
        hooksOn(
            'preCreateToken',
            (
                token: PortraitTokenLike & {
                    actor?: PortraitActorLike | null;
                    actorId?: string | null;
                    parent?: { tokens?: Iterable<{ actorId?: string | null; texture?: { src?: string | null } | null }> } | null;
                },
            ) => {
                const poolActor = token.actor ?? null;
                if (poolActor === null) return;
                const used = new Set<string>();
                const siblings = token.parent?.tokens;
                if (siblings !== undefined) {
                    for (const sib of siblings) {
                        if (sib.actorId !== token.actorId) continue;
                        const src = sib.texture?.src;
                        if (typeof src === 'string' && src.trim() !== '') used.add(src);
                    }
                }
                const chosen = applyPortraitOnPreCreateToken(token, poolActor, Math.random, pendingTokenPortraits.withPending(used));
                if (chosen !== null) pendingTokenPortraits.reserve(chosen.img);
            },
        );
        hooksOn('createToken', (token: { texture?: { src?: string | null } | null }) => {
            pendingTokenPortraits.release(token.texture?.src);
        });

        // Auto-generate an actor image on spawn via a configured OpenAI-compatible
        // endpoint (#576), gated behind the token-image-gen mode setting. GM-only and
        // only the creating client — one image write per spawn, like default-grants.
        // Runs after the #567 portrait-pool pick (`if-no-image` sees the resolved img),
        // async and non-blocking: the actor is created first, patched when the image
        // returns. A no-op unless the GM has configured a mode other than `never`.
        // eslint-disable-next-line no-restricted-syntax -- boundary: createActor hook payload is a framework-typed Actor; narrowed to TokenImageActor
        hooksOn('createActor', (actor: TokenImageActor, _options: unknown, userId: string) => {
            if (game.user.id !== userId || !game.user.isGM) return;
            runTokenImageGeneration(actor);
        });

        // Per-encounter re-roll uses (talent/trait `reroll` variants with
        // frequency 'per-encounter') and other encounter-scoped state reset
        // when the encounter Combat is deleted.
        // First active GM only — clearing the ledger writes a flag to the DB and
        // must run once. Per-session uses reset manually via
        // `actor.resetRerollUses('per-session')` (no native session-end hook).
        // eslint-disable-next-line no-restricted-syntax -- boundary: deleteCombat hook payload is framework-typed; we read only combatants → actor
        hooksOn('deleteCombat', (combat: { combatants?: { contents?: Array<{ actor?: WH40KBaseActor | null; token?: MoveModeToken | null }> } }) => {
            const firstGM = game.users.contents.find((u) => u.active && u.isGM)?.id;
            if (game.user.id !== firstGM) return;
            // No turn follows the encounter, so no move mode survives it (#610).
            const encounterTokens = (combat.combatants?.contents ?? []).map((c) => c.token);
            // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
            clearTurnMoveMode(encounterTokens, SYSTEM_ID).catch((err: unknown) => {
                console.error('move-mode: deleteCombat reset failed', err);
            });
            const seen = new Set<string>();
            for (const combatant of combat.combatants?.contents ?? []) {
                const actor = combatant.actor;
                if (actor == null) continue;
                const id = actor.id;
                if (id === null || seen.has(id)) continue;
                seen.add(id);
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                actor.resetRerollUses('per-encounter').catch((err: unknown) => {
                    console.error('reroll-reset: deleteCombat per-encounter reset failed', err);
                });
                // Encounter-scoped grants and armed onDamaged test hooks end with the encounter.
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                actor.clearEncounterScopedState().catch((err: unknown) => {
                    console.error('encounter-scope: deleteCombat clear failed', err);
                });
            }
        });

        // Turn-bound armed test hooks (`turns` duration — Cleansing Pain lasts "until
        // the end of his next turn") count the end of their bearer's own turn. Foundry
        // reports the turn that just ended as `prior`. First active GM only (a DB write).
        // eslint-disable-next-line no-restricted-syntax -- boundary: combatTurnChange hook payloads are framework-typed; we read only the prior combatant → actor
        hooksOn(
            'combatTurnChange',
            (
                combat: { combatants?: { get?: (id: string) => { actor?: WH40KBaseActor | null; token?: MoveModeToken | null } | undefined } },
                prior: { combatantId?: string | null },
            ) => {
                const firstGM = game.users.contents.find((u) => u.active && u.isGM)?.id;
                if (game.user.id !== firstGM) return;
                const priorId = prior.combatantId;
                if (priorId == null) return;
                const combatant = combat.combatants?.get?.(priorId);
                // The move action is chosen each turn: the mode picked this turn ends with it (#610).
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                clearTurnMoveMode([combatant?.token], SYSTEM_ID).catch((err: unknown) => {
                    console.error('move-mode: combatTurnChange reset failed', err);
                });
                const actor = combatant?.actor;
                if (actor == null) return;
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                actor.endTurnForArmedTestHooks().catch((err: unknown) => {
                    console.error('armed-test-hooks: combatTurnChange turn-end failed', err);
                });
                // A hit's test timed to the end of the target's turn (DH2 Toxic, #769) resolves now.
                // eslint-disable-next-line no-restricted-syntax -- boundary: the combatant's actor is the real Foundry Actor document, read through its HitTestActor surface
                const struck = actor as unknown as HitTestActor;
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                resolvePendingHitTests(struck, hitTestIo()).catch((err: unknown) => {
                    console.error('hit-tests: combatTurnChange end-of-turn tests failed', err);
                });
            },
        );

        // Per-round re-roll uses (frequency 'per-round', e.g. Blademaster's
        // once-per-round attack re-roll) reset at the start of each new combat
        // round. First active GM only (the reset writes a flag to the DB).
        // eslint-disable-next-line no-restricted-syntax -- boundary: combatRound hook payload is framework-typed; we read only combatants → actor
        hooksOn('combatRound', (combat: { round?: number | null; combatants?: { contents?: Array<{ actor?: WH40KBaseActor | null }> } }) => {
            const firstGM = game.users.contents.find((u) => u.active && u.isGM)?.id;
            if (game.user.id !== firstGM) return;
            // RAW gives Surprised a one-round life. Nothing expired it, so the +30
            // `unawareTarget` circumstance modifier — which auto-selects off this
            // condition — stayed on the target for the rest of the encounter (#514).
            const expireSurprise = surpriseHasExpired(combat.round ?? 1);
            const seen = new Set<string>();
            for (const combatant of combat.combatants?.contents ?? []) {
                const actor = combatant.actor;
                if (actor == null) continue;
                const id = actor.id;
                if (id === null || seen.has(id)) continue;
                seen.add(id);
                // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                actor.resetRerollUses('per-round').catch((err: unknown) => {
                    console.error('reroll-reset: combatRound per-round reset failed', err);
                });
                if (expireSurprise && actor.statuses.has(SURPRISED_STATUS_ID)) {
                    // Delete the backing ActiveEffect(s) rather than toggling: that is
                    // how the rest of this system removes a condition, and `statuses`
                    // membership is a projection of those effects.
                    // eslint-disable-next-line no-restricted-syntax -- boundary: ActiveEffect documents are framework-typed; only `statuses` and `id` are read
                    const effects = actor.effects as unknown as Iterable<{ id?: string | null; statuses?: Set<string> }>;
                    const ids: string[] = [];
                    for (const effect of effects) {
                        if (effect.statuses?.has(SURPRISED_STATUS_ID) === true && typeof effect.id === 'string') ids.push(effect.id);
                    }
                    if (ids.length > 0) {
                        // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
                        actor.deleteEmbeddedDocuments('ActiveEffect', ids).catch((err: unknown) => {
                            console.error('surprise: failed to expire the Surprised condition', err);
                        });
                    }
                }
            }
        });
    }

    /**
     * Replace the default "Create Actor" behavior with the cascading
     * WH40KCreateActorDialog so users pick system + kind rather than a
     * flat type list.
     */
    /**
     * Re-render every open actor sheet whose effects panel shows in-universe time
     * remaining (#456), so advancing the GM clock updates the countdown and drops
     * expired effects immediately. Cheap: only rendered sheets are touched.
     */
    /**
     * Drive every body-bound scene's darkness from its body's local time of day
     * and weather (#588). Only the active GM writes, so clients never race the
     * same scene update.
     */
    static async syncSceneLighting(): Promise<void> {
        if (!isWorldWriter()) return;
        const bodies = WH40KSettings.getCelestialBodies();
        if (Object.keys(bodies).length === 0) return;
        const elapsed = game.time.worldTime - WH40KSettings.getWorldTimeInception();
        await syncSceneLighting(game.scenes, bodies, (body) => localHourOfDay(elapsed, body), canvas.scene);
        // The sun Zephyr Cartography's drop shadows fall from follows the same body (latitude + axial tilt).
        await syncSceneSuns(game.scenes, bodies, elapsed);
    }

    static async onUpdateWorldTime(dt: number, worldTime: number = game.time.worldTime): Promise<void> {
        // #487: keep the world-time counter widget live as the clock advances.
        WorldTimeWidget.refresh();
        // #588: the clock moved, so the sun did too.
        // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
        HooksManager.syncSceneLighting().catch((err: unknown) => {
            console.error('scene-lighting: sync failed', err);
        });
        // eslint-disable-next-line no-restricted-syntax -- boundary: game.actors may be absent pre-ready; the sheet handle is loosely typed by Foundry
        const actors = (globalThis as { game?: { actors?: { contents?: unknown[] } } }).game?.actors?.contents;
        if (!Array.isArray(actors)) return;
        const HOUR_SECONDS = 3600;
        const forward = Number.isFinite(dt) && dt > 0;
        const hours = forward ? dt / HOUR_SECONDS : 0;
        // Only the active GM writes actor state and the undo record, so clients
        // (and a second GM) never race the same update.
        const isActiveGm = isWorldWriter();
        const fatigue: FatigueChange[] = [];
        for (const actor of actors) {
            // eslint-disable-next-line no-restricted-syntax -- boundary: narrow the Foundry actor surface this touches (sheet + fatigue recovery)
            const a = actor as {
                id?: string | null;
                sheet?: { rendered?: boolean; render?: (force?: boolean) => Promise<object> };
                recoverFatigueOverTime?: (h: number) => Promise<{ before: number; after: number } | null>;
            };
            // #431: recover fatigue over the elapsed rest time (GM only).
            if (isActiveGm && hours > 0 && typeof a.recoverFatigueOverTime === 'function') {
                // eslint-disable-next-line no-await-in-loop -- sequential per-actor updates; the actor count is small and this is a rare GM clock event
                const change = await a.recoverFatigueOverTime(hours);
                if (change !== null && typeof a.id === 'string') fatigue.push({ actorId: a.id, ...change });
            }
            // #456: re-render open sheets so the effect countdowns refresh.
            if (a.sheet?.rendered === true) void a.sheet.render?.();
        }
        // #703: a forward advance becomes the one undoable step; any other move
        // (an undo, or a rewind from elsewhere) leaves nothing to undo.
        if (!isActiveGm) return;
        if (forward) await WH40KSettings.setLastWorldTimeAdvance({ from: worldTime - dt, to: worldTime, fatigue });
        else if (WH40KSettings.getLastWorldTimeAdvance() !== null) await WH40KSettings.setLastWorldTimeAdvance(null);
    }

    // eslint-disable-next-line @typescript-eslint/no-deprecated, no-restricted-syntax -- boundary: ActorDirectory is the V14 hook global; Record<string, unknown> is the Foundry hook payload type; migration tracked separately
    static renderActorDirectory(_app: ActorDirectory, html: JQuery, _data: Record<string, unknown>): void {
        const root = html[0] as HTMLElement | undefined;
        if (root === undefined) return;
        const createBtn = root.querySelector<HTMLElement>(
            'button.create-document, a.create-document, button[data-action="createEntry"], button[data-action="createFolder"]',
        );
        // The header "Create Actor" button — Foundry changes the selector
        // over versions, so match by visible text as a fallback.
        const headerButton: HTMLElement | undefined =
            createBtn ?? Array.from(root.querySelectorAll<HTMLElement>('button, a')).find((el) => /create\s+actor/i.test(String(el.textContent)));
        if (headerButton === undefined) return;
        headerButton.addEventListener(
            'click',
            (event) => {
                event.preventDefault();
                event.stopImmediatePropagation();
                void (async () => {
                    const { WH40KCreateActorDialog } = await import('./applications/dialogs/create-actor-dialog.ts');
                    await WH40KCreateActorDialog.open({});
                })();
            },
            true,
        ); // capture-phase so we beat Foundry's own handler
    }

    // eslint-disable-next-line @typescript-eslint/no-deprecated, no-restricted-syntax -- boundary: Application is the V14 hook global; Record<string, unknown> is the Foundry hook payload type; migration tracked separately
    static renderDocumentSheetConfig(app: Application, html: JQuery, _data: Record<string, unknown>): void {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- Application is the V14 global; migration tracked separately
        const document = (app as Application & { document?: Actor | Item }).document;
        if (document?.documentName !== 'Actor') return;

        const root = html[0] as HTMLElement | undefined;
        if (root === undefined) return;

        const sheetSelect = root.querySelector('select[name="sheetClass"]');
        if (!(sheetSelect instanceof HTMLSelectElement)) return;

        const defaultOptions = Array.from(sheetSelect.options).filter((option) => {
            const value = option.value.trim();
            const label = String(option.textContent).trim().toLowerCase();
            return value === '' || value === 'default' || label === 'default sheet';
        });

        for (const option of defaultOptions) {
            option.remove();
        }

        if (sheetSelect.options.length <= 1) {
            sheetSelect.disabled = true;
        }
    }

    static getActorDirectoryEntryContext(options: DirectoryContextOption[]): void {
        options.push({
            name: game.i18n.localize('WH40K.Actor.ConvertSystem.Menu'),
            icon: '<i class="fas fa-right-left"></i>',
            condition: (element: HTMLElement) => {
                const actor = HooksManager.getActorFromDirectoryEntry(element);
                return actor !== null && isConvertibleCharacterActorType(actor.type) && actor.isOwner;
            },
            callback: async (element: HTMLElement) => {
                const actor = HooksManager.getActorFromDirectoryEntry(element);
                if (!actor) return;
                await ConvertActorSystemDialog.open(actor);
            },
        });
    }

    static getActorFromDirectoryEntry(element: HTMLElement): WH40KBaseActor | null {
        const actorId =
            element.dataset['documentId'] ??
            element.dataset['entryId'] ??
            element.closest('[data-document-id], [data-entry-id]')?.getAttribute('data-document-id') ??
            element.closest('[data-document-id], [data-entry-id]')?.getAttribute('data-entry-id');
        if (actorId == null) return null;
        return (game.actors.get(actorId) as WH40KBaseActor | undefined) ?? null;
    }

    /**
     * Inject a "Pick Up" control into the Token HUD when the token is a loot
     * pile. Right-clicking any token opens its HUD; the loot Actor is created
     * with default OWNER ownership so every player can reach this control.
     * Pickup target resolution + transfer is shared with the loot sheet via
     * {@link ItemDropManager}.
     */
    /**
     * Inject the per-scene Warp weakness toggle into Scene Config (#137).
     *
     * Without this the flag `phenomena-modifier.ts` reads would have no way to be
     * set outside a console macro — a rule nobody can turn on is the same defect
     * class as a rule nothing reads.
     *
     * GM-only: the riders make Phenomena more likely and more severe, so it is a
     * GM authoring control, not a player one. Foundry's SceneConfig submits any
     * `flags.<scope>.<key>` input directly onto the document, so no submit handler
     * is required.
     */
    static onRenderSceneConfig(app: WarpWeaknessSceneConfig, html: HTMLElement | JQuery): void {
        if (!game.user.isGM) return;

        let root: HTMLElement | undefined;
        if (html instanceof HTMLElement) {
            root = html;
        } else {
            const first = html[0];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: jQuery[0] may be undefined under strict TS
            if (first === undefined) return;
            root = first;
        }
        // Re-renders reuse the same element; a second copy would post a duplicate
        // control and the last one submitted would win at random.
        if (root.querySelector(`input[name="${WARP_WEAKNESS_INPUT_NAME}"]`) !== null) return;

        const scene = app.document ?? app.object ?? null;
        if (scene === null) return;

        const warpField = buildWarpWeaknessField(
            document,
            {
                label: game.i18n.localize('WH40K.Scene.WarpWeakness.Label'),
                hint: game.i18n.localize('WH40K.Scene.WarpWeakness.Hint'),
            },
            isWarpWeak(scene),
        );
        // Bind the scene's lighting to a celestial body's local time + weather (#588).
        const bodyField = buildCelestialBodyField(
            document,
            {
                label: game.i18n.localize('WH40K.Scene.CelestialBody.Label'),
                hint: game.i18n.localize('WH40K.Scene.CelestialBody.Hint'),
                none: game.i18n.localize('WH40K.Scene.CelestialBody.None'),
            },
            WH40KSettings.getCelestialBodies(),
            sceneBodyKey(scene),
        );
        // Where on the body the scene lies, for the sun its drop shadows fall from.
        const latitudeField = buildLatitudeField(
            document,
            {
                label: game.i18n.localize('WH40K.Scene.Latitude.Label'),
                hint: game.i18n.localize('WH40K.Scene.Latitude.Hint'),
            },
            sceneLatitude(scene),
        );

        // Append to the ambience/environment tab when present, else the form body,
        // so the controls land somewhere sensible across Foundry's config layouts.
        const host = root.querySelector('.tab[data-tab="ambience"]') ?? root.querySelector('.tab[data-tab="basic"]') ?? root.querySelector('form') ?? root;
        host.append(warpField, bodyField, latitudeField);
    }

    static onLootTokenHUD(app: LootTokenHUDLike, html: HTMLElement | JQuery): void {
        const lootActor = app.object?.document?.actor ?? null;
        if (lootActor == null || (lootActor.type as string) !== 'loot') return;
        // Item Piles owns interaction for its own piles (double-click to open) —
        // don't add our pickup control on top, or it conflicts with theirs.
        if (isItemPilesPile(lootActor)) return;

        let root: HTMLElement | undefined;
        if (html instanceof HTMLElement) {
            root = html;
        } else {
            const first = html[0];
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- noUncheckedIndexedAccess: jQuery[0] may be undefined under strict TS
            if (first === undefined) return;
            root = first;
        }
        if (root.querySelector('.wh40k-loot-pickup') !== null) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wh40k-loot-pickup control-icon tw-flex tw-items-center tw-justify-center tw-gap-1 tw-cursor-pointer';
        btn.title = game.i18n.localize('WH40K.Loot.PickUp');
        btn.setAttribute('aria-label', game.i18n.localize('WH40K.Loot.PickUp'));
        btn.innerHTML = '<i class="fas fa-hand-holding"></i>';
        btn.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            // eslint-disable-next-line no-restricted-syntax -- boundary: canvas.tokens is the Foundry token layer; only controlled actors are read
            const controlled = (canvas.tokens?.controlled ?? []) as Array<{ actor?: WH40KBaseActor | null }>;
            const userCharacter = (game.user.character as WH40KBaseActor | null | undefined) ?? null;
            const receiver = ItemDropManager.resolveReceivingActor<WH40KBaseActor>(controlled, userCharacter);
            if (receiver == null) {
                ui.notifications.warn(game.i18n.localize('WH40K.Warning.LootNoReceiver'));
                return;
            }
            void ItemDropManager.pickupLoot(receiver, lootActor);
        });

        const leftCol = root.querySelector('.col.left') ?? root.querySelector('.col.middle') ?? root;
        leftCol.appendChild(btn);
    }

    /**
     * Veto drag-moves of loot pile tokens by non-GM players. Loot is dropped in
     * place; players may select, inspect, and pick a pile up via the Token HUD
     * control, but may not reposition it. The decision lives in the pure
     * {@link ItemDropManager.blocksLootTokenMove} helper; returning false aborts
     * the position update.
     */
    /**
     * `dropCanvasData`: take over a compendium NPC/vehicle drop and place it as a
     * token-only, compendium-backed token (#586). Returns `false` to stop
     * Foundry's world-actor import; `true` lets every other drop through.
     */
    static onDropCanvasData(data: ActorCanvasDrop, event: DragEvent): boolean {
        const entry = data.type === 'Actor' && data.uuid.startsWith('Compendium.') ? fromUuidSync(data.uuid) : null;
        const indexedType = entry !== null && 'type' in entry ? entry['type'] : undefined;
        const actorType = typeof indexedType === 'string' ? indexedType : undefined;
        const tokenOnly = shouldPlaceTokenOnly({
            type: data.type,
            uuid: data.uuid,
            actorType,
            isCharacter: actorType !== undefined && isCharacterActorType(actorType),
            ctrlKey: event.ctrlKey || event.metaKey,
            importSetting: WH40KSettings.isCompendiumDropImportEnabled(),
        });
        if (!tokenOnly) return true;
        // eslint-disable-next-line no-restricted-syntax -- boundary: a Promise rejection reason is untyped; it is logged, never propagated
        placeCompendiumToken(data, event).catch((err: unknown) => {
            console.error('compendium-token-actors: drop failed', err);
        });
        return false;
    }

    static onPreUpdateToken(doc: LootMoveTokenLike, change: { x?: number; y?: number }): boolean {
        // Item Piles applies its own movement lock to its piles; defer to it.
        if (isItemPilesPile(doc.actor)) return true;
        const actorType = doc.actor?.type ?? null;
        if (ItemDropManager.blocksLootTokenMove(actorType, change, game.user.isGM)) {
            ui.notifications.warn(game.i18n.localize('WH40K.Warning.LootTokenLocked'));
            return false;
        }
        return true;
    }

    static init(): void {
        // eslint-disable-next-line no-console -- system bootstrap log before game.wh40k.log is defined
        console.log(`Loading WH40K RPG System v${game.system.version}`);

        // Install the roll-prompt openers (#516). This is the composition root
        // for the `rolls/roll-prompt.ts` port: `documents/*` calls
        // `openRollPrompt` / `openDamagePrompt` and never names a dialog class,
        // which is what `documents-must-not-depend-on-applications` is for. Done
        // first in init() so a Document reaching a prompt during world load
        // always finds the port wired.
        //
        // The port carries its payload opaquely so it can stay an import leaf
        // (see roll-prompt.ts — naming `ActionData` there re-creates the
        // no-circular cycles the direct dialog import produced). `ActionData` is
        // the concrete type every Document builds and the dialog renders; it is
        // restored here, at the one place that already sees both layers.
        registerRollPrompts({
            openRoll: (payload) => prepareUnifiedRoll(payload as ActionData),
            openDamage: prepareDamageRoll,
        });

        // A left-click on a locked door with a mechanism offers its tests (scene mechanisms).
        registerMechanismDoorControl();

        const consolePrefix = 'WH40K RPG | ';
        game.wh40k = {
            debug: false,
            /* eslint-disable no-restricted-syntax, no-console -- boundary: game.wh40k system-global; console wrappers are the canonical logging interface; unknown params and as-unknown casts necessary for the polymorphic API */
            log: (s: string, o?: unknown) => (game.wh40k.debug ? console.log(`${consolePrefix}${s}`, o) : undefined),
            warn: (s: string, o?: unknown) => console.warn(`${consolePrefix}${s}`, o),
            error: (s: string, o?: unknown) => console.error(`${consolePrefix}${s}`, o),
            rollItemMacro: rollItemMacro as unknown as (data: Record<string, unknown>, slot: number) => Promise<unknown>,
            rollSkillMacro: rollSkillMacro as unknown as (data: Record<string, unknown>, slot: number) => Promise<unknown>,
            rollCharacteristicMacro: rollCharacteristicMacro as unknown as (data: Record<string, unknown>, slot: number) => Promise<unknown>,
            // Roll table utilities
            rollTable: RollTableUtils,
            // Convenience methods for common roll tables
            rollPsychicPhenomena: async (actor: WH40KBaseActor, mod: unknown) => RollTableUtils.rollPsychicPhenomena(actor, mod as number | undefined),
            rollPerilsOfTheWarp: async (actor: WH40KBaseActor) => RollTableUtils.rollPerilsOfTheWarp(actor),
            rollFearEffects: async (fear: unknown, dof: unknown, line?: unknown) =>
                RollTableUtils.rollFearEffects(
                    fear as number | undefined,
                    dof as number | undefined,
                    line as Parameters<typeof RollTableUtils.rollFearEffects>[2],
                ),
            rollMutation: async () => RollTableUtils.rollMutation(),
            rollMalignancy: async () => RollTableUtils.rollMalignancy(),
            showRollTableDialog: async () => Promise.resolve(RollTableUtils.showRollTableDialog()),
            // GM-facing prompt launchers (#516). Fourteen implemented dialogs had
            // no way to be opened; they are reachable here as
            // `game.wh40k.prompts.openFearTestDialog()` and friends — the same
            // macro surface the compendium browser and EventTracker use.
            //
            // Listed one by one rather than spread from a barrel: an
            // `import * as` namespace hides which members are actually consumed,
            // which is exactly how twenty-two dialogs stayed invisible behind
            // `prompts/_module.ts`. Naming each launcher keeps the wiring
            // enumerable by knip and readable here.
            prompts: {
                openHomeworldInfoDialog,
                openCyberneticsInstallDialog,
                openMedicaeMechadendriteDialog,
                openMutantBackgroundDialog,
                openServicesDialog,
                openDaemonhostBindingDialog,
                openDisorderRollDialog,
                openFearTestDialog,
                openMutationRollDialog,
                openWarpTravelDialog,
                promptDaemonWeaponAttributes,
                openSisterOfBattleDialog,
            },
            // Compendium browser
            openCompendiumBrowser: async (options: Record<string, unknown> = {}) => Promise.resolve(RTCompendiumBrowser.open(options)),
            // Cogitator terminal — browse a curated set of record Items as cross-linked, permission-gated pages
            openCogitator: async (options: CogitatorTerminalOptions = {}) => Promise.resolve(CogitatorTerminal.open(options)),
            // Cogitator console — a terminal tile's programmed menu (scene mechanisms)
            openCogitatorConsole: async (sceneId: string, tileId: string) => Promise.resolve(CogitatorConsole.open(sceneId, tileId)),
            // Character creation
            OriginPathBuilder: characterCreation.OriginPathBuilder,
            openOriginPathBuilder: async (actor: WH40KBaseActor, options: Record<string, unknown> = {}) =>
                Promise.resolve(characterCreation.OriginPathBuilder.show(actor, options)),
            // NPC utilities
            npc: npcApplications,
            applications: npcApplications,
            ThreatCalculator: npcApplications.ThreatCalculator,
            quickCreateNPC: async (config: unknown) =>
                npcApplications.NPCQuickCreateDialog.create(config as Parameters<typeof npcApplications.NPCQuickCreateDialog.create>[0]),
            batchCreateNPCs: async (config: unknown) =>
                npcApplications.BatchCreateDialog.open(config as Parameters<typeof npcApplications.BatchCreateDialog.open>[0]),
            openEncounterBuilder: async () => Promise.resolve(npcApplications.EncounterBuilder.show()),
            exportStatBlock: async (actor: WH40KBaseActor, format: unknown) =>
                npcApplications.StatBlockExporter.quickExport(actor, format as 'text' | 'json' | undefined),
            importStatBlock: async (input: unknown) => npcApplications.StatBlockParser.open(input),
            openTemplateSelector: async (options: Record<string, unknown> = {}) => npcApplications.TemplateSelector.open(options),
            // Phase 7: QoL Features
            DifficultyCalculatorDialog: npcApplications.DifficultyCalculatorDialog,
            calculateDifficulty: async (actor: WH40KBaseActor) => Promise.resolve(npcApplications.DifficultyCalculatorDialog.show(actor as never)),
            CombatPresetDialog: npcApplications.CombatPresetDialog,
            savePreset: async (actor: WH40KBaseActor) => Promise.resolve(npcApplications.CombatPresetDialog.savePreset(actor as never)),
            loadPreset: async (actor: WH40KBaseActor) => Promise.resolve(npcApplications.CombatPresetDialog.loadPreset(actor as never)),
            openPresetLibrary: async () => Promise.resolve(npcApplications.CombatPresetDialog.showLibrary()),
            // Campaign event graph (#33). Published so the documented
            // `game.wh40k.EventTracker.open()` macro resolves, and so the
            // kanka-foundry plugin can consume the ONE loaded copy instead of
            // carrying its own transport (it read the over-cap Kanka attribute).
            EventTracker: EventTracker,
            // Dice/Roll classes
            dice: dice,
            BasicRollWH40K: dice.BasicRollWH40K,
            D100Roll: dice.D100Roll,
            // `tooltips` is set last in ready(); until then it is absent, which is how
            // the system signals it has finished loading (e2e join waits for it).
        };
        /* eslint-enable no-restricted-syntax */

        //CONFIG.debug.hooks = true;

        // Add custom constants for configuration.
        // eslint-disable-next-line no-restricted-syntax -- boundary: WH40K config cast to internal system config type; no fvtt-types schema available
        CONFIG.wh40k = WH40K as unknown as WH40KSystemConfig;
        CONFIG.Combat.initiative = { formula: '@initiative.base + @initiative.bonus', decimals: 0 };

        // Replace Foundry's generic default status list with THIS system's
        // conditions (#495). Core's `dead` marker is kept (it backs DEFEATED and the
        // #477 death-loot hook); the condition rows come from the condition packs,
        // whose index loads at `ready` (`loadConditionCatalog`), so until then the
        // list holds `dead` only. Mutated in place — see registerConditionStatusEffects.
        captureCoreDeadStatus(CONFIG.statusEffects);
        registerConditionStatusEffects(CONFIG.statusEffects, inferActiveGameLine());
        // Bind core's DEFEATED special status to the registry's `dead` id, so the
        // token defeated overlay and the combat tracker's defeated marker follow
        // the same state the rules engine sees in `actor.statuses` (#495).
        CONFIG.specialStatusEffects.DEFEATED = DEAD_STATUS_ID;

        // Define custom Document classes
        CONFIG.Actor.documentClass = WH40KActorProxy;
        // Per (system, kind) document class registrations. The generic proxy
        // dispatches to the right concrete class based on the actor's `type`.
        // eslint-disable-next-line no-restricted-syntax -- boundary: CONFIG.Actor documentClasses is a system extension not in fvtt-types
        (CONFIG.Actor as Record<string, unknown>)['documentClasses'] = {
            // #308: the per-(system,kind) concrete document subclasses were empty
            // (`extends <Kind>DocBase {}`); WH40KActorProxy dispatches by the `type`
            // string, so every key points straight at its kind-base. Keys + order are
            // preserved byte-for-byte (the legacy/generic fallbacks below are load-bearing).
            'dh2-character': documents.CharacterDocBase,
            'dh2-npc': documents.NPCDocBase,
            'dh2-terracraft': documents.VehicleDocBase,
            'dh2-aircraft': documents.VehicleDocBase,
            'dh1-character': documents.CharacterDocBase,
            'dh1-npc': documents.NPCDocBase,
            'dh1-terracraft': documents.VehicleDocBase,
            'rt-character': documents.CharacterDocBase,
            'rt-npc': documents.NPCDocBase,
            'rt-terracraft': documents.VehicleDocBase,
            'rt-aircraft': documents.VehicleDocBase,
            'rt-voidcraft': documents.VoidcraftDocBase,
            'bc-character': documents.CharacterDocBase,
            'bc-npc': documents.NPCDocBase,
            'bc-terracraft': documents.VehicleDocBase,
            'ow-character': documents.CharacterDocBase,
            'ow-npc': documents.NPCDocBase,
            'ow-terracraft': documents.VehicleDocBase,
            'ow-aircraft': documents.VehicleDocBase,
            'dw-character': documents.CharacterDocBase,
            'dw-npc': documents.NPCDocBase,
            'dw-terracraft': documents.VehicleDocBase,
            'dw-aircraft': documents.VehicleDocBase,
            'im-character': documents.CharacterDocBase,
            'im-npc': documents.NPCDocBase,
            'im-terracraft': documents.VehicleDocBase,
            // Legacy-type + generic fallbacks — kept so pre-craft-rename world
            // actors still load until the ready-hook migration retypes them.
            'character': documents.CharacterDocBase,
            'npc': documents.NPCDocBase,
            'dh2-vehicle': documents.VehicleDocBase,
            'dh1-vehicle': documents.VehicleDocBase,
            'rt-vehicle': documents.VehicleDocBase,
            'rt-starship': documents.VoidcraftDocBase,
            'bc-vehicle': documents.VehicleDocBase,
            'ow-vehicle': documents.VehicleDocBase,
            'dw-vehicle': documents.VehicleDocBase,
            'im-vehicle': documents.VehicleDocBase,
            'vehicle': documents.VehicleDocBase,
            'terracraft': documents.VehicleDocBase,
            'aircraft': documents.VehicleDocBase,
            'starship': documents.VoidcraftDocBase,
            'voidcraft': documents.VoidcraftDocBase,
            // Loot piles are minimal inventory actors with no kind-specific document
            // behaviour — map to the base (matches the proxy's unmapped-type fallback,
            // now explicit so the type is a registered concrete class like every other).
            'loot': documents.WH40KBaseActor,
        };
        CONFIG.Item.documentClass = WH40KItem;
        CONFIG.ActiveEffect.documentClass = documents.WH40KActiveEffect;
        CONFIG.ChatMessage.documentClass = documents.ChatMessageWH40K;
        // Resolves each combatant's initiative formula from its actor's DataModel,
        // falling back to CONFIG.Combat.initiative above (#196).
        CONFIG.Combatant.documentClass = documents.WH40KCombatant;

        // Areas as V14 Regions (#758): the behaviour that gives tokens inside a condition.
        registerAreaRegionBehavior();

        // Token document and movement
        CONFIG.Token.documentClass = documents.TokenDocumentWH40K;
        CONFIG.Token.rulerClass = TokenRulerWH40K;

        // Register custom Roll classes for serialization/deserialization
        CONFIG.Dice.rolls.push(dice.BasicRollWH40K, dice.D100Roll, dice.RequestedTestRoll);
        // The `ke` (keep extreme) die modifier Emphasis tests roll with.
        registerKeepExtremeModifier();

        // Register data models for actors — one per (system, kind) type.
        // DataModels handle schema validation and data preparation.
        CONFIG.Actor.dataModels = {
            'dh2-character': dataModels.DH2CharacterData,
            'dh2-npc': dataModels.DH2NPCData,
            'dh2-terracraft': dataModels.DH2TerracraftData,
            'dh2-aircraft': dataModels.DH2AircraftData,
            'dh1-character': dataModels.DH1CharacterData,
            'dh1-npc': dataModels.DH1NPCData,
            'dh1-terracraft': dataModels.DH1TerracraftData,
            'rt-character': dataModels.RTCharacterData,
            'rt-npc': dataModels.RTNPCData,
            'rt-terracraft': dataModels.RTTerracraftData,
            'rt-aircraft': dataModels.RTAircraftData,
            'rt-voidcraft': dataModels.RTVoidcraftData,
            'bc-character': dataModels.BCCharacterData,
            'bc-npc': dataModels.BCNPCData,
            'bc-terracraft': dataModels.BCTerracraftData,
            'ow-character': dataModels.OWCharacterData,
            'ow-npc': dataModels.OWNPCData,
            'ow-terracraft': dataModels.OWTerracraftData,
            'ow-aircraft': dataModels.OWAircraftData,
            'dw-character': dataModels.DWCharacterData,
            'dw-npc': dataModels.DWNPCData,
            'dw-terracraft': dataModels.DWTerracraftData,
            'dw-aircraft': dataModels.DWAircraftData,
            'im-character': dataModels.IMCharacterData,
            'im-npc': dataModels.IMNPCData,
            'im-terracraft': dataModels.IMTerracraftData,
            // Legacy-type data-model fallbacks (same reasoning as documentClasses).
            'character': dataModels.DH2CharacterData,
            'npc': dataModels.DH2NPCData,
            'dh2-vehicle': dataModels.DH2TerracraftData,
            'dh1-vehicle': dataModels.DH1TerracraftData,
            'rt-vehicle': dataModels.RTTerracraftData,
            'rt-starship': dataModels.RTVoidcraftData,
            'bc-vehicle': dataModels.BCTerracraftData,
            'ow-vehicle': dataModels.OWTerracraftData,
            'dw-vehicle': dataModels.DWTerracraftData,
            'im-vehicle': dataModels.IMTerracraftData,
            'vehicle': dataModels.DH2TerracraftData,
            'terracraft': dataModels.TerracraftData,
            'aircraft': dataModels.AircraftData,
            'watercraft': dataModels.WatercraftData,
            'starship': dataModels.RTVoidcraftData,
            'voidcraft': dataModels.VoidcraftData,
            // Content-agnostic loot pile — one homologated type for all lines.
            // No concrete document class: the actor proxy falls back to
            // WH40KBaseActor, which is all a pile of embedded items needs.
            'loot': dataModels.LootData,
        };

        // Register Item data models
        // DataModels handle schema validation, migration, and data preparation
        CONFIG.Item.dataModels = {
            // Equipment
            weapon: dataModels.WeaponData,
            armour: dataModels.ArmourData,
            ammunition: dataModels.AmmunitionData,
            gear: dataModels.GearData,
            consumable: dataModels.GearData,
            tool: dataModels.GearData,
            drug: dataModels.GearData,
            cybernetic: dataModels.CyberneticData,
            forceField: dataModels.ForceFieldData,
            backpack: dataModels.BackpackData,
            storageLocation: dataModels.StorageLocationData,
            location: dataModels.LocationData,
            // Character Features
            talent: dataModels.TalentData,
            trait: dataModels.TraitData,
            skill: dataModels.SkillData,
            originPath: dataModels.OriginPathData,
            aptitude: dataModels.AptitudeData,
            peer: dataModels.PeerEnemyData,
            enemy: dataModels.PeerEnemyData,
            condition: dataModels.ConditionData,
            oath: dataModels.OathData,
            // Powers
            psychicPower: dataModels.PsychicPowerData,
            navigatorPower: dataModels.NavigatorPowerData,
            ritual: dataModels.RitualData,
            // Ship & Vehicle
            shipComponent: dataModels.ShipComponentData,
            shipWeapon: dataModels.ShipWeaponData,
            shipUpgrade: dataModels.ShipUpgradeData,
            shipRole: dataModels.ShipRoleData,
            order: dataModels.OrderData,
            vehicleTrait: dataModels.VehicleTraitData,
            vehicleUpgrade: dataModels.VehicleUpgradeData,
            // Modifications & Qualities
            weaponModification: dataModels.WeaponModificationData,
            armourModification: dataModels.ArmourModificationData,
            weaponQuality: dataModels.WeaponQualityData,
            attackSpecial: dataModels.AttackSpecialData,
            // Misc
            miscellaneous: dataModels.GearData,
            specialAbility: dataModels.SpecialAbilityData,
            criticalInjury: dataModels.CriticalInjuryData,
            darkPact: dataModels.DarkPactData,
            medal: dataModels.MedalData,
            mutation: dataModels.MutationData,
            malignancy: dataModels.MalignancyData,
            mentalDisorder: dataModels.MentalDisorderData,
            journalEntry: dataModels.JournalEntryItemData,
            endeavour: dataModels.EndeavourData,
            lead: dataModels.LeadData,
            // NPC Templates
            npcTemplate: dataModels.NPCTemplateData,
        };

        // Register sheet application classes
        // V2 Sheets use DocumentSheetConfig API
        const DocumentSheetConfig = foundry.applications.apps.DocumentSheetConfig;

        // Unregister both core actor sheet generations so "Default Sheet"
        // never appears alongside the system's type-bound sheets.
        DocumentSheetConfig.unregisterSheet(Actor, 'core', foundry.appv1.sheets.ActorSheet);
        // eslint-disable-next-line no-restricted-syntax -- boundary: foundry.applications.sheets is not fully typed; ActorSheetV2 may not exist in all V14 builds
        const actorSheetV2 = (foundry.applications.sheets as Record<string, unknown>)['ActorSheetV2'];
        if (actorSheetV2 !== undefined) {
            DocumentSheetConfig.unregisterSheet(Actor, 'core', actorSheetV2 as Parameters<typeof DocumentSheetConfig.unregisterSheet>[2]);
        }

        // Per-type sheet registration, table-driven (#308): actor-sheet-registry.ts.
        for (const { sheet, types, label } of ACTOR_SHEETS) {
            DocumentSheetConfig.registerSheet(Actor, SYSTEM_ID, sheet, { types: [...types], makeDefault: true, label });
        }

        // Unregister core V1 item sheet and register V2 item sheets
        DocumentSheetConfig.unregisterSheet(Item, 'core', foundry.appv1.sheets.ItemSheet);

        for (const { sheet, types, label } of ITEM_SHEETS) {
            DocumentSheetConfig.registerSheet(Item, SYSTEM_ID, sheet, { ...(types !== undefined ? { types } : {}), makeDefault: true, label });
        }

        WH40KSettings.registerSettings();
        EventTracker.registerSettings();
        // Templates need no loading: the bundle registered every one before init (#708).

        // Register movement actions and Token HUD hooks (after settings are available)
        documents.TokenDocumentWH40K.registerMovementActions();
        documents.TokenDocumentWH40K.registerHUDListeners();
        // eslint-disable-next-line no-restricted-syntax -- boundary: costAggregator callback signature is untyped in fvtt-types; unknown[] is the correct boundary type
        CONFIG.Token.movement.costAggregator = (results: unknown[], _distance: unknown, _segment: unknown) => {
            return Math.max(...results.map((i) => (i as { cost: number }).cost));
        };
    }

    /**
     * Join the canonical compendium body onto every world actor's LEAN items,
     * IN MEMORY (updateSource + reset; no database write — stored records stay
     * lean, so there is nothing on disk for a reload to clobber). Replaces the
     * deleted boot-time DB resync, whose updateEmbeddedDocuments write reconciled
     * the canonical body over the stored record on every GM ready and, when a
     * client ran stale JS, clobbered per-actor fields (talent/power XP cost) back
     * to the compendium's zero. Runs on every client (the join is per-client and
     * non-persisting); gated only by the `resyncOnReady` toggle.
     *
     * Kept as its own method so `ready()` calls it as a plain awaited function
     * (no inline `game` read wrapping the await) — that read-then-await pattern
     * spuriously trips `require-atomic-updates` on the later `game.wh40k.*` writes.
     */
    static async hydrateWorldActorsOnReady(): Promise<void> {
        if (!WH40KSettings.isResyncOnReadyEnabled()) return;
        // Every document the joins read is fetched first, one request per pack (#746).
        await prefetchActorJoins(game.actors.contents);
        await Promise.all(
            game.actors.contents.map(async (actor) => {
                // One actor's failed join is logged, never allowed to abort `ready`.
                try {
                    await hydrateActorInMemory(actor);
                } catch (err) {
                    console.error(`hydrateWorldActorsOnReady: ${actor.name} failed to hydrate`, err);
                }
            }),
        );
    }

    /**
     * Load the condition catalog from the condition packs' index and register the
     * token-HUD status rows from it (Direction #7). Runs at `ready` because pack
     * indices load asynchronously; the HUD only renders on user interaction after
     * the canvas is ready, by which point the rows are in place.
     */
    static async loadConditionStatusEffects(): Promise<void> {
        await loadConditionCatalog(game.packs);
        registerConditionStatusEffects(CONFIG.statusEffects, inferActiveGameLine());
        // The canvas drew before the catalog loaded, so its tokens' status visuals
        // (#595) could not resolve until now.
        refreshAllStatusVisuals();
    }

    static async ready(): Promise<void> {
        // Register the guided tour first — it is synchronous and independent of
        // the world-data steps below, so registering it up front guarantees it
        // lands even if a later await throws on a minimal/seed world.
        game.tours.register(SYSTEM_ID, 'main-tour', new DHTourMain());
        registerGMProxy();
        registerPartyRollSocket();
        registerDeathRevive();
        registerFatigueIconSync();
        registerItemLightSync();
        registerAttackCueSocket();
        registerAreaRegionSocket();
        // Door passes and cogitator commands a player asks the GM to make.
        registerMechanismSocket();
        registerAuspexScanSocket();
        // Leaving melee pauses the move for the foes' free attacks (#770).
        registerLeaveMelee();

        await checkAndMigrateWorld();
        // The join of every actor's owned items is the longest of the world reads, and only
        // the origin pass needs it, so it runs beside the pack readers and the UI (#746).
        const joined = HooksManager.hydrateWorldActorsOnReady();
        // The pack readers are independent, so they run together (#706). Each reads
        // pack indexes, never whole documents, through one shared request per pack
        // (utils/pack-index.ts); the name cache reads the indexes sent with the world.
        const indexed = Promise.all([
            uuidNameCache.build(),
            HooksManager.loadConditionStatusEffects(),
            buildWeaponQualityPayloadIndex(),
            buildSkillPackIndex(),
            buildCareerAdvancementIndex(),
        ]);
        // Reapplying origins only adjusts stored resources, so the GM's tools and the
        // world-time widget don't wait for it (#750); ready() still ends after it.
        const reconcile = HooksManager.reconcileOriginGrantsReporting(Promise.all([joined, indexed]));
        await indexed;
        // #33: the campaign event graph now lives in a GM-only JournalEntry in the
        // world (it used to be fetched from `systems/wh40k-rpg/events.json`, which
        // Foundry serves to every authenticated client). Its ownership hides it from
        // players in the interface; their clients still receive the document.
        await EventTracker.loadGraph();
        // #592: imported Adventures carry their own event graphs; reload when one is imported.
        EventTracker.watchAdventureImports();
        // #591: resolve tracker events from game state (item, death, status, scene and
        // chained-event triggers authored on the graph). Acts only on the active GM.
        registerEventCompletionHooks();
        // #496: spawn the Inquisition Armoury when a DH2 campaign runs in
        // homebrew requisition mode. Idempotent and GM-only; a no-op elsewhere.
        await ensureInquisitionArmoury();

        // Initialize rich tooltip system. Capture game.wh40k after the awaits above
        // so the assignment target is the current namespace, not a pre-await read.
        const tooltips = new TooltipsWH40K();
        const wh40k = game.wh40k;
        wh40k.tooltips = tooltips;
        await tooltips.initialize();

        if (!WH40KSettings.isActiveEffectsDuringCombatEnabled()) {
            DHCombatActionManager.disableHooks();
        }

        WorldTimeWidget.show();
        await reconcile;
    }

    /**
     * Link origins stored by name, then reconcile every origin's grants, once the owned items
     * are joined and the pack indexes read. A failure is logged rather than left unhandled
     * while ready() goes on.
     */
    static async reconcileOriginGrantsReporting(worldRead: Promise<object>): Promise<void> {
        try {
            await worldRead;
            await backfillOriginPathUuids();
            await reconcileWorldOriginGrants();
        } catch (error) {
            console.error(`${SYSTEM_ID} | origin-grant reconcile failed`, error);
        }
        Hooks.callAll(ORIGINS_RECONCILED_HOOK);
    }

    /* eslint-disable no-restricted-syntax -- boundary: hotbarDrop payload is an untyped Record from Foundry; _bar is unknown per hook contract */
    static hotbarDrop(_bar: unknown, data: Record<string, unknown>, slot: number): boolean {
        /* eslint-enable no-restricted-syntax */
        game.wh40k.log('Hotbar Drop:', data);
        const type = data['type'];
        if (type === 'characteristic') {
            void createCharacteristicMacro(data, slot);
            return false;
        }
        if (type === 'item' || type === 'Item') {
            void createItemMacro(data, slot);
            return false;
        }
        if (type === 'skill') {
            void createSkillMacro(data, slot);
            return false;
        }
        return true;
    }

    // eslint-disable-next-line @typescript-eslint/no-deprecated, no-restricted-syntax -- boundary: CompendiumDirectory is the V14 hook global; Record<string, unknown> is the Foundry hook payload; migration tracked separately
    static renderCompendiumDirectory(_app: CompendiumDirectory, html: JQuery, _data: Record<string, unknown>): void {
        const rawRoot = html[0] as HTMLElement | undefined;
        // eslint-disable-next-line no-restricted-syntax -- boundary: html may be a JQuery or HTMLElement; cast through unknown is necessary for V13/V14 compat
        const root: HTMLElement | null = rawRoot instanceof HTMLElement ? rawRoot : (html as unknown as HTMLElement | null);
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- third-party @types annotation flags HTMLElement.querySelector as deprecated; the DOM method itself is not
        if (root === null || typeof root.querySelector !== 'function') return;
        const header = root.querySelector('.directory-header');
        if (header === null) return;

        if (header.querySelector('.wh40k-compendium-browser-btn') !== null) return;

        const browserBtn = document.createElement('button');
        browserBtn.type = 'button';
        browserBtn.className =
            'wh40k-compendium-browser-btn tw-bg-gradient-to-br tw-from-[var(--wh40k-gold-dark)] tw-to-[var(--wh40k-gold)] tw-border tw-border-solid tw-border-[var(--wh40k-gold)] tw-rounded tw-text-[var(--wh40k-sheet-bg)] tw-text-xs tw-font-semibold tw-px-2 tw-py-1 tw-cursor-pointer tw-mr-1';
        browserBtn.title = game.i18n.localize('WH40K.CompendiumBrowser.OpenTooltip');
        browserBtn.innerHTML = `<i class="fas fa-search tw-mr-1"></i> ${game.i18n.localize('WH40K.CompendiumBrowser.Button')}`;

        browserBtn.addEventListener('click', (event) => {
            event.preventDefault();
            void RTCompendiumBrowser.open();
        });

        const actions = header.querySelector('.header-actions');
        if (actions !== null) actions.prepend(browserBtn);
    }
}
