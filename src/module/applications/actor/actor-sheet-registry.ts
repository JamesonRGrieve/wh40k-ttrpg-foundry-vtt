/**
 * The actor sheet each actor type opens, registered on `init` by hooks-manager
 * (table-driven, #308). Each type gets exactly one default sheet; the table keeps
 * the original registration order and the legacy-type aliases.
 *
 * A table, not inline calls, so a test can check that every registered actor type
 * has a sheet (under V14 the registered sheets reach `CONFIG.Actor.sheetClasses`
 * only once the game is set up). A type with a data model but no sheet here opens
 * on Foundry's bare fallback (name only, no fields).
 */
import { legacyTypesReplacedBy } from '../../documents/legacy-actor-types.ts';
import CraftActorSheet from './craft-sheet.ts';
import {
    BlackCrusadeCraftSheet,
    BlackCrusadeNPCSheet,
    BlackCrusadePlayerSheet,
    DarkHeresy1CraftSheet,
    DarkHeresy1NPCSheet,
    DarkHeresy1PlayerSheet,
    DarkHeresy2CraftSheet,
    DarkHeresy2NPCSheet,
    DarkHeresy2PlayerSheet,
    DeathwatchCraftSheet,
    DeathwatchNPCSheet,
    DeathwatchPlayerSheet,
    ImperiumMaledictumCraftSheet,
    ImperiumMaledictumNPCSheet,
    ImperiumMaledictumPlayerSheet,
    OnlyWarCraftSheet,
    OnlyWarNPCSheet,
    OnlyWarPlayerSheet,
    RogueTraderCraftSheet,
    RogueTraderNPCSheet,
    RogueTraderPlayerSheet,
    RogueTraderVoidcraftSheet,
} from './game-system-sheets.ts';
import LootActorSheet from './loot-sheet.ts';
import VoidcraftActorSheet from './voidcraft-sheet.ts';

/** One registration: the sheet, the actor types it is the default for, and its label key. */
export interface ActorSheetRegistration {
    readonly sheet: Parameters<typeof foundry.applications.apps.DocumentSheetConfig.registerSheet>[2];
    readonly types: readonly string[];
    readonly label: string;
}

export const ACTOR_SHEETS: readonly ActorSheetRegistration[] = [
    // Per-system default PC sheets. `character` is the legacy / generic type, with
    // dh2-character's data model.
    { sheet: DarkHeresy2PlayerSheet, types: ['dh2-character', 'character'], label: 'WH40K.Sheet.DarkHeresy2' },
    { sheet: DarkHeresy1PlayerSheet, types: ['dh1-character'], label: 'WH40K.Sheet.DarkHeresy1' },
    { sheet: RogueTraderPlayerSheet, types: ['rt-character'], label: 'WH40K.Sheet.RogueTrader' },
    { sheet: BlackCrusadePlayerSheet, types: ['bc-character'], label: 'WH40K.Sheet.BlackCrusade' },
    { sheet: OnlyWarPlayerSheet, types: ['ow-character'], label: 'WH40K.Sheet.OnlyWar' },
    { sheet: DeathwatchPlayerSheet, types: ['dw-character'], label: 'WH40K.Sheet.Deathwatch' },
    { sheet: ImperiumMaledictumPlayerSheet, types: ['im-character'], label: 'WH40K.Sheet.ImperiumMaledictum' },
    // Per-system default NPC sheets; `npc` likewise has dh2-npc's data model.
    { sheet: DarkHeresy2NPCSheet, types: ['dh2-npc', 'npc'], label: 'WH40K.Sheet.DarkHeresy2NPC' },
    { sheet: DarkHeresy1NPCSheet, types: ['dh1-npc'], label: 'WH40K.Sheet.DarkHeresy1NPC' },
    { sheet: RogueTraderNPCSheet, types: ['rt-npc'], label: 'WH40K.Sheet.RogueTraderNPC' },
    { sheet: BlackCrusadeNPCSheet, types: ['bc-npc'], label: 'WH40K.Sheet.BlackCrusadeNPC' },
    { sheet: OnlyWarNPCSheet, types: ['ow-npc'], label: 'WH40K.Sheet.OnlyWarNPC' },
    { sheet: DeathwatchNPCSheet, types: ['dw-npc'], label: 'WH40K.Sheet.DeathwatchNPC' },
    { sheet: ImperiumMaledictumNPCSheet, types: ['im-npc'], label: 'WH40K.Sheet.ImperiumMaledictumNPC' },
    // Per-system default craft sheets, each also covering its legacy `{line}-vehicle`
    // type so pre-rename world actors keep rendering. `vehicle` has dh2-terracraft's
    // data model.
    { sheet: DarkHeresy2CraftSheet, types: ['dh2-terracraft', 'dh2-aircraft', 'dh2-vehicle', 'vehicle'], label: 'WH40K.Sheet.DarkHeresy2Vehicle' },
    { sheet: DarkHeresy1CraftSheet, types: ['dh1-terracraft', 'dh1-vehicle'], label: 'WH40K.Sheet.DarkHeresy1Vehicle' },
    { sheet: RogueTraderCraftSheet, types: ['rt-terracraft', 'rt-aircraft', 'rt-vehicle'], label: 'WH40K.Sheet.RogueTraderVehicle' },
    { sheet: BlackCrusadeCraftSheet, types: ['bc-terracraft', 'bc-vehicle'], label: 'WH40K.Sheet.BlackCrusadeVehicle' },
    { sheet: OnlyWarCraftSheet, types: ['ow-terracraft', 'ow-aircraft', 'ow-vehicle'], label: 'WH40K.Sheet.OnlyWarVehicle' },
    { sheet: DeathwatchCraftSheet, types: ['dw-terracraft', 'dw-aircraft', 'dw-vehicle'], label: 'WH40K.Sheet.DeathwatchVehicle' },
    { sheet: ImperiumMaledictumCraftSheet, types: ['im-terracraft', 'im-vehicle'], label: 'WH40K.Sheet.ImperiumMaledictumVehicle' },
    // Voidcraft (RT only for now), also covering the legacy types it replaced and
    // `starship`, which have its data model.
    {
        sheet: RogueTraderVoidcraftSheet,
        types: ['rt-voidcraft', ...legacyTypesReplacedBy('rt-voidcraft'), 'starship'],
        label: 'WH40K.Sheet.RogueTraderStarship',
    },
    // The generic craft and voidcraft types, made without a line: the base sheets,
    // which read the line from the actor's own gameSystem.
    { sheet: CraftActorSheet, types: ['terracraft', 'aircraft', 'watercraft'], label: 'WH40K.Sheet.Craft' },
    { sheet: VoidcraftActorSheet, types: ['voidcraft'], label: 'WH40K.Sheet.Voidcraft' },
    // Loot pile (content-agnostic, all systems).
    { sheet: LootActorSheet, types: ['loot'], label: 'WH40K.Sheet.Loot' },
];
