/**
 * Integer coercion shared by the DataModel clean and preparation passes (#271).
 */

/**
 * Coerce an arbitrary value to an integer, flooring. `null` / `undefined` /
 * empty string / non-numeric all yield `fallback`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: coerceInt is the single coercion entry point for untyped pre-validation migration / source values
export function coerceInt(value: unknown, fallback = 0): number {
    if (value === null || value === undefined || value === '') return fallback;
    const num = Number(value);
    if (Number.isNaN(num)) return fallback;
    return Math.floor(num);
}
