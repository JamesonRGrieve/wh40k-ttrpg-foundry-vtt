/**
 * Ordered magazine (clip loadout) — the content-agnostic core.
 *
 * A weapon's clip is an **ordered list of round-segments**, each a run of the same
 * ammunition type with a `count`. Firing consumes from the FRONT (the chambered
 * round); the chambered segment's cached ammo determines that shot's modifiers,
 * qualities, and clip-size delta. When a segment empties it is dropped and the
 * next becomes chambered.
 *
 * This generalises the previous single `loadedAmmo` + `clip.value` model: the RAW
 * "one type per clip" case is a single-segment magazine, and a mixed clip is
 * several ordered segments. The functions here are pure — the DataModel
 * (`data/item/weapon.ts`), the fire path (`rules/ammo.ts`), and the reload flow
 * (`actions/reload-action-manager.ts`) call them; no game content lives here.
 */

/** A run of one ammunition type in the magazine, caching the ammo's effect (mirrors the legacy `loadedAmmo` shape) + a round count. */
export interface MagazineSegment {
    /** UUID of the ammunition item this segment holds (for reload / return-to-inventory). */
    ammoUuid: string;
    /** Display name of the ammunition (provenance / chat). */
    ammoName: string;
    /** Rounds of this type remaining in this segment. */
    count: number;
    /** Flat stat deltas the ammo applies while chambered (delta-mode rounds). */
    modifiers: { damage: number; penetration: number; range: number };
    /** Clip-size delta this ammo imposes (e.g. Hot-shot → clip reduced). */
    clipModifier: number;
    /** Weapon qualities this ammo adds while chambered. */
    addedQualities: readonly string[];
    /** Weapon qualities this ammo removes while chambered. */
    removedQualities: readonly string[];
    /**
     * To-hit delta this ammo applies (e.g. Explosive Arrows/Quarrels −10). Optional:
     * segments persisted before the structured-ammo model default to 0.
     */
    attack?: number;
    /**
     * Damage-type override (e.g. a needle round → Rending), or '' to keep the
     * weapon's type. Applied over the base, under a firing-mode override.
     */
    damageType?: string;
    /**
     * Full damage-profile OVERRIDE (a warhead / sniper round that replaces the
     * dice, not a delta). Used ONLY when `damageOverride.formula` is non-empty, or
     * when `none` marks a payload round that deals no damage (#601); a delta-mode
     * round leaves `formula` '' and carries its numbers in `modifiers`.
     */
    damageOverride?: { formula: string; bonus: number; penetration: number; none?: boolean };
    /** Rate-of-fire override this ammo forces (e.g. Hot-shot → single shot), or null to keep the weapon's. */
    fireRateOverride?: number | null;
    /** Structured on-hit effect text this ammo triggers (e.g. Bleeder Rounds blood loss), or '' for none. */
    hitEffect?: string;
}

/** The legacy single-loaded-ammo cache shape (pre-magazine), read during migration. */
export interface LegacyLoadedAmmo {
    uuid: string;
    name: string;
    modifiers: { damage: number; penetration: number; range: number };
    clipModifier: number;
    addedQualities: Iterable<string>;
    removedQualities: Iterable<string>;
}

/** Total rounds across all segments — the derived `clip.value`. */
export function magazineTotal(magazine: readonly MagazineSegment[] | undefined | null): number {
    if (magazine === undefined || magazine === null) return 0;
    let total = 0;
    for (const seg of magazine) total += Math.max(0, seg.count);
    return total;
}

/** The chambered (front) segment, or null when the magazine is empty. */
export function frontSegment(magazine: readonly MagazineSegment[] | undefined | null): MagazineSegment | null {
    if (magazine === undefined || magazine === null) return null;
    for (const seg of magazine) {
        if (seg.count > 0) return seg;
    }
    return null;
}

/**
 * Consume `rounds` from the front of the magazine, spanning segment boundaries.
 * Returns a NEW magazine (input untouched) with empty segments dropped, plus the
 * number actually consumed (capped at what was available). `rounds <= 0` is a no-op.
 */
export function consumeRounds(magazine: readonly MagazineSegment[], rounds: number): { magazine: MagazineSegment[]; consumed: number } {
    if (rounds <= 0) return { magazine: magazine.map((s) => ({ ...s })), consumed: 0 };
    let remaining = rounds;
    let consumed = 0;
    const out: MagazineSegment[] = [];
    for (const seg of magazine) {
        if (remaining <= 0 || seg.count <= 0) {
            if (seg.count > 0) out.push({ ...seg });
            continue;
        }
        const take = Math.min(seg.count, remaining);
        remaining -= take;
        consumed += take;
        const left = seg.count - take;
        if (left > 0) out.push({ ...seg, count: left });
    }
    return { magazine: out, consumed };
}

/**
 * Return `rounds` to the front of the magazine (a re-roll refund). If the front
 * segment is the same ammo (by UUID, else by name), its count grows; otherwise a
 * fresh front segment is prepended from `template`. Returns a NEW magazine.
 */
export function refundRounds(magazine: readonly MagazineSegment[], rounds: number, template: MagazineSegment): MagazineSegment[] {
    if (rounds <= 0) return magazine.map((s) => ({ ...s }));
    const out = magazine.map((s) => ({ ...s }));
    // The ternary keeps `front` typed `MagazineSegment | undefined` under both the
    // main tsconfig and tsconfig.strict.json, so the guard below is never redundant.
    const front = out.length > 0 ? out[0] : undefined;
    if (front !== undefined && ((template.ammoUuid !== '' && front.ammoUuid === template.ammoUuid) || front.ammoName === template.ammoName)) {
        front.count += rounds;
        return out;
    }
    out.unshift({ ...template, count: rounds });
    return out;
}

/**
 * Build a one-segment magazine from the legacy `loadedAmmo` + `clip.value` shape,
 * for `_migrateData` back-compat. Returns `[]` when there is no loaded ammo /
 * count (an empty or ammo-less clip).
 */
export function magazineFromLegacy(loadedAmmo: LegacyLoadedAmmo | undefined | null, clipValue: number): MagazineSegment[] {
    if (loadedAmmo === undefined || loadedAmmo === null || loadedAmmo.uuid === '' || clipValue <= 0) return [];
    return [
        {
            ammoUuid: loadedAmmo.uuid,
            ammoName: loadedAmmo.name,
            count: clipValue,
            modifiers: { damage: loadedAmmo.modifiers.damage, penetration: loadedAmmo.modifiers.penetration, range: loadedAmmo.modifiers.range },
            clipModifier: loadedAmmo.clipModifier,
            addedQualities: Array.from(loadedAmmo.addedQualities),
            removedQualities: Array.from(loadedAmmo.removedQualities),
        },
    ];
}

/**
 * The rounds a standard reload loads, and what the chosen ammunition item keeps.
 *
 * Rounds already in the clip with no ammunition type recorded (a weapon loaded before
 * magazines were tracked) are not thrown away: they go back onto the chosen item first,
 * then the clip is filled from it, so a reload never loses a round.
 */
export function reloadFill(input: { clipMax: number; ammoQuantity: number; unrecordedRounds: number }): { load: number; remaining: number } {
    const pool = Math.max(0, input.ammoQuantity) + Math.max(0, input.unrecordedRounds);
    const load = Math.min(Math.max(0, input.clipMax), pool);
    return { load, remaining: pool - load };
}

/** An ammunition stock in rounds, and in whole magazines when one magazine size fits it. */
export interface AmmoStock {
    readonly rounds: number;
    /** Whole magazines, or null when no single magazine size applies (no weapon, or weapons with different clips). */
    readonly magazines: number | null;
    /** Rounds left over after the whole magazines. */
    readonly loose: number;
}

/**
 * Count an ammunition item's rounds in magazines of the clip size its owner's weapons
 * take. With no compatible weapon, or several clip sizes, there is no one magazine to
 * count in, so only the rounds are given.
 */
export function ammoStock(rounds: number, clipSizes: readonly number[]): AmmoStock {
    const total = Math.max(0, Math.floor(rounds));
    const sizes = [...new Set(clipSizes.filter((clip) => Number.isInteger(clip) && clip > 0))];
    const size = sizes.at(0);
    if (sizes.length !== 1 || size === undefined) return { rounds: total, magazines: null, loose: 0 };
    return { rounds: total, magazines: Math.floor(total / size), loose: total % size };
}

/** Why a reload found no ammunition to draw from (#786). */
export type ReloadShortfall = 'none-carried' | 'none-fits';

/**
 * Why a reload that needs an ammunition item found none. With standard ammunition
 * tracked, a bearer who carries no ammunition at all is told exactly that, rather
 * than that nothing fits: the refusal is the setting working, not a mismatch.
 */
export function reloadShortfall(input: { carriesAmmunition: boolean; standardAmmoTracked: boolean }): ReloadShortfall {
    return input.standardAmmoTracked && !input.carriesAmmunition ? 'none-carried' : 'none-fits';
}
