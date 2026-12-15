import { WH40K as WH40K_BASE } from '../config.ts';
import { PSYCHIC_SUBTYPE_LABELS } from '../data/item/psychic-subtype.ts';
import { PSYCHIC_ATTACK_LABELS } from './psychic-attack.ts';

type OriginPathStep = {
    key: string;
    label: string;
    choiceGroup: string;
};

type Wh40KUiState = {
    expanded: string[];
    toggleExpanded: (name: string) => void;
};

type Wh40KRulesConfig = {
    ui: Wh40KUiState;
    [key: string]: object | string | number | boolean | null;
};

export const WH40K: Wh40KRulesConfig = {} as Wh40KRulesConfig;

// Merge the comprehensive config from config.mjs
Object.assign(WH40K, WH40K_BASE);

// Origin Path steps for WH40K RPG character creation
WH40K['originPath'] = {
    steps: [
        { key: 'homeWorld', label: 'Home World', choiceGroup: 'origin.home-world' },
        { key: 'birthright', label: 'Birthright', choiceGroup: 'origin.birthright' },
        { key: 'lureOfTheVoid', label: 'Lure of the Void', choiceGroup: 'origin.lure-of-the-void' },
        { key: 'trialsAndTravails', label: 'Trials and Travails', choiceGroup: 'origin.trials-and-travails' },
        { key: 'motivation', label: 'Motivation', choiceGroup: 'origin.motivation' },
        { key: 'career', label: 'Career', choiceGroup: 'origin.career' },
    ] as OriginPathStep[],
};

// Ordered creature size labels (the RAW Size table). Single source of truth for the
// size dropdown (#426): both the standalone `sizes` config entry and the
// `bio.size` map derive from this one definition. Keys run 1..10 in order
// because `sizes` is consumed via `Object.entries` where display order matters
// (the unified-roll-dialog size dropdown).
const SIZE_LABELS: Readonly<Record<number, string>> = {
    1: 'Minuscule (1)',
    2: 'Puny (2)',
    3: 'Scrawny (3)',
    4: 'Average (4)',
    5: 'Hulking (5)',
    6: 'Enormous (6)',
    7: 'Massive (7)',
    8: 'Immense (8)',
    9: 'Monumental (9)',
    10: 'Titanic (10)',
};

WH40K['bio'] = {
    primary: [],
    size: SIZE_LABELS,
};

// Sizes object for the selectOptions helper — the same ordered map as bio.size.
WH40K['sizes'] = SIZE_LABELS;

WH40K['items'] = {
    availability: ['Ubiquitous', 'Abundant', 'Plentiful', 'Common', 'Average', 'Scarce', 'Rare', 'Very Rare', 'Extremely Rare', 'Near Unique', 'Unique'],
    craftsmanship: ['Poor', 'Common', 'Good', 'Best'],
    vehicle_types: ['Walker', 'Wheeled', 'Tracked', 'Skimmer', 'Aircraft', 'Spacecraft'],
};

WH40K['combat'] = {
    las_fire_modes: ['Standard', 'Overcharge', 'Overload'],
    // A power's stored attack type (#813) → its label.
    psychic_attacks: PSYCHIC_ATTACK_LABELS,
    damage_types: ['Energy', 'Impact', 'Rending', 'Explosive'],
    action_speeds: ['N/A', 'Free Action', 'Half Action', 'Full Action', '2 Full Actions', '3 Full Actions', 'Special'],
    psychic_subtypes: PSYCHIC_SUBTYPE_LABELS,
    weapon_class: ['Pistol', 'Basic', 'Heavy', 'Thrown', 'Melee'],
    weapon_type: [
        'Bolt',
        'Flame',
        'Las',
        'Launcher',
        'Low-Tech',
        'Melta',
        'Plasma',
        'Solid Projectile',
        'Exotic',
        'Grenades/Missiles',
        'Explosives',
        'Chain',
        'Force',
        'Power',
        'Shock',
    ],
    armour_type: ['Basic', 'Flak', 'Mesh', 'Carapace', 'Power'],
    characteristics: {
        weaponSkill: 'WS',
        ballisticSkill: 'BS',
        strength: 'S',
        toughness: 'T',
        agility: 'Ag',
        intelligence: 'Int',
        perception: 'Per',
        willpower: 'WP',
        fellowship: 'Fel',
    },
};

// Ship-related configuration
WH40K['ship'] = {
    hullTypes: ['Transport', 'Raider', 'Frigate', 'Light Cruiser', 'Cruiser', 'Grand Cruiser', 'Battleship'],
    componentTypes: ['Essential', 'Supplemental', 'Weapon', 'Hull'],
};

WH40K.ui = {
    toggleExpanded(name: string): void {
        if (WH40K.ui.expanded.includes(name)) {
            const index = WH40K.ui.expanded.indexOf(name);
            if (index > -1) {
                WH40K.ui.expanded.splice(index, 1);
            }
        } else {
            WH40K.ui.expanded.push(name);
        }
    },
    expanded: [],
};
