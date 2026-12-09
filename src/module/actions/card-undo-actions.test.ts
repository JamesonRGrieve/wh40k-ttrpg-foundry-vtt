/**
 * The Undo control on a damage or attack card (25b05401b): it carries the system
 * tooltip like every other card button, names what it puts back, and is absent once
 * the card is undone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSourcePath, type UndoTarget, undoFlags } from '../rules/card-undo.ts';
import type { FlagValue } from '../rules/scene-mechanisms.ts';
import { renderCardUndo, type UndoMessage } from './card-undo-actions.ts';

vi.mock('../applications/dialogs/confirmation-dialog.ts', () => ({ default: { confirm: vi.fn() } }));

const TARGET: UndoTarget = { uuid: 'Actor.target', restore: { 'system.wounds.value': 12 }, createdItems: [], createdEffects: [] };

function message(kind: 'damage' | 'attack', undone = false): UndoMessage {
    const record = undoFlags(kind, [TARGET]);
    const flag = record['cardUndo'];
    return {
        isAuthor: true,
        flags: { 'wh40k-rpg': { cardUndo: { ...flag, undone } } },
        setFlag: vi.fn<UndoMessage['setFlag']>().mockResolvedValue(undefined),
    };
}

function rendered(msg: UndoMessage): HTMLElement {
    const html = document.createElement('li');
    html.innerHTML = '<div class="message-content"><p>card</p></div>';
    renderCardUndo(msg, html);
    return html;
}

describe('renderCardUndo', () => {
    beforeEach(() => {
        vi.stubGlobal('game', { user: { isGM: true }, i18n: { localize: (k: string): string => k, format: (k: string): string => k } });
        vi.stubGlobal('foundry', { utils: { getProperty: (source: object, path: string): FlagValue => readSourcePath(source, path) } });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("gives a damage card's Undo the system tooltip, naming what it restores", () => {
        const button = rendered(message('damage')).querySelector<HTMLButtonElement>('.roll-control__undo');
        expect(button?.dataset['tooltip']).toBe('WH40K.CardUndo.DamageTip');
        expect(button?.title).toBe('');
        expect(button?.textContent).toContain('WH40K.CardUndo.Button');
    });

    it("gives an attack card's Undo the attack tooltip", () => {
        expect(rendered(message('attack')).querySelector<HTMLButtonElement>('.roll-control__undo')?.dataset['tooltip']).toBe('WH40K.CardUndo.AttackTip');
    });

    it('offers no Undo on a card already undone, only the mark', () => {
        const html = rendered(message('damage', true));
        expect(html.querySelector('.roll-control__undo')).toBeNull();
        expect(html.textContent).toContain('WH40K.CardUndo.Undone');
    });
});
