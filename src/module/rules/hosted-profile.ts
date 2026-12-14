/**
 * @file A creature wearing a host's body (#763).
 *
 * A trait such as Animate Corpse lets its bearer enter a body and fight as it: the
 * host's Strength, Toughness, Agility, size, traits and weapons stand in for its own
 * until it leaves, when its own profile comes back with its wounds healed. What the
 * trait grants (`system.hosting`: the tier taken, the own weapons still usable) is pack
 * data; this module holds only the swap, as plain plans the caller writes.
 */

/** A trait's `system.hosting` block. */
export interface HostingSpec {
    enabled: boolean;
    /** The NPC tier taken while hosted; blank keeps the creature's own. */
    tier: string;
    /** Names of the creature's own weapons it can still use from inside the host. */
    keptItems: string[];
}

/** The characteristics a host lends. */
const HOST_CHARACTERISTICS = ['strength', 'toughness', 'agility'] as const;

/** The stored parts of a characteristic the swap writes. Damage to it is the creature's own, so the host lends none. */
export interface HostCharacteristic {
    base: number;
    advance: number;
    modifier: number;
    unnatural: number;
    damage: number;
}

/** The stored fields the swap replaces, as an actor's source data holds them. */
export interface HostProfile {
    tier: string;
    size: number;
    footprint: { length: number | null; width: number | null };
    movementManual: boolean;
    movement: { half: number; full: number; charge: number; run: number };
    characteristics: Record<(typeof HOST_CHARACTERISTICS)[number], HostCharacteristic>;
}

/** An actor's source data, as far as the swap reads it: a character lacks the NPC-only fields. */
export interface ProfileSource {
    tier?: string;
    size?: number | null;
    footprint?: Partial<HostProfile['footprint']>;
    movementManual?: boolean;
    movement?: Partial<HostProfile['movement']>;
    characteristics?: Partial<Record<string, Partial<HostCharacteristic>>>;
}

/** One owned item, as far as the swap reads it. */
export interface HostItem {
    id: string | null;
    name: string | null;
    type: string;
}

/** What a hosted creature remembers (its `hostedProfile` flag), so leaving restores it. */
export interface HostedState<ItemData extends object> {
    hostName: string;
    profile: HostProfile;
    /** Its own traits and weapons the host's replaced. */
    items: ItemData[];
}

/** The Average size, for a source that stores none. */
const AVERAGE_SIZE = 4;

/** The swappable profile stored on an actor. */
export function profileOf(source: ProfileSource): HostProfile {
    const characteristic = (key: string): HostCharacteristic => {
        const stored = source.characteristics?.[key];
        return {
            base: stored?.base ?? 0,
            advance: stored?.advance ?? 0,
            modifier: stored?.modifier ?? 0,
            unnatural: stored?.unnatural ?? 0,
            damage: stored?.damage ?? 0,
        };
    };
    return {
        tier: source.tier ?? '',
        size: source.size ?? AVERAGE_SIZE,
        footprint: { length: source.footprint?.length ?? null, width: source.footprint?.width ?? null },
        movementManual: source.movementManual ?? false,
        movement: {
            half: source.movement?.half ?? 0,
            full: source.movement?.full ?? 0,
            charge: source.movement?.charge ?? 0,
            run: source.movement?.run ?? 0,
        },
        characteristics: { strength: characteristic('strength'), toughness: characteristic('toughness'), agility: characteristic('agility') },
    };
}

/** The profile the creature fights with inside the host: the host's, at the trait's tier, with no characteristic damage. */
export function hostedProfile(own: HostProfile, host: HostProfile, spec: HostingSpec): HostProfile {
    const lent = { ...host.characteristics };
    for (const key of HOST_CHARACTERISTICS) lent[key] = { ...host.characteristics[key], damage: 0 };
    return { ...host, tier: spec.tier === '' ? own.tier : spec.tier, characteristics: lent };
}

/** Whether an item is part of what a host lends: its traits and weapons. */
function isLent(item: HostItem): boolean {
    return item.type === 'trait' || item.type === 'weapon';
}

/**
 * The creature's own items the host's replace: every trait and weapon but the hosting
 * trait itself and the weapons the trait says it can still use.
 */
export function replacedItems<Item extends HostItem>(items: Iterable<Item>, hostingTraitId: string | null, spec: HostingSpec): Item[] {
    const kept = new Set(spec.keptItems.map((name) => name.trim().toLowerCase()));
    return [...items].filter((item) => isLent(item) && item.id !== hostingTraitId && !kept.has((item.name ?? '').trim().toLowerCase()));
}

/** The host's items the creature takes: its traits and weapons, without a hosting trait of the host's own. */
export function lentItems<Item extends HostItem>(items: Iterable<Item>, isHostingTrait: (item: Item) => boolean): Item[] {
    return [...items].filter((item) => isLent(item) && !isHostingTrait(item));
}

/** The hosting block of an item's system data, or null when it has none switched on. */
export function hostingSpecOf(system: object): HostingSpec | null {
    if (!('hosting' in system)) return null;
    const hosting = system.hosting;
    if (typeof hosting !== 'object' || hosting === null || !('enabled' in hosting) || hosting.enabled !== true) return null;
    return {
        enabled: true,
        tier: 'tier' in hosting && typeof hosting.tier === 'string' ? hosting.tier : '',
        keptItems:
            'keptItems' in hosting && Array.isArray(hosting.keptItems) ? hosting.keptItems.filter((name): name is string => typeof name === 'string') : [],
    };
}
