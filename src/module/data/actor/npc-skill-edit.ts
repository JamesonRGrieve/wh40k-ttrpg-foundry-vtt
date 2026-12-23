/**
 * Hand edits to an NPC's stored skills (#815): the rank a click on a rank box
 * leaves a row on, and the stored row or specialisation entry that rank writes.
 *
 * `advance` is the authored rank (#503); the cumulative flags are its mirrors, so
 * an edited row has exactly the shape the packs author. Every other field a row
 * holds (its bonus, its specialisation entries) is carried over.
 */
import { MAX_SKILL_RANK, rankFlags, skillRankFrom, type SkillRankSource } from '../../rules/npc-advancement.ts';

/** The fields a rank edit writes. */
type RankFields = { advance: number } & ReturnType<typeof rankFlags>;

/** `row` at `rank`, every other field kept. */
export function withSkillRank<T extends object>(row: T, rank: number): T & RankFields {
    const advance = Math.max(0, Math.min(MAX_SKILL_RANK, Math.trunc(rank)));
    return { ...row, advance, ...rankFlags(advance) };
}

/**
 * The rank a click on rank box `clicked` leaves a row on: that rank, or one lower
 * when the row is already on it (so the first box, clicked twice, is untrained).
 */
export function rankAfterClick(current: SkillRankSource | undefined, clicked: number): number {
    return skillRankFrom(current) === clicked ? clicked - 1 : clicked;
}

/** The parts of a stored specialisation entry that name it. */
interface NamedEntry {
    name?: string;
    specialization?: string;
}

/** Whether `entries` already holds the specialisation `name`, in any letter case. */
export function hasSpecialisation(entries: readonly NamedEntry[], name: string): boolean {
    const wanted = name.trim().toLowerCase();
    return entries.some((entry) => [entry.name, entry.specialization].some((stored) => stored?.trim().toLowerCase() === wanted));
}

/**
 * Give a stored skill row without a `name` a blank one, in place. The field is free-form,
 * so the first release could store such a row; the sheets show a blank name as its key.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: raw `trainedSkills` from Foundry's _migrateData, before schema validation
export function nameSkillRows(rows: unknown): void {
    if (typeof rows !== 'object' || rows === null) return;
    for (const row of Object.values(rows)) {
        if (typeof row === 'object' && row !== null && !('name' in row)) Object.assign(row, { name: '' });
    }
}
