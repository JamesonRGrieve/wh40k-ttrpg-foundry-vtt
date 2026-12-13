/**
 * Pure helpers for the compendium browser's in-memory row list (#748): the rows are
 * read once per open, then every filter, search and grouping works on them here.
 */

/** A result list cut to a row budget: the rows to render, and how many there were. */
export interface CappedResults<T> {
    readonly shown: readonly T[];
    readonly total: number;
    readonly truncated: boolean;
}

/** Cut `results` to `limit` rows unless the user asked for all of them. */
export function capResults<T>(results: readonly T[], limit: number, showAll: boolean): CappedResults<T> {
    if (showAll || results.length <= limit) return { shown: results, total: results.length, truncated: false };
    return { shown: results.slice(0, limit), total: results.length, truncated: true };
}

/** The distinct non-empty labels a set of rows carries, sorted. */
export function distinctLabels<T>(rows: Iterable<T>, pick: (row: T) => string): string[] {
    const labels = new Set<string>();
    for (const row of rows) {
        const label = pick(row);
        if (label !== '') labels.add(label);
    }
    return [...labels].sort((a, b) => a.localeCompare(b));
}
