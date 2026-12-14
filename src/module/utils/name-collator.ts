/** One name comparer per language: building a collator for each comparison is most of the cost of sorting a long inventory (#747). */
const COLLATORS = new Map<string, Intl.Collator>();

/** Compare two names in `lang`'s order, as `localeCompare` does. */
export function compareNames(a: string, b: string, lang: string): number {
    const collator = COLLATORS.get(lang) ?? new Intl.Collator(lang);
    COLLATORS.set(lang, collator);
    return collator.compare(a, b);
}
