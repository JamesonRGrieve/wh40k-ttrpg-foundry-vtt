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
        expect(npc.window.header.querySelectorAll('.mse-actor-sound')).toHaveLength(1);
        const button = npc.window.header.querySelector<HTMLButtonElement>('.mse-actor-sound');
        expect(button?.nextElementSibling).toBe(npc.window.close);
        button?.click();
        expect(showDialog.mock.contexts[0]).toBe(npc);
        expect(showDialog.mock.calls[0]?.[0]).toBe('actor');
    });
});
