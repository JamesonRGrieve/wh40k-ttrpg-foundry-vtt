// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { bindSheetTabs } from '../src/module/applications/api/sheet-tabs.ts';

/** A sheet hears of each tab a click opens, after it is open, so it can redraw a stale one (#747). */
describe('bindSheetTabs onShow (#747)', () => {
    it('reports a clicked tab, and not the tab it opens by itself', () => {
        const root = document.createElement('div');
        root.innerHTML = `<nav class="n"><a data-tab="one"></a><a data-tab="two"></a></nav><section class="c"><div data-tab="one"></div><div data-tab="two"></div></section>`;
        const tabGroups: Record<string, string> = {};
        const onShow = vi.fn((tab: string) => {
            expect(tabGroups['primary']).toBe(tab);
        });
        bindSheetTabs(root, [{ navSelector: '.n', contentSelector: '.c', initial: 'one' }], tabGroups, onShow);
        expect(onShow).not.toHaveBeenCalled();
        root.querySelector<HTMLElement>('nav [data-tab="two"]')?.click();
        expect(onShow).toHaveBeenCalledExactlyOnceWith('two', 'primary');
    });
});
