/**
 * Plays the shared schema-row stories under happy-dom (operator 2026-12-04: every
 * stored field editable): a hand-made career's advance table, a character's
 * per-skill notes, and a mutation gift rider's skill modifiers.
 */
import { describe, expect, it } from 'vitest';
import { playStory, type ViteGlobMeta } from './lib/play-story.ts';

const ROWS = '../src/module/applications/item/schema-row-support.stories.ts';
const MUTATION = '../src/module/applications/item/mutation-sheet.stories.ts';
const MODULES = (import.meta as ImportMeta & ViteGlobMeta).glob(
    ['../src/module/applications/item/schema-row-support.stories.ts', '../src/module/applications/item/mutation-sheet.stories.ts'],
    { eager: true },
);

describe('the shared schema rows edit every stored field', () => {
    it.each([
        [ROWS, 'CareerAdvanceTable'],
        [ROWS, 'CareerAdvanceTableReadOnly'],
        [ROWS, 'SkillNotes'],
        [ROWS, 'SkillNotesReadOnly'],
        [MUTATION, 'GiftEditMode'],
        [MUTATION, 'GiftReadOnly'],
    ])('%s %s', async (file, name) => {
        await expect(playStory(MODULES, file, name)).resolves.toBeUndefined();
    });
});
