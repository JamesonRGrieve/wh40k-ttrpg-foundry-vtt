/**
 * Storybook stories for the **Apply all hits** card (`assign-damage-burst-chat.hbs`): every
 * hit of a burst applied to one creature, one row per hit with its damage and Critical
 * damage, then the totals and the wounds left. A hit whose Critical Effect throws the
 * target carries the thrown block with the GM's Move Token button (#767).
 */

import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { renderSheet } from '../../../stories/test-helpers';
import cardSrc from './assign-damage-burst-chat.hbs?raw';

/** One hit's thrown block (#767): `CriticalMovementView` in assign-damage-data.ts. */
interface MovementCtx {
    metres: number;
    direction: 'away' | 'scatter';
    scatter: number;
    targetUuid: string;
    targetName: string;
    attackerUuid: string;
    text: string;
    diagram: Array<{ n: number; x: number; y: number; rolled: boolean }>;
    diagramLabel: string;
}

interface BurstRow {
    location: string;
    damage: number;
    critical: number;
    effect: string;
    movement: MovementCtx | null;
}

interface BurstCardCtx {
    actorName: string;
    rows: BurstRow[];
    totals: { damage: number; critical: number };
    wounds: { value: number; max: number; critical: number };
    _gameSystemId: string;
}

const THROWN: MovementCtx = {
    metres: 2,
    direction: 'away',
    scatter: 0,
    targetUuid: 'Actor.heretic',
    targetName: 'Heretic',
    attackerUuid: 'Actor.shooter',
    text: 'Heretic is thrown 2 m directly away from the attack.',
    diagram: [],
    diagramLabel: '',
};

/** A three-hit burst on one creature; the last hit's Critical Effect throws it. */
function burst(gameSystem: string): BurstCardCtx {
    const rows: BurstRow[] = [
        { location: 'body', damage: 5, critical: 0, effect: '', movement: null },
        { location: 'rightArm', damage: 3, critical: 0, effect: '', movement: null },
        { location: 'body', damage: 0, critical: 2, effect: 'The target is blown backwards 1d5 metres.', movement: THROWN },
    ];
    return {
        actorName: 'Heretic',
        rows,
        totals: { damage: 8, critical: 2 },
        wounds: { value: 0, max: 8, critical: 2 },
        _gameSystemId: gameSystem,
    };
}

/** Render the card wrapped in a `.wh40k-rpg` ancestor so `tw-*` utilities apply. */
function renderCard(ctx: BurstCardCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.appendChild(renderSheet(cardSrc, ctx));
    return wrapper;
}

const meta: Meta<BurstCardCtx> = {
    title: 'Chat / Assign Damage — Apply All Hits',
};
export default meta;
type Story = StoryObj<BurstCardCtx>;

/** The rows, the totals, and the one thrown block under the hit that threw the target. */
async function assertBurst(root: HTMLElement): Promise<void> {
    await expect(root.querySelectorAll('[data-burst-row]')).toHaveLength(3);
    await expect(root.querySelector('[data-burst-total]')?.textContent).toContain('8');
    await expect(root.querySelectorAll('[data-crit-movement]')).toHaveLength(1);
    const block = root.querySelector<HTMLElement>('[data-crit-movement="away"]');
    await expect(block?.querySelector('[data-crit-movement-text]')?.textContent).toBe(THROWN.text);
    const button = block?.querySelector<HTMLButtonElement>('.roll-control__crit-move');
    await expect(button?.dataset['metres']).toBe('2');
    await expect(button?.dataset['tooltip']).toBe('Move the token as the Critical Effect says. It stops short of the first wall in its path.');
}

export const ThrownByTheLastHit: Story = {
    name: 'A burst whose last hit throws the target (#767)',
    render: () => renderCard(burst('dh2')),
    play: async ({ canvasElement }) => {
        await assertBurst(canvasElement);
    },
};

export const ThrownByTheLastHitRT: Story = {
    name: 'A burst whose last hit throws the target, Rogue Trader (#767)',
    render: () => renderCard(burst('rt')),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-burst-damage][data-wh40k-system="rt"]')).toBeTruthy();
        await assertBurst(canvasElement);
    },
};
