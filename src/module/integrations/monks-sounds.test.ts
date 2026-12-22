import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { echoI18n } from '../testing/i18n-stub.ts';
import { addSoundButton, offersActorSound } from './monks-sounds.ts';

function sheet(type: string): { isEditable: boolean; document: { type: string }; window: { header: HTMLElement; close: HTMLElement } } {
    const header = document.createElement('header');
    const close = document.createElement('button');
    header.append(close);
    return { isEditable: true, document: { type }, window: { header, close } };
}

beforeEach(() => {
    vi.stubGlobal('game', { i18n: echoI18n() });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("Monk's Sound Enhancements: the Actor Sound button", () => {
    it.each(['bc', 'dh1', 'dh2', 'dw', 'ow', 'rt'])('follows the module setting for %s actors', (line) => {
        expect(offersActorSound('npc', `${line}-npc`)).toBe(true);
        expect(offersActorSound('npc', `${line}-character`)).toBe(false);
        expect(offersActorSound('everyone', `${line}-character`)).toBe(true);
        expect(offersActorSound('none', `${line}-npc`)).toBe(false);
    });

    it('adds one button beside Close, which opens the picker for that sheet', () => {
        const npc = sheet('dh2-npc');
        const showDialog = vi.fn();
        addSoundButton(npc, 'npc', showDialog);
        addSoundButton(npc, 'npc', showDialog);
        const buttons = npc.window.header.querySelectorAll<HTMLButtonElement>('.mse-actor-sound');
        expect(buttons).toHaveLength(1);
        expect(buttons[0]?.nextElementSibling).toBe(npc.window.close);
        buttons[0]?.click();
        expect(showDialog.mock.contexts[0]).toBe(npc);
        expect(showDialog.mock.calls[0]?.[0]).toBe('actor');
    });
});
