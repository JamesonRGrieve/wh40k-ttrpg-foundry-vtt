import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerCombatantTurnControls } from './combatant-turn-controls.ts';

type FlagValue = object | boolean | undefined;
type RenderHook = (app: { document: { actorId: string; tokenId: string } }, root: HTMLElement) => void;

const document_ = { actorId: 'a1', tokenId: 't1' };

/** A started combat with one combatant that has spent both Half Actions, and the window's render hook. */
function setup(isGM = true): { flags: Record<string, FlagValue>; root: HTMLElement; render: RenderHook } {
    const flags: Record<string, FlagValue> = { actionsSpentThisTurn: { full: 0, half: 2, free: 0, reaction: 0, evasion: 0 } };
    const combatant = {
        ...document_,
        getFlag: (_scope: string, key: string): FlagValue => flags[key],
        setFlag: async (_scope: string, key: string, value: FlagValue): Promise<object> => {
            flags[key] = value;
            return Promise.resolve({});
        },
    };
    let render: RenderHook = () => undefined;
    vi.stubGlobal('Hooks', {
        on: (_event: string, fn: RenderHook) => {
            render = fn;
        },
    });
    vi.stubGlobal('game', { user: { isGM }, combat: { started: true, combatant, combatants: [combatant] } });
    vi.stubGlobal('canvas', { scene: null });
    const html = '<div data-combatant-turn-controls><button data-turn-control="reset"></button><button data-turn-control="disengage"></button></div>';
    vi.stubGlobal('foundry', { applications: { handlebars: { renderTemplate: async () => Promise.resolve(html) } } });
    registerCombatantTurnControls();
    const root = document.createElement('form');
    root.innerHTML = '<footer class="form-footer"></footer>';
    return { flags, root, render };
}

const press = (root: HTMLElement, control: string): void => {
    root.querySelector<HTMLButtonElement>(`[data-turn-control="${control}"]`)?.click();
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('Update Combatant turn controls', () => {
    it('sit once above the footer, however often the window renders', async () => {
        const { root, render } = setup();
        render({ document: document_ }, root);
        render({ document: document_ }, root);
        await vi.waitFor(() => {
            expect(root.querySelectorAll('[data-combatant-turn-controls]')).toHaveLength(1);
        });
        expect(root.lastElementChild?.className).toBe('form-footer');
    });

    it('Reset Actions gives back the spent actions', async () => {
        const { flags, root, render } = setup();
        render({ document: document_ }, root);
        await vi.waitFor(() => {
            expect(root.querySelector('[data-turn-control]')).not.toBeNull();
        });
        press(root, 'reset');
        expect(flags['actionsSpentThisTurn']).toMatchObject({ full: 0, half: 0 });
    });

    it('Disengage takes the combatant out of its melee, and a second press puts it back', async () => {
        const { flags, root, render } = setup();
        render({ document: document_ }, root);
        await vi.waitFor(() => {
            expect(root.querySelector('[data-turn-control]')).not.toBeNull();
        });
        press(root, 'disengage');
        expect(flags['outOfMelee']).toBe(true);
        expect(flags['actionsSpentThisTurn'], 'it costs no action').toMatchObject({ full: 0, half: 2 });
        const again = document.createElement('form');
        render({ document: document_ }, again);
        await vi.waitFor(() => {
            expect(again.querySelector('[data-turn-control]')).not.toBeNull();
        });
        press(again, 'disengage');
        expect(flags['outOfMelee']).toBe(false);
    });

    it('are the GM’s alone', async () => {
        const { root, render } = setup(false);
        render({ document: document_ }, root);
        await Promise.resolve();
        expect(root.querySelector('[data-combatant-turn-controls]')).toBeNull();
    });
});
