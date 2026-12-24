/**
 * Regression: the Ship Build Summary drew its signed modifiers in fixed `crimson`
 * and `success`, dark red and dark green that could not be read on the dark theme's
 * brown panel. They now take the theme's danger and success label text.
 */

import { describe, expect, it } from 'vitest';
import { contrast, hexRgb, objectLiteral, over, parseColour, type Rgb } from './lib/contrast.ts';
import { readRepoFile } from './lib/repo-file.ts';

const panel = readRepoFile('src/templates/actor/panel/ship-build-summary-panel.hbs');
const tokens = readRepoFile('tailwind/design-tokens.js');

/** What lies under the translucent sheet background on each theme. */
const THEMES: ReadonlyArray<{ name: string; tokens: Map<string, string>; base: Rgb }> = [
    { name: 'light', tokens: objectLiteral(tokens, 'lightTheme'), base: hexRgb('#ffffff') },
    { name: 'dark', tokens: objectLiteral(tokens, 'darkTheme'), base: hexRgb('#000000') },
];

describe('signed modifiers on the Ship Build Summary', () => {
    it('use the theme tokens, not a fixed colour', () => {
        expect(panel).not.toMatch(/tw-text-(?:crimson|success)\b/);
        expect(panel).toContain('--wh40k-danger-text');
        expect(panel).toContain('--wh40k-success-text');
    });

    it.each(THEMES)('clear 4.5:1 on the $name theme', ({ tokens: theme, base }) => {
        const layer = (token: string, under: Rgb): Rgb => {
            const { rgb, alpha } = parseColour(theme.get(token) ?? '');
            return over(rgb, alpha, under);
        };
        const row = layer('--wh40k-panel-body-bg', layer('--wh40k-panel-bg', layer('--wh40k-sheet-bg', base)));
        for (const token of ['--wh40k-danger-text', '--wh40k-success-text']) {
            expect(contrast(parseColour(theme.get(token) ?? '').rgb, row), token).toBeGreaterThanOrEqual(4.5);
        }
    });
});
