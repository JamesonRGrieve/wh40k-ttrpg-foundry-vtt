import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { BODY_LOCATIONS, type BodyLocationId } from '../../src/module/data/shared/body-locations.ts';
import { type BodyPlan, bodyPlanHit } from '../../src/module/rules/body-plan.ts';
import { normalizeBodyPart } from '../../src/module/rules/damage-type.ts';
import cardSrc from '../../src/templates/chat/assign-damage-chat.hbs?raw';
import { initializeStoryHandlebars } from '../template-support';
import { renderSheet } from '../test-helpers';

/**
 * The damage card for a creature with a homebrew body plan (#791). A hit on a
 * location the creature lacks lands on its Body, and the card says so. A Critical
 * Effect on a renamed location is read on the standard table, so the card offers the
 * GM the ruling: read the table one severity higher, or describe it to fit. The hit
 * comes from the same rule the damage path uses.
 */
initializeStoryHandlebars();

/** A body plan: every location standard unless `over` names it. */
function plan(over: Partial<Record<BodyLocationId, { label?: string; absent?: boolean }>>): BodyPlan {
    const locations = Object.fromEntries(
        BODY_LOCATIONS.map((id) => [id, { label: over[id]?.label ?? '', absent: over[id]?.absent ?? false }]),
    ) as BodyPlan['locations'];
    return { enabled: true, locations };
}

/** Render the card for a hit at `rolled` against `bodyPlan`, with `critical` Critical damage, in `system`. */
function render(bodyPlan: BodyPlan, rolled: BodyLocationId, critical: number, system = 'dh2'): HTMLElement {
    const hit = bodyPlanHit(bodyPlan, rolled);
    const root = document.createElement('div');
    root.className = 'wh40k-rpg';
    root.dataset['wh40kSystem'] = system;
    root.append(
        renderSheet(cardSrc, {
            actor: { name: 'Sump Worm', uuid: 'Actor.sumpWorm', system: { wounds: { value: 0, max: 14, critical }, fatigue: { value: 0, max: 4 } } },
            hit: { location: rolled, damageType: 'Rending' },
            bodyPlan: hit,
            struckLocation: hit.location,
            hasDamage: true,
            damageTaken: 0,
            hasCriticalDamage: critical > 0,
            criticalDamageTaken: critical,
            criticalEffect: 'The blow tears into the creature.',
            criticalRecord: critical > 0 ? { damageType: 'Rending', bodyPart: normalizeBodyPart(hit.location), severity: critical, effect: '' } : null,
        }),
    );
    return root;
}

const meta: Meta = { title: 'Chat Cards/AssignDamageBodyPlan' };
export default meta;
type Story = StoryObj;

/** A limbless worm struck on its right leg: the hit lands on the Body, and the card says why. */
export const HitMovedToBody: Story = {
    render: () => render(plan({ rightArm: { absent: true }, leftArm: { absent: true }, rightLeg: { absent: true }, leftLeg: { absent: true } }), 'rightLeg', 0),
    play: async ({ canvasElement }) => {
        const note = canvasElement.querySelector<HTMLElement>('[data-body-plan-folded]');
        await expect(note?.dataset['bodyPlanFolded']).toBe('rightLeg');
        await expect(note?.textContent).toContain('This creature has no Right Leg: the hit lands on the Body.');
        await expect(canvasElement.querySelector('h2')?.textContent).toContain('Body');
        await expect(canvasElement.querySelector('[data-body-plan-crit-ruling]')).toBeNull();
    },
};

/** A serpent's tail takes a Critical hit: the card names the Leg table and offers the next severity. */
export const RenamedLocationCritical: Story = {
    render: () => render(plan({ leftLeg: { label: 'Tail' } }), 'leftLeg', 3),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('h2')?.textContent).toContain('Tail');
        const ruling = canvasElement.querySelector<HTMLElement>('[data-body-plan-crit-ruling]');
        await expect(ruling?.textContent).toContain('This effect was read on the Leg table, which does not describe the Tail.');
        const button = ruling?.querySelector<HTMLButtonElement>('.roll-control__escalate-critical');
        await expect(button?.dataset).toMatchObject({ actorUuid: 'Actor.sumpWorm', damageType: 'Rending', location: 'leftLeg', severity: '3', label: 'Tail' });
        await expect(button?.textContent).toContain('Read severity 4');
    },
};

/** The same ruling in Rogue Trader, which reads the same tables; no button past the top severity. */
export const RenamedLocationAtTopSeverityRT: Story = {
    render: () => render(plan({ head: { label: 'Sensor cluster' } }), 'head', 10, 'rt'),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelector('[data-body-plan-crit-ruling]')?.textContent).toContain(
            'This effect was read on the Head table, which does not describe the Sensor cluster.',
        );
        await expect(canvasElement.querySelector('.roll-control__escalate-critical')).toBeNull();
    },
};
