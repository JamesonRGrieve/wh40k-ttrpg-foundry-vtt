import { faStar as regularStar } from '@fortawesome/free-regular-svg-icons';
import { faDiamond, faGear, faStar } from '@fortawesome/free-solid-svg-icons';
import { describe, expect, it } from 'vitest';
import { fontAwesomeCss, iconNamesIn } from '../stories/font-awesome-css.ts';

/** Storybook draws the templates' icons from the free Font Awesome outlines (#753). */
describe('fontAwesomeCss (#753)', () => {
    it('gives each used icon its outline under every name it answers to, and leaves out the rest', () => {
        const css = fontAwesomeCss([faDiamond, faGear, faStar], [], new Set(['cog', 'gear']));
        expect(css).toContain(':is(.fa,.fas,.fa-solid).fa-gear,:is(.fa,.fas,.fa-solid).fa-cog{--fa-glyph:url("data:image/svg+xml,');
        expect(css).not.toContain('.fa-star');
    });

    it('draws a regular icon only for the regular style', () => {
        const css = fontAwesomeCss([faDiamond, faStar], [regularStar], new Set(['star']));
        expect(css).toContain(':is(.fa,.fas,.fa-solid).fa-star{');
        expect(css).toContain(':is(.far,.fa-regular).fa-star{');
    });

    it('gives an icon with no outline of its own the fallback shape', () => {
        const [base = ''] = fontAwesomeCss([faDiamond], [], new Set(['swords'])).split('\n');
        expect(base).toContain('--fa-glyph:url(');
    });

    it('reads icon names out of template source', () => {
        expect(iconNamesIn('<i class="fas fa-dice-d20"></i><i class="fa-solid fa-gear">')).toEqual(['dice-d20', 'solid', 'gear']);
    });
});
