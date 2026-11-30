import type { Meta, StoryObj } from '@storybook/html-vite';
import { expect, within } from 'storybook/test';
import templateSrc from '../../../../src/templates/applications/cogitator-console.hbs?raw';
import { renderSheet } from '../../../../stories/test-helpers';

/** One menu row as the template consumes it (mirrors ConsoleEntryView). */
interface EntryView {
    index: number;
    label: string;
    kind: 'menu' | 'records' | 'command';
}

interface Args {
    title: string;
    sealed: boolean;
    lockLabel: string;
    entries: EntryView[];
    canGoBack: boolean;
    log: string[];
}

// Illustrative menu only: the console is content-agnostic and shows whatever a map's
// terminal tile declares.
const ROOT_MENU: EntryView[] = [
    { index: 0, label: 'Open crypt gate', kind: 'command' },
    { index: 1, label: 'Burial records', kind: 'records' },
    { index: 2, label: 'Maintenance', kind: 'menu' },
];

const meta = {
    title: 'Applications/CogitatorConsole',
    render: (args) => renderSheet(templateSrc, { ...args }),
    args: {
        title: 'Ossuary Cogitator',
        sealed: false,
        lockLabel: '',
        entries: ROOT_MENU,
        canGoBack: false,
        log: [],
    },
} satisfies Meta<Args>;
export default meta;

type Story = StoryObj<Args>;

/** The root menu: a command, a record set and a submenu, each a runnable row. */
export const RootMenu: Story = {
    play: ({ canvasElement }) => {
        const rows = canvasElement.querySelectorAll<HTMLButtonElement>('button[data-action="runEntry"]');
        void expect(rows.length).toBe(3);
        void expect([...rows].map((row) => row.dataset['kind'])).toEqual(['command', 'records', 'menu']);
        void expect(rows[2]?.dataset['index']).toBe('2');
        // No way back from the root, and no seal to break.
        void expect(canvasElement.querySelector('[data-action="back"]')).toBeNull();
        void expect(canvasElement.querySelector('[data-action="breakSeal"]')).toBeNull();
        void expect(within(canvasElement).getByText('Ossuary Cogitator')).toBeTruthy();
    },
};

/** Inside a submenu, with the commands sent so far logged. */
export const SubmenuWithLog: Story = {
    args: {
        entries: [
            { index: 0, label: 'Lumen strips off', kind: 'command' },
            { index: 1, label: 'Wake the sentries', kind: 'command' },
        ],
        canGoBack: true,
        log: ['Open crypt gate: command sent'],
    },
    play: ({ canvasElement }) => {
        void expect(canvasElement.querySelector('[data-action="back"]')).not.toBeNull();
        const log = canvasElement.querySelector('[data-wh40k-hook="cog-log"]');
        void expect(log?.textContent).toContain('Open crypt gate: command sent');
    },
};

/** A sealed terminal offers only its seal. */
export const Sealed: Story = {
    args: { sealed: true, lockLabel: 'locked', entries: ROOT_MENU },
    play: ({ canvasElement }) => {
        void expect(canvasElement.querySelector('[data-action="breakSeal"]')).not.toBeNull();
        void expect(canvasElement.querySelectorAll('[data-action="runEntry"]').length).toBe(0);
        void expect(canvasElement.textContent).toContain('Terminal locked');
    },
};

/** A terminal with no functions says so. */
export const EmptyMenu: Story = {
    args: { entries: [] },
    play: ({ canvasElement }) => {
        void expect(canvasElement.querySelectorAll('[data-action="runEntry"]').length).toBe(0);
        void expect(canvasElement.textContent).toContain('No functions on this terminal.');
    },
};
