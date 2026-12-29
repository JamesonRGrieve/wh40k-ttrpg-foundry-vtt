/**
 * Stories for the exploration readout above a token's HUD: the metres left this round,
 * and the metres queued for the rounds that follow, on a button that drops them.
 *
 * The readout is the live hook's own (`onExplorationTokenHUD`), run on a stand-in token.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { type ExplorationToken, onExplorationTokenHUD } from '../../src/module/canvas/exploration-movement-canvas';
import type { ExplorationQueue } from '../../src/module/rules/exploration-movement';
import type { FlagValue } from '../../src/module/rules/scene-mechanisms';
import { storyFormat } from '../template-support';

interface Args {
    /** Metres moved this round, of a 6 m Full Move. */
    moved: number;
    /** Metres queued; 0 for none. */
    queued: number;
}

/** What the readout reads of Foundry. */
interface HudGlobals {
    game: { i18n: { localize: (key: string) => string; format: typeof storyFormat }; combats: object[] };
    foundry: { utils: { getProperty: (source: object, path: string) => FlagValue } };
}

function readPath(source: object, path: string): FlagValue {
    let value: FlagValue = source;
    for (const part of path.split('.')) {
        if (typeof value !== 'object' || value === null) return undefined;
        value = (value as { readonly [key: string]: FlagValue })[part];
    }
    return value;
}

/** What the queue button last wrote on the token. */
const writes: Array<{ key: string; value: object | null }> = [];

function makeToken({ moved, queued }: Args): ExplorationToken {
    const queue: ExplorationQueue = {
        user: 'player',
        from: { x: 600, y: 0, level: null },
        metres: queued,
        waypoints: [{ x: 1400, y: 0, elevation: 0, action: 'walk', snapped: true, explicit: true, checkpoint: false }],
        autoRotate: false,
        showRuler: true,
    };
    return {
        id: 'ibnad',
        name: 'Ibnad',
        parent: {
            id: 'scene',
            name: 'Undertunnels',
            tokens: [],
            flags: { 'wh40k-rpg': { exploration: { active: true, round: 4, speed: 1, timer: 0 } } },
            setFlag: async () => Promise.resolve(undefined),
        },
        actor: { hasPlayerOwner: true, system: { movement: { full: 6 } } },
        flags: { 'wh40k-rpg': { explorationSpent: { round: 4, metres: moved }, explorationQueue: queued > 0 ? queue : null } },
        _source: { x: 600, y: 0 },
        rendered: true,
        move: async () => Promise.resolve(true),
        setFlag: async (_scope, key, value) => {
            writes.push({ key, value });
            return Promise.resolve(undefined);
        },
    };
}

function render(args: Args): HTMLElement {
    const globals: HudGlobals = {
        game: { i18n: { localize: (key) => storyFormat(key), format: storyFormat }, combats: [] },
        foundry: { utils: { getProperty: readPath } },
    };
    Object.assign(globalThis, globals);
    writes.length = 0;
    const stage = document.createElement('div');
    stage.style.cssText = 'padding: 110px 160px 40px; background: #2b2b2b; display: inline-block;';
    const hud = document.createElement('div');
    hud.style.cssText = 'position: relative; width: 100px; height: 100px; border: 2px solid #ff9829;';
    onExplorationTokenHUD({ object: { document: makeToken(args) } }, hud);
    stage.append(hud);
    return stage;
}

const meta = {
    title: 'HUD/ExplorationTokenHud',
    render,
    args: { moved: 2, queued: 0 },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** The readout sits centred above the token, clear of the attribute bar on the HUD's top edge. */
async function expectAboveToken(canvasElement: HTMLElement): Promise<void> {
    const box = canvasElement.querySelector('[data-wh40k-hook="exploration-remaining"] span')?.getBoundingClientRect();
    const hud = canvasElement.querySelector('[data-wh40k-hook="exploration-remaining"]')?.parentElement?.getBoundingClientRect();
    if (box === undefined || hud === undefined) throw new Error('no readout on the HUD');
    await expect(box.bottom).toBeLessThan(hud.top - 50);
    await expect(Math.abs((box.left + box.right) / 2 - (hud.left + hud.right) / 2)).toBeLessThan(2);
}

/** Part of the round spent, nothing queued: the metres left alone. */
export const MetresLeft: Story = {
    play: async ({ canvasElement }) => {
        const readout = canvasElement.querySelector('[data-wh40k-hook="exploration-remaining"]');
        await expect(readout?.textContent).toBe('Round 4: 4 / 6 m left');
        await expect(canvasElement.querySelector('[data-exploration-queue]')).toBeNull();
        await expectAboveToken(canvasElement);
    },
};

/** The round spent with more to walk: the metres queued, on a button that drops them. */
export const Queued: Story = {
    args: { moved: 6, queued: 8 },
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-wh40k-hook="exploration-remaining"]')?.textContent).toContain('0 / 6 m left');
        const button = canvasElement.querySelector<HTMLButtonElement>('[data-exploration-queue]');
        await expect(button?.textContent).toBe('8 m queued');
        await expectAboveToken(canvasElement);
        await expect(button?.title).toBe('Stop here: drop the queued movement');
        button?.click();
        await expect(writes).toEqual([{ key: 'explorationQueue', value: null }]);
    },
};
