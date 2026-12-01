/**
 * The training levels an origin may grant a skill at (`grants.skills[].level`).
 * RT / DH1 / DW rank as trained, plus10, plus20; DH2 / BC / OW as known,
 * trained, experienced, veteran. A level outside this list fails the origin's
 * validation, so its sheet does not prepare. A skill an origin only lets the
 * character use untrained ("treat as a Basic Skill") is no training, so it is
 * not a grant: it stays in the origin's ability text.
 *
 * The pack content gate (`scripts/validate-pack-schema.mjs` `ORIGIN_SKILL_LEVEL`)
 * mirrors this list; the co-located test holds the two equal.
 */
export const ORIGIN_SKILL_LEVEL_CHOICES = ['known', 'trained', 'plus10', 'experienced', 'plus20', 'veteran', 'plus30'] as const;
