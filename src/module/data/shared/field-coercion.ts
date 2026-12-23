/**
 * The size clamp and per-field integer coercion the creature model's clean pass uses
 * (#347). Scalar coercion delegates to {@link coerceInt} from `../fields/coerce.ts`.
 */

import { coerceInt } from '../fields/coerce.ts';
import type { RawSource } from './raw-source.ts';

/** Inclusive bounds for the creature/NPC `size` band. */
const MIN_SIZE = 1;
const MAX_SIZE = 10;

/** Clamp a numeric size into the inclusive `[1, 10]` band. */
export function clampSize(value: number): number {
    if (value < MIN_SIZE) return MIN_SIZE;
    if (value > MAX_SIZE) return MAX_SIZE;
    return value;
}

/**
 * Coerce the listed numeric fields of `obj` to integers in place, skipping any
 * field that is `undefined`. Each field's fallback is `defaults[field]` (0 when
 * unspecified) — the same `if (obj[f] !== undefined) obj[f] = coerceInt(obj[f],
 * default)` wrapper that was repeated across creature.ts / npc.ts migrate+clean.
 *
 * @param obj - The (untyped) source bag being migrated/cleaned.
 * @param fields - The flat field names to coerce.
 * @param defaults - Optional per-field fallback values; missing → 0.
 */
export function coerceIntFields(obj: RawSource, fields: readonly string[], defaults: Record<string, number> = {}): void {
    for (const field of fields) {
        if (obj[field] !== undefined) {
            obj[field] = coerceInt(obj[field], defaults[field] ?? 0);
        }
    }
}
