// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { installStoryArt, placeholderArt } from '../stories/story-art.ts';

/** Stories show drawn art where they name Foundry's (#753). */
describe('story placeholder art (#753)', () => {
    it('draws a figure for a portrait and a plaque for an item, and nothing for other paths', () => {
        const portrait = placeholderArt('icons/portraits/acolyte-default.webp');
        const item = placeholderArt('icons/svg/item-bag.svg');
        expect(portrait).toMatch(/^data:image\/svg\+xml,/);
        expect(item).toMatch(/^data:image\/svg\+xml,/);
        expect(portrait).not.toBe(item);
        expect(placeholderArt('')).toBeNull();
        expect(placeholderArt('https://example.com/a.webp')).toBeNull();
    });

    it('gives a failed image its placeholder and keeps the authored src', () => {
        installStoryArt(document);
        document.body.innerHTML = '<img src="icons/svg/item-bag.svg"><img src="nowhere.png">';
        const [known, unknown] = document.querySelectorAll('img');
        known?.dispatchEvent(new Event('error'));
        unknown?.dispatchEvent(new Event('error'));
        expect(known?.srcset).toMatch(/^data:image\/svg\+xml,\S+ 1x$/);
        expect(known?.getAttribute('src')).toBe('icons/svg/item-bag.svg');
        expect(unknown?.srcset).toBe('');
    });
});
