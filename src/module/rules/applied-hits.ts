/**
 * @file Which of a damage card's hits have had their damage assigned (#789). A second
 * click on a hit already applied (a double click, or another client's) must not apply its
 * wounds, critical damage and conditions again. The applied hit indexes ride on the card's
 * chat message as a flag, so every client re-renders the card with those hits marked.
 */

/** The chat-message flag (under the system scope) holding the applied hit indexes. */
export const APPLIED_HITS_FLAG = 'appliedHits';

/** Whether a stored entry is a hit index: a non-negative integer. */
// eslint-disable-next-line no-restricted-syntax -- boundary: type guard accepts unknown input from ChatMessage.getFlag
function isHitIndex(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** The applied hit indexes stored on a message: a sorted list of distinct non-negative integers. */
// eslint-disable-next-line no-restricted-syntax -- boundary: ChatMessage.getFlag returns unknown; narrowed by Array.isArray and isHitIndex below
export function readAppliedHits(raw: unknown): number[] {
    if (!Array.isArray(raw)) return [];
    const indexes = raw.filter(isHitIndex);
    return [...new Set(indexes)].sort((a, b) => a - b);
}

/** The applied list with `index` added (unchanged when it is already there). */
export function withAppliedHit(applied: readonly number[], index: number): number[] {
    return readAppliedHits([...applied, index]);
}

/** A hit's index on its card, from the button's `data-hit-index`; null when absent or malformed. */
export function parseHitIndex(raw: string | undefined): number | null {
    if (raw === undefined || raw.trim() === '') return null;
    const index = Number(raw);
    return Number.isInteger(index) && index >= 0 ? index : null;
}

/** The key one hit of one card goes by: one open Assign Damage dialog per key. */
export function appliedHitKey(messageId: string, index: number): string {
    return `${messageId}:${index}`;
}

/**
 * Run `task` after every task already queued under `key` has settled, so two applies to the
 * same actor never interleave (the critical-condition dedupe reads the actor's effects, then
 * creates the missing ones; two applies in flight would both pass the read).
 */
export async function serializedBy<T>(queues: Map<string, Promise<void>>, key: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    const settled = run.then(
        () => undefined,
        () => undefined,
    );
    queues.set(key, settled);
    void settled.then(() => {
        if (queues.get(key) === settled) queues.delete(key);
    });
    return run;
}
