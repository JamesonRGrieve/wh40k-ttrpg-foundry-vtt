/**
 * Keys that have occurrences but no baseline entry. A key the baseline never recorded
 * counts as 0, so its first occurrence is a rise like any other.
 */
export function newKeyFailures(counts: Record<string, number>, prior: Record<string, number> | undefined, strict: ReadonlySet<string>): string[];
