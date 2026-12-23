/**
 * The schema-row layouts of the actor sheets (#735, #736): the stored fields
 * each sheet's own templates lack, edited through the shared rows
 * (`templates/item/partial/schema-sections.hbs`). A path an actor's schema does
 * not have is skipped, so one NPC layout serves every line, the Imperium
 * Maledictum NPC's own fields included.
 */
import type { SchemaSheetLayout, SchemaSheetSection } from '../item/schema-sheet-layout.ts';

/**
 * Every actor's token: its footprint in grid squares, and its portrait variants with
 * the circular bust each one is masked to (`tokenFrame`, centre and zoom as fractions).
 */
const TOKEN_SECTION: SchemaSheetSection = {
    key: 'token',
    icon: 'fa-chess-pawn',
    labelPrefix: 'WH40K.ActorFields.Token',
    paths: [
        'footprint.length',
        'footprint.width',
        'portraits.variants[].img',
        'portraits.variants[].tokenFrame.cx',
        'portraits.variants[].tokenFrame.cy',
        'portraits.variants[].tokenFrame.zoom',
    ],
};

/** The nine profile characteristics an animate craft (a Dreadnought, a daemon-engine) may carry. */
const CRAFT_PROFILE_KEYS = [
    'weaponSkill',
    'ballisticSkill',
    'strength',
    'toughness',
    'agility',
    'intelligence',
    'perception',
    'willpower',
    'fellowship',
] as const;

/** A craft's and a voidcraft's shared classification: availability, sub-faction, size wording, the lines it shows in, and its weapon hardpoints. */
const CRAFT_CLASS_PATHS = [
    'availability',
    'subfaction',
    'sizeDescriptor',
    'gameSystems[]',
    'hardpoints[].id',
    'hardpoints[].label',
    'hardpoints[].capacity',
    'hardpoints[].accepts[]',
] as const;

/**
 * A character's elective aptitudes (the swaps for doubled origin aptitudes,
 * #381) and its mutations note (#738). The Origin Path Builder writes the
 * electives; the sheet lets a GM correct them.
 */
export const CHARACTER_EXTRA_LAYOUT: SchemaSheetLayout = {
    type: 'character',
    labelPrefix: 'WH40K.ActorFields.Character',
    sections: [
        { key: 'record', icon: 'fa-dna', paths: ['rankOverride', 'aptitudes[]', 'electiveAptitudes[]', 'mutations', 'skills{skills}.notes'] },
        {
            key: 'condition',
            icon: 'fa-heart-pulse',
            paths: ['fatigue.max', 'initiative.characteristic', 'initiative.base', 'subtlety.value', 'subtlety.max', 'hands', 'psy.defaultPR', 'psy.cost'],
        },
        // The regiment's chosen Standard Kit, which nothing else writes.
        { key: 'regiment', icon: 'fa-flag', gameSystems: ['ow'], paths: ['regimentKit[].id', 'regimentKit[].cost'] },
        // The colony's kind; the growth dialog keeps its characteristics and last tick.
        {
            key: 'colony',
            icon: 'fa-city',
            gameSystems: ['rt'],
            paths: ['rogueTrader.colony.type'],
            choiceLabels: { 'rogueTrader.colony.type': 'WH40K.RT.Colony.Type' },
        },
        TOKEN_SECTION,
    ],
};

export const NPC_EXTRA_LAYOUT: SchemaSheetLayout = {
    type: 'npc',
    labelPrefix: 'WH40K.ActorFields.Npc',
    sections: [
        { key: 'personality', icon: 'fa-theater-masks', paths: ['personality.demeanor', 'personality.goals', 'personality.fears', 'personality.quirks'] },
        {
            key: 'imperiumMaledictum',
            icon: 'fa-skull',
            paths: [
                'species',
                'encounter',
                'speed',
                'resolve.value',
                'resolve.max',
                'criticalWounds.value',
                'criticalWounds.max',
                'possessions',
                'attacks[].name',
                'attacks[].skill',
                'attacks[].damage',
                'attacks[].range',
                'attacks[].traits',
            ],
        },
        {
            key: 'customStats',
            icon: 'fa-sliders-h',
            paths: [
                'customStats.enabled',
                'customStats.characteristics{characteristics}',
                'customStats.skills{trainedSkills}',
                'customStats.combat.initiative',
                'customStats.combat.dodge',
                'customStats.combat.parry',
                'customStats.wounds',
                'customStats.movement',
            ],
            choiceLabels: { 'customStats.characteristics': 'WH40K.Characteristic' },
        },
        {
            key: 'npc',
            icon: 'fa-user-secret',
            paths: ['isReinforcement', 'primaryUse', 'movementManual', 'template', 'specialAbilities', 'description', 'aptitudes[]'],
        },
        {
            key: 'reinforcement',
            icon: 'fa-people-arrows',
            paths: [
                'reinforcement.influenceCost',
                'reinforcement.influenceMinimum',
                'reinforcement.caller.skill',
                'reinforcement.caller.specialization',
                'reinforcement.caller.rank',
                'reinforcement.caller.corruption',
                'reinforcement.peerDiscount.peer',
                'reinforcement.peerDiscount.amount',
            ],
        },
        {
            key: 'disposition',
            icon: 'fa-comments',
            paths: ['charm', 'command', 'deceive', 'inquiry', 'intimidate', 'scrutiny'].flatMap((skill) =>
                ['basis', 'effect', 'modifier'].map((part) => `disposition.personality.skills.${skill}.${part}`),
            ),
        },
        {
            key: 'combat',
            icon: 'fa-crosshairs',
            paths: [
                'initiative.characteristic',
                'initiative.base',
                'horde.sizeKeyword',
                'horde.tierDescriptor',
                'horde.traits[]',
                'weapons.simple[].name',
                'weapons.simple[].class',
                'weapons.simple[].range',
                'weapons.simple[].rof',
                'weapons.simple[].damage',
                'weapons.simple[].pen',
                'weapons.simple[].clip',
                'weapons.simple[].reload',
                'weapons.simple[].special',
                'equipment[].name',
                'equipment[].quantity',
            ],
            choiceLabels: { 'weapons.simple.class': 'WH40K.WeaponClass' },
        },
        TOKEN_SECTION,
    ],
};

export const CRAFT_EXTRA_LAYOUT: SchemaSheetLayout = {
    type: 'terracraft',
    labelPrefix: 'WH40K.ActorFields.Craft',
    sections: [
        {
            key: 'craft',
            icon: 'fa-truck',
            paths: [
                'vehicleClass',
                'type',
                'traitsText',
                ...CRAFT_CLASS_PATHS,
                'integrity.max',
                'draught',
                'speed.band',
                'speed.notes',
                'armour.front.descriptor',
                'armour.side.descriptor',
                'armour.rear.descriptor',
            ],
            choiceLabels: { vehicleClass: 'WH40K.VehicleClass', type: 'WH40K.VehicleType' },
        },
        {
            // Where each profile characteristic comes from: the chassis, the crewing pilot, or not applicable (a Dreadnought's Toughness).
            key: 'profile',
            icon: 'fa-robot',
            paths: CRAFT_PROFILE_KEYS.map((key) => `characteristics.${key}.source`),
            choiceLabels: Object.fromEntries(
                CRAFT_PROFILE_KEYS.map((key) => [`characteristics.${key}.source`, 'WH40K.ActorFields.Craft.CharacteristicSource']),
            ),
        },
        TOKEN_SECTION,
    ],
};

export const VOIDCRAFT_EXTRA_LAYOUT: SchemaSheetLayout = {
    type: 'voidcraft',
    labelPrefix: 'WH40K.ActorFields.Voidcraft',
    sections: [
        {
            key: 'hull',
            icon: 'fa-rocket',
            paths: ['type', 'mass', 'acceleration', 'complement', 'traitsText', 'locomotion', 'specialRules', 'shipPoints.budget', ...CRAFT_CLASS_PATHS],
            choiceLabels: { type: 'WH40K.VehicleType', locomotion: 'WH40K.Vehicle.LocomotionType' },
        },
        { key: 'components', icon: 'fa-cogs', paths: ['components[].slot', 'components[].itemUuid', 'components[].sp'] },
        TOKEN_SECTION,
    ],
};

/** A loot pile's token. */
export const LOOT_EXTRA_LAYOUT: SchemaSheetLayout = {
    type: 'loot',
    labelPrefix: 'WH40K.ActorFields.Loot',
    sections: [TOKEN_SECTION],
};
