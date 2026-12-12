/**
 * Origin-path characteristic modifiers and the base they belong in (#793).
 *
 * An origin's characteristic + / − is written into each characteristic's
 * `base` once, when the character is built; nothing adds it at runtime. The
 * Origin Path Builder does that on commit and marks the actor
 * (`characterGeneration.originModifiersInBase`). A character whose base was
 * written some other way (an import, a hand-built sheet) carries origins that
 * never reached its base, and no marker: {@link pendingOriginCorrection} is
 * what such an actor still owes, and applying it sets the marker so it is
 * never applied twice.
 */

/**
 * The `type` of an origin-path entry in an actor's modifier sources. Those
 * entries are provenance only: the modifiers are already in the base, so they
 * are never summed into a total.
 */
export const ORIGIN_PATH_SOURCE_TYPE = 'originPath';

/** A characteristic modifier an origin's choices resolved to. */
export interface OriginActiveModifier {
    type?: string | undefined;
    key?: string | undefined;
    value?: number | string | null | undefined;
}

/** The parts of an origin's system data that carry characteristic modifiers. */
export interface OriginCharacteristicSource {
    modifiers?: { characteristics?: Readonly<Record<string, number | string | null | undefined>> | null | undefined } | null | undefined;
    activeModifiers?: ReadonlyArray<OriginActiveModifier> | null | undefined;
}

/** Sum every origin's characteristic modifiers, its own and its chosen ones, by characteristic key. Zero sums are left out. */
export function sumOriginCharacteristicModifiers(origins: Iterable<OriginCharacteristicSource>): Record<string, number> {
    const sums = new Map<string, number>();
    const add = (key: string, value: number | string | null | undefined): void => {
        const n = Number(value);
        if (Number.isFinite(n) && n !== 0) sums.set(key, (sums.get(key) ?? 0) + n);
    };
    for (const origin of origins) {
        const own = origin.modifiers?.characteristics;
        if (own != null) for (const [key, value] of Object.entries(own)) add(key, value);
        for (const mod of origin.activeModifiers ?? []) {
            if (mod.type === 'characteristic' && typeof mod.key === 'string') add(mod.key, mod.value);
        }
    }
    return Object.fromEntries([...sums].filter(([, sum]) => sum !== 0));
}

/**
 * What an actor's base still owes its origins: the origin sums for the
 * characteristics the actor has, or nothing once its base includes them.
 */
export function pendingOriginCorrection(
    originModifiersInBase: boolean,
    sums: Readonly<Record<string, number>>,
    characteristicKeys: Iterable<string>,
): Record<string, number> {
    if (originModifiersInBase) return {};
    const keys = new Set(characteristicKeys);
    return Object.fromEntries(Object.entries(sums).filter(([key, value]) => keys.has(key) && value !== 0));
}
