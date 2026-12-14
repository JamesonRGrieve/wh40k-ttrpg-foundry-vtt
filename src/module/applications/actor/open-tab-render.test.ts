import { describe, expect, it } from 'vitest';
import { openTabParts, staleTabs } from './open-tab-render.ts';

const PARTS = ['header', 'tabs', 'overview', 'combat', 'skills'];
const TABS = ['overview', 'combat', 'skills'];

describe('openTabParts (#747)', () => {
    it('keeps the header, the tab strip and the open tab', () => {
        expect(openTabParts(PARTS, TABS, 'combat')).toEqual(['header', 'tabs', 'combat']);
    });

    it('keeps every part when no drawn tab is open, or the sheet is one part', () => {
        expect(openTabParts(PARTS, TABS, undefined)).toEqual(PARTS);
        expect(openTabParts(PARTS, TABS, 'dynasty')).toEqual(PARTS);
        expect(openTabParts(['sheet'], [], 'overview')).toEqual(['sheet']);
    });
});

describe('staleTabs (#747)', () => {
    it('is empty after a full render, and the hidden tabs after an update', () => {
        expect([...staleTabs(new Set(['skills']), TABS, PARTS, 'overview')]).toEqual([]);
        expect([...staleTabs(new Set(), TABS, ['header', 'tabs', 'overview'], 'overview')]).toEqual(['combat', 'skills']);
    });

    it('drops a tab once it is drawn', () => {
        expect([...staleTabs(new Set(['combat', 'skills']), TABS, ['header', 'tabs', 'combat'], 'combat')]).toEqual(['overview', 'skills']);
    });

    it('leaves the open tab current when another part alone is drawn, unless it was already out of date', () => {
        expect([...staleTabs(new Set(), TABS, ['skills'], 'overview')]).toEqual(['combat']);
        expect([...staleTabs(new Set(['overview']), TABS, ['skills'], 'overview')]).toEqual(['overview', 'combat']);
    });
});
