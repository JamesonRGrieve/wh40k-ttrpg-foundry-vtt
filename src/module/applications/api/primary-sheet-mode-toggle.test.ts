/**
 * Regression (playtest: "hard-editing NPC sheets that save properly"): the sheet
 * header's edit switch was a `<slide-toggle>`, an element Foundry V14 does not
 * define, so clicking it did nothing and a sheet that opened in play mode could
 * never be edited. It is now a plain button the mixin draws and keeps in step
 * with the sheet's mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationV2Ctor } from './application-types.ts';
import PrimarySheetMixin from './primary-sheet-mixin.ts';

/** The mixin over a bare base: its prototype methods are exercised on a stand-in sheet. */
// eslint-disable-next-line no-restricted-syntax -- test: the mixin needs a base class; a bare class stands in for ApplicationV2, whose constructor needs the Foundry runtime
const Sheet = PrimarySheetMixin(class {} as unknown as ApplicationV2Ctor);
const { MODES } = Sheet;

/** The parts of a sheet the toggle reads and calls. */
interface StandInSheet {
    element: HTMLElement;
    isEditable: boolean;
    _mode: number;
    submit: () => Promise<void>;
    render: () => Promise<void>;
    _onChangeSheetMode: (event: Event) => Promise<void>;
}

function standIn(isEditable: boolean, mode: number): StandInSheet {
    const element = document.createElement('div');
    element.innerHTML = '<header class="window-header"><h1 class="window-title">Sheet</h1></header>';
    const sheet: StandInSheet = {
        element,
        isEditable,
        _mode: mode,
        submit: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        render: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        _onChangeSheetMode: async (event) => Sheet.prototype._onChangeSheetMode.call(sheet, event),
    };
    return sheet;
}

const draw = (sheet: StandInSheet): void => {
    Sheet.prototype._renderModeToggle.call(sheet);
};
const toggleOf = (sheet: StandInSheet): HTMLButtonElement | null => sheet.element.querySelector<HTMLButtonElement>('.window-header .mode-slider');

beforeEach(() => {
    vi.stubGlobal('game', { i18n: { localize: (key: string): string => key } });
});
afterEach(() => {
    vi.unstubAllGlobals();
});

describe('the sheet header edit toggle', () => {
    it('is a real button that offers edit mode on a sheet in play mode', () => {
        const sheet = standIn(true, MODES.PLAY);
        draw(sheet);
        const toggle = toggleOf(sheet);
        expect(toggle?.tagName).toBe('BUTTON');
        expect(toggle?.type).toBe('button');
        expect(toggle?.classList.contains('fa-pen-to-square')).toBe(true);
        expect(toggle?.getAttribute('aria-pressed')).toBe('false');
        expect(toggle?.getAttribute('aria-label')).toBe('WH40K.Common.EnterEditMode');
    });

    it('a click switches the mode, saves the open field and redraws', async () => {
        const sheet = standIn(true, MODES.PLAY);
        draw(sheet);
        toggleOf(sheet)?.click();
        await vi.waitFor(() => {
            expect(sheet.render).toHaveBeenCalled();
        });
        expect(sheet._mode).toBe(MODES.EDIT);
        expect(sheet.submit).toHaveBeenCalled();
        draw(sheet);
        expect(toggleOf(sheet)?.classList.contains('fa-lock-open')).toBe(true);
        expect(toggleOf(sheet)?.getAttribute('aria-label')).toBe('WH40K.Common.ExitEditMode');
    });

    it('still redraws when the save fails, so the sheet never stays in the old mode', async () => {
        const sheet = standIn(true, MODES.EDIT);
        sheet.submit = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('invalid field'));
        await expect(sheet._onChangeSheetMode(new Event('click'))).rejects.toThrow('invalid field');
        expect(sheet._mode).toBe(MODES.PLAY);
        expect(sheet.render).toHaveBeenCalled();
    });

    it('draws one toggle across redraws, and none on a sheet the user cannot edit', () => {
        const sheet = standIn(true, MODES.PLAY);
        draw(sheet);
        draw(sheet);
        expect(sheet.element.querySelectorAll('.mode-slider')).toHaveLength(1);
        sheet.isEditable = false;
        draw(sheet);
        expect(toggleOf(sheet)).toBeNull();
    });
});
