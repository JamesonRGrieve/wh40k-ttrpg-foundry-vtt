/**
 * Storybook story for the Statistics-tab panels whose headers were unified to
 * the shared panel.hbs scaffold (#238): Specialist Skills + Talents. Rendered
 * together (empty state) so the heading treatment can be compared at a glance —
 * both should now show the same gradient + display-font header as the
 * Characteristics / Skills / Traits panels.
 *
 * A second story fills the Specialist Skills panel with an NPC's stored
 * specialisation rows (#725).
 *
 * Values fixed for screenshot-diff stability (no Math.random).
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { renderSheet } from '../../../../stories/test-helpers';
import specialistSrc from './skills-specialist-panel.hbs?raw';
import talentSrc from './talent-panel.hbs?raw';

initializeStoryHandlebars();

/** One training pip of a specialisation row, as `_augmentSkillData` attaches it. */
interface TrainingPip {
    /** The rank the box stands for, 1–4. */
    key: number;
    label: string;
    tooltip: string;
    active: boolean;
}

/** One specialisation row of the panel, in the shape the sheet's specialist feed emits. */
interface SpecialistRow {
    name: string;
    skillKey: string;
    /** The row's stored position, or blank for the skill's own row. */
    entryIndex: string;
    current: number;
    breakdown: string;
    isFavorite: boolean;
    trainingIndicators: TrainingPip[];
}

interface SpecialistGroup {
    label: string;
    charShort: string;
    advanced: boolean;
    entries: SpecialistRow[];
}

/** One talent row, in the shape the sheet's talent feed emits. */
interface TalentRow {
    id: string;
    name: string;
    fullName: string;
    img: string;
    tooltipText: string;
    isFavorite: boolean;
    system: { tier: number; category: string; stackable: boolean; rank: number };
}

interface StatsHeadingsCtx {
    skillLists: { specialist: Array<[string, SpecialistGroup]> };
    talents: TalentRow[];
    talentsCount: number;
    inEditMode: boolean;
    isNPC?: boolean;
}

function renderPanels(ctx: StatsHeadingsCtx): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.classList.add('wh40k-rpg');
    wrapper.dataset['wh40kSystem'] = 'dh2';
    wrapper.style.maxWidth = '420px';
    wrapper.appendChild(renderSheet(specialistSrc, ctx));
    wrapper.appendChild(renderSheet(talentSrc, ctx));
    return wrapper;
}

const meta: Meta<StatsHeadingsCtx> = {
    title: 'Actor/Character/StatsTabHeadings',
};
export default meta;
type Story = StoryObj<StatsHeadingsCtx>;

export const UnifiedHeaders: Story = {
    name: 'Specialist Skills + Talents share the panel.hbs header (#238)',
    args: {
        skillLists: { specialist: [] },
        talents: [],
        talentsCount: 0,
        inEditMode: false,
    },
    render: (args) => renderPanels(args),
};

const RANK_LABELS = ['T', '+10', '+20', '+30'] as const;

/** The four rank pips, lit up to `rank`. */
function pips(rank: number): TrainingPip[] {
    return RANK_LABELS.map((label, index) => ({ key: index + 1, label, tooltip: label, active: rank > index }));
}

function specialistRow(skillKey: string, entryIndex: string, name: string, rank: number, current: number): SpecialistRow {
    return { name, skillKey, entryIndex, current, breakdown: `${name}: ${current}`, isFavorite: false, trainingIndicators: pips(rank) };
}

/**
 * An NPC's stored specialisations (#725). The NPC sheet fed this panel an empty
 * list, so an imported NPC's specialisation rows were stored and never shown.
 * Each row now prints its name, its rank pips and its own target, and its roll
 * button carries the stored position the roll reads the entry back by; the
 * skill's own row carries none and rolls the skill.
 */
export const NpcSpecialisationRows: Story = {
    name: 'NPC specialisation rows show and carry their roll position (#725)',
    args: {
        skillLists: {
            specialist: [
                [
                    'commonLore',
                    {
                        label: 'Common Lore',
                        charShort: 'Int',
                        advanced: false,
                        entries: [specialistRow('commonLore', '0', 'Imperium', 1, 35), specialistRow('commonLore', '1', 'Tech', 4, 65)],
                    },
                ],
                [
                    'trade',
                    {
                        label: 'Trade',
                        charShort: 'Int',
                        advanced: false,
                        entries: [specialistRow('trade', '', 'Armourer', 2, 45)],
                    },
                ],
            ],
        },
        talents: [],
        talentsCount: 0,
        inEditMode: false,
    },
    render: (args) => renderPanels(args),
    play: async ({ canvasElement }) => {
        const scope = within(canvasElement);
        const names = scope.getAllByTestId('skill-name').map((el) => el.textContent.trim());
        await expect(names).toEqual(['Imperium', 'Tech', 'Armourer']);

        const row = (skill: string, index: string): HTMLElement => {
            const el = canvasElement.querySelector<HTMLElement>(`[data-skill="${skill}"][data-index="${index}"]`);
            if (el === null) throw new Error(`no specialisation row ${skill}[${index}]`);
            return el;
        };
        const rollButton = (el: HTMLElement): HTMLElement => {
            const button = el.querySelector<HTMLElement>('[data-action="roll"]');
            if (button === null) throw new Error('row has no roll button');
            return button;
        };

        // Each row prints its own target, not the skill's.
        await expect(row('commonLore', '0').textContent).toContain('35');
        await expect(row('commonLore', '1').textContent).toContain('65');

        // The roll button names the skill and the entry's stored position.
        const tech = rollButton(row('commonLore', '1'));
        await expect(tech.dataset['rollType']).toBe('skill');
        await expect(tech.dataset['rollTarget']).toBe('commonLore');
        await expect(tech.dataset['specialty']).toBe('1');
        await expect(rollButton(row('commonLore', '0')).dataset['specialty']).toBe('0');

        // The skill's own row sends no position, so it rolls the skill.
        await expect(rollButton(row('trade', '')).dataset['specialty']).toBe('');

        // The fourth rank lights all four pips; the first lights one.
        await expect(row('commonLore', '1').querySelectorAll('span.active')).toHaveLength(4);
        await expect(row('commonLore', '0').querySelectorAll('span.active')).toHaveLength(1);
    },
};

/** In edit mode an NPC's rank boxes are buttons that name the row and the rank they set (#815). */
export const NpcSpecialisationEdit: Story = {
    name: "An NPC's specialisation ranks are buttons in edit mode (#815)",
    args: { ...NpcSpecialisationRows.args, inEditMode: true, isNPC: true },
    render: (args) => renderPanels(args),
    play: async ({ canvasElement }) => {
        const boxes = [...canvasElement.querySelectorAll<HTMLElement>('[data-skill="commonLore"][data-index="1"] [data-action="setSkillLevel"]')];
        await expect(boxes.map((box) => [box.tagName, box.dataset['skill'], box.dataset['index'], box.dataset['level']])).toEqual(
            ['1', '2', '3', '4'].map((level) => ['BUTTON', 'commonLore', '1', level]),
        );
        const first = [...canvasElement.querySelectorAll<HTMLElement>('[data-skill="commonLore"][data-index="0"] [data-action="setSkillLevel"]')];
        await expect(first.map((box) => box.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    },
};

/** A character's ranks come from advancement, so edit mode leaves its boxes as labels. */
export const CharacterSpecialisationEdit: Story = {
    name: "A character's specialisation ranks stay read-only in edit mode (#815)",
    args: { ...NpcSpecialisationRows.args, inEditMode: true, isNPC: false },
    render: (args) => renderPanels(args),
    play: async ({ canvasElement }) => {
        await expect(canvasElement.querySelectorAll('[data-action="setSkillLevel"]')).toHaveLength(0);
        await expect(canvasElement.querySelectorAll('span.active')).toHaveLength(7);
    },
};

function talentRow(id: string, name: string, tier: number): TalentRow {
    return {
        id,
        name,
        fullName: name,
        img: 'icons/svg/book.svg',
        tooltipText: name,
        isFavorite: false,
        system: { tier, category: 'general', stackable: false, rank: 1 },
    };
}

/** Talent names start beside their icon, and a long one is cut before the tier badge (#815). */
export const TalentNames: Story = {
    name: 'Talent names line up on the left (#815)',
    args: {
        skillLists: { specialist: [] },
        talents: [talentRow('talent-a', 'Short Talent', 1), talentRow('talent-b', 'A talent with a name far too long to fit on one line of the panel', 2)],
        talentsCount: 2,
        inEditMode: true,
        isNPC: true,
    },
    render: (args) => renderPanels(args),
    play: async ({ canvasElement }) => {
        const names = within(canvasElement).getAllByTestId('talent-name');
        await expect(names).toHaveLength(2);
        await expect(canvasElement.querySelectorAll('[data-action="itemDelete"]')).toHaveLength(2);
        // No layout engine in the Vitest plays: positions are checked where the story is laid out.
        if (names.every((el) => el.clientWidth === 0)) return;
        // Where the text itself starts, measured from its button's left edge.
        const offsets = names.map((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return Math.abs(range.getBoundingClientRect().left - el.getBoundingClientRect().left);
        });
        await expect(Math.max(...offsets)).toBeLessThan(6);
        await expect(names.map((el) => el.scrollWidth > el.clientWidth)).toEqual([false, true]);
    },
};
