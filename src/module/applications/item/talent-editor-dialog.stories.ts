/**
 * Stories for TalentEditorDialog: the tabbed editor for a talent's prerequisites,
 * modifiers, situational modifiers and grants. The harness drives the real template
 * with the dialog's own draft functions, so Add, Remove and the tabs work here.
 */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect } from 'storybook/test';
import { initializeStoryHandlebars } from '../../../../stories/template-support';
import { renderSheet } from '../../../../stories/test-helpers';
import templateSrc from '../../../templates/dialogs/talent-editor-dialog.hbs?raw';
import {
    addDraftRow,
    draftFromTalent,
    isDraftListKey,
    readFormIntoDraft,
    removeDraftRow,
    type TalentDraft,
    type TalentEditorSource,
} from './talent-editor-draft.ts';

initializeStoryHandlebars();

type Section = 'prerequisites' | 'modifiers' | 'situational' | 'grants';

const TALENT: TalentEditorSource = {
    prerequisites: { text: 'BS 40', characteristics: { ballisticSkill: 40 }, skills: ['Dodge'], talents: [] },
    modifiers: {
        characteristics: { strength: 10 },
        skills: { dodge: 10 },
        combat: { attack: 10 },
        resources: { wounds: 2 },
        other: [{ key: 'movement', label: 'Movement', value: 1, mode: 'add' }],
        situational: { characteristics: [], skills: [{ key: 'dodge', value: 10, condition: 'While prone', icon: 'fa-moon' }], combat: [] },
    },
    grants: {
        skills: [{ name: 'Fixture Skill', specialization: '', level: 'plus10' }],
        talents: [],
        traits: [{ name: 'Fixture Trait', level: 2, uuid: '' }],
        specialAbilities: [],
    },
};

const OPTIONS = {
    characteristicOptions: [
        { value: 'ballisticSkill', label: 'Ballistic Skill' },
        { value: 'strength', label: 'Strength' },
        { value: 'willpower', label: 'Willpower' },
    ],
    skillOptions: [{ value: 'dodge', label: 'Dodge' }],
    combatOptions: [{ value: 'attack', label: 'Attack Bonus' }],
    resourceOptions: [{ value: 'wounds', label: 'Wounds' }],
    trainingLevelOptions: [
        { value: 'trained', label: 'Trained' },
        { value: 'plus10', label: '+10' },
    ],
};

/** The template's nested context, from the draft's `category.type` lists. */
function contextOf(draft: TalentDraft, section: Section): object {
    const groups: Record<Section, Record<string, object | string>> = { prerequisites: { text: draft.text }, modifiers: {}, situational: {}, grants: {} };
    for (const [key, rows] of Object.entries(draft.lists)) {
        const [category = '', type = ''] = key.split('.');
        groups[category as Section][type] = rows;
    }
    const sections = Object.fromEntries((['prerequisites', 'modifiers', 'situational', 'grants'] as const).map((id) => [id, id === section]));
    return { ...groups, ...OPTIONS, sections };
}

/** The dialog in a form, re-rendered from its draft on every Add, Remove and tab click. */
function renderEditor(initial: Section): HTMLElement {
    const form = document.createElement('form');
    form.className = 'wh40k-rpg';
    form.style.cssText = 'width: 700px; height: 650px;';
    const draft = draftFromTalent(TALENT);
    let section = initial;
    const paint = (): void => {
        form.replaceChildren(renderSheet(templateSrc, contextOf(draft, section)));
    };
    form.addEventListener('submit', (event) => event.preventDefault());
    form.addEventListener('click', (event) => {
        const button = (event.target as HTMLElement).closest<HTMLElement>('[data-action]');
        if (button === null) return;
        readFormIntoDraft(draft, Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, typeof value === 'string' ? value : ''])));
        const list = button.closest<HTMLElement>('div[data-category][data-type]') ?? button;
        const key = `${list.dataset['category'] ?? ''}.${list.dataset['type'] ?? ''}`;
        if (button.dataset['action'] === 'switchSection') section = button.dataset['section'] as Section;
        else if (isDraftListKey(key)) {
            if (button.dataset['action'] === 'addItem') addDraftRow(draft, key);
            else
                removeDraftRow(
                    draft,
                    key,
                    [...list.children].findIndex((row) => row.contains(button)),
                );
        }
        paint();
    });
    paint();
    return form;
}

const meta: Meta = { title: 'Item Sheets/TalentEditorDialog' };
export default meta;

type Story = StoryObj;

export const PrerequisitesTab: Story = { render: () => renderEditor('prerequisites') };

export const ModifiersTab: Story = { render: () => renderEditor('modifiers') };

export const SituationalTab: Story = { render: () => renderEditor('situational') };

export const GrantsTab: Story = { render: () => renderEditor('grants') };

/** Click a control that the last repaint may have replaced. */
function click(root: HTMLElement, selector: string): void {
    const el = root.querySelector<HTMLElement>(selector);
    if (el === null) throw new Error(`no ${selector}`);
    el.click();
}

export const RendersSectionTabs: Story = {
    render: () => renderEditor('prerequisites'),
    play: async ({ canvasElement }) => {
        for (const section of ['prerequisites', 'modifiers', 'situational', 'grants']) {
            // eslint-disable-next-line no-await-in-loop -- one ordered assertion per tab
            await expect(canvasElement.querySelector(`[data-action="switchSection"][data-section="${section}"]`), section).toBeTruthy();
        }
    },
};

export const ClicksModifiersSection: Story = {
    render: () => renderEditor('prerequisites'),
    play: async ({ canvasElement }) => {
        const hidden = (section: string): boolean | undefined =>
            canvasElement.querySelector(`div[data-section="${section}"]`)?.classList.contains('tw-hidden');
        await expect([hidden('prerequisites'), hidden('modifiers')]).toEqual([false, true]);
        click(canvasElement, '[data-action="switchSection"][data-section="modifiers"]');
        await expect([hidden('prerequisites'), hidden('modifiers')]).toEqual([true, false]);
    },
};

export const EveryAddButtonAddsARow: Story = {
    render: () => renderEditor('modifiers'),
    play: async ({ canvasElement }) => {
        const lists = [...canvasElement.querySelectorAll<HTMLElement>('div[data-category][data-type]')].map((list) => ({
            at: `[data-category="${list.dataset['category'] ?? ''}"][data-type="${list.dataset['type'] ?? ''}"]`,
            rows: list.children.length,
        }));
        await expect(lists).toHaveLength(15);
        for (const { at, rows } of lists) {
            click(canvasElement, `button[data-action="addItem"]${at}`);
            // eslint-disable-next-line no-await-in-loop -- each click repaints the form the next one reads
            await expect(canvasElement.querySelector(`div${at}`)?.children, at).toHaveLength(rows + 1);
        }
    },
};

export const TypedRowSurvivesTabsAndRemove: Story = {
    render: () => renderEditor('modifiers'),
    play: async ({ canvasElement }) => {
        const at = '[data-category="modifiers"][data-type="characteristics"]';
        const input = (name: string): HTMLInputElement | HTMLSelectElement | null => canvasElement.querySelector(`[name="modifiers.characteristics.${name}"]`);
        click(canvasElement, `button[data-action="addItem"]${at}`);
        const key = input('1.key');
        const value = input('1.value');
        if (key === null || value === null) throw new Error('the new row has no inputs');
        key.value = 'willpower';
        value.value = '5';
        click(canvasElement, '[data-action="switchSection"][data-section="grants"]');
        click(canvasElement, '[data-action="switchSection"][data-section="modifiers"]');
        await expect([input('1.key')?.value, input('1.value')?.value]).toEqual(['willpower', '5']);
        // Removing the first row leaves the typed one.
        click(canvasElement, `div${at} [data-action="removeItem"]`);
        await expect([input('0.key')?.value, input('0.value')?.value]).toEqual(['willpower', '5']);
        await expect(input('1.key')).toBeNull();
    },
};
