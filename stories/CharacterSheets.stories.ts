import type { Meta, StoryObj } from '@storybook/html-vite';
import Hbs from 'handlebars';
import { expect, within } from 'storybook/test';
import type { GameSystemId } from '../src/module/config/game-systems/types';
import npcTabSrc from '../src/templates/actor/npc/tab-npc.hbs?raw';
import headerSrc from '../src/templates/actor/player/header-dh.hbs?raw';
import biographyTabSrc from '../src/templates/actor/player/tab-biography.hbs?raw';
import overviewTabSrc from '../src/templates/actor/player/tab-overview.hbs?raw';
import tabsSrc from '../src/templates/actor/player/tabs.hbs?raw';
import { renderTemplate as renderTpl, type MockItem } from './mocks';
import { mockNpcSheetContext, mockPlayerSheetContext, type SheetContextLike } from './mocks/sheet-contexts';
import { initializeStoryHandlebars } from './template-support';

initializeStoryHandlebars();

const headerTemplate = Hbs.compile(headerSrc);
const tabsTemplate = Hbs.compile(tabsSrc);
const biographyTemplate = Hbs.compile(biographyTabSrc);
const overviewTemplate = Hbs.compile(overviewTabSrc);
const npcTemplate = Hbs.compile(npcTabSrc);

/** Story args alias the canonical sheet-context shape. */
type CharacterSheetArgs = SheetContextLike;

function buildPlayerArgs(systemId: GameSystemId): CharacterSheetArgs {
    return mockPlayerSheetContext({
        systemId,
        actorOverrides: {
            items: [
                {
                    _id: 'peer-1',
                    id: 'peer-1',
                    name: 'Peer (Arbites)',
                    img: 'icons/svg/book.svg',
                    type: 'peer',
                    isPeer: true,
                    system: { modifier: 10 },
                } as MockItem,
                {
                    _id: 'enemy-1',
                    id: 'enemy-1',
                    name: 'Enemy (Cultists)',
                    img: 'icons/svg/book.svg',
                    type: 'enemy',
                    isEnemy: true,
                    system: { modifier: -10 },
                } as MockItem,
            ],
            system: {
                bio: {
                    age: '31',
                    gender: 'Non-binary',
                    build: 'Lean',
                    complexion: 'Pale',
                    hair: 'Black',
                    eyes: 'Grey',
                    quirks: 'Meticulous note-taker.',
                    superstition: 'Recites the Litany of Accuracy before every shot.',
                    mementos: 'Worn Inquisitorial seal.',
                },
            },
        },
    });
}

function buildNpcArgs(): CharacterSheetArgs {
    return mockNpcSheetContext({ systemId: 'im' });
}

function renderCharacterSheet(args: CharacterSheetArgs, bodyTemplate: HandlebarsTemplateDelegate): HTMLElement {
    const template = Hbs.compile(`
        <div class="tw-grid tw-grid-cols-[280px_minmax(0,1fr)]">
            <aside class="wh40k-sidebar tw-flex tw-min-h-full tw-flex-col tw-bg-[var(--color-bg-secondary,#252525)]">
                ${headerTemplate(args)}
                ${tabsTemplate(args)}
            </aside>
            <main class="wh40k-body tw-min-w-0 tw-p-2">
                ${bodyTemplate(args)}
            </main>
        </div>
    `);
    return renderTpl(template, args);
}

const meta: Meta<CharacterSheetArgs> = {
    title: 'Actor/Character Sheets',
};

export default meta;
type Story = StoryObj<CharacterSheetArgs>;

export const DarkHeresy2Biography: Story = {
    args: buildPlayerArgs('dh2'),
    render: (args) => renderCharacterSheet(args, biographyTemplate),
    play: async ({ canvasElement }) => {
        const queries = within(canvasElement);
        await expect(queries.getByDisplayValue('Acolyte Vex')).toBeVisible();
        await expect(queries.getByText('Biography')).toBeVisible();
        await expect(queries.getByText('Character Journal')).toBeVisible();
        // A journal entry shows its description's plain text, read from the item's
        // `description.value` as the live sheet's items carry it.
        await expect(queries.getByText('Details from the latest investigation.')).toBeVisible();
    },
};

/**
 * The overview's XP buttons (Add XP, Party XP, Advance) size to their labels and wrap
 * as whole buttons onto a second line when the column is narrow; a label never breaks
 * across lines inside a squeezed button.
 */
export const DarkHeresy2OverviewXpButtons: Story = {
    args: { ...buildPlayerArgs('dh2'), isGM: true },
    render: (args) => renderCharacterSheet(args, overviewTemplate),
    play: async ({ canvasElement }) => {
        const buttons = [...canvasElement.querySelectorAll<HTMLElement>('[data-xp-actions] button')];
        await expect(buttons.map((button) => button.dataset['action'])).toEqual(['customXP', 'awardPartyXP', 'openAdvancement']);
        const styles = buttons.map((button) => {
            const style = getComputedStyle(button);
            return `${style.flexGrow}/${style.whiteSpace}`;
        });
        await expect(styles).toEqual(['0/nowrap', '0/nowrap', '0/nowrap']);
    },
};

export const ImperiumMaledictumBiography: Story = {
    args: buildPlayerArgs('im'),
    render: (args) => renderCharacterSheet(args, biographyTemplate),
    play: async ({ canvasElement }) => {
        const queries = within(canvasElement);
        await expect(queries.getByDisplayValue('House Varonius')).toBeVisible();
        await expect(queries.getByDisplayValue('Recover a lost ledger')).toBeVisible();
    },
};

export const ImperiumMaledictumNpc: Story = {
    name: 'Imperium Maledictum NPC',
    args: buildNpcArgs(),
    render: (args) => renderCharacterSheet(args, npcTemplate),
    play: async ({ canvasElement }) => {
        const queries = within(canvasElement);
        await expect(queries.getByDisplayValue('Cult Demagogue')).toBeVisible();
        await expect(queries.getByText('GM Tools')).toBeVisible();
        await expect(queries.getByText('Scale to Threat')).toBeVisible();
    },
};

/** The theme-relevant computed colours of every per-line-variant element in a frame. */
function themedColours(frame: Element): string[] {
    return Array.from(frame.querySelectorAll<HTMLElement>('[class*="dh2:"], [class*="rt:"]')).map((el) => {
        const style = getComputedStyle(el);
        return `${style.color}|${style.backgroundColor}|${style.borderBottomColor}|${style.borderTopColor}`;
    });
}

/**
 * Per-line theming (#596): a sheet stamps its line on its root as
 * `data-wh40k-system` and the context's `_gameSystemId`, which the `<line>:tw-*`
 * variants and `themeClassFor` read. The same sheet body on DH2 and on RT shows the
 * two lines' palettes.
 */
export const PerLineThemeDH2AndRT: Story = {
    name: 'Per-line theme — DH2 and RT side by side',
    render: () => {
        const root = document.createElement('div');
        for (const systemId of ['dh2', 'rt'] as const) {
            const args = { ...buildPlayerArgs(systemId), _gameSystemId: systemId };
            const frame = renderCharacterSheet(args, biographyTemplate);
            frame.classList.add('wh40k-rpg');
            frame.dataset['wh40kSystem'] = systemId;
            root.append(frame);
        }
        return root;
    },
    play: async ({ canvasElement }) => {
        const dh2 = canvasElement.querySelector('[data-wh40k-system="dh2"]');
        const rt = canvasElement.querySelector('[data-wh40k-system="rt"]');
        await expect(dh2).not.toBeNull();
        await expect(rt).not.toBeNull();
        const dh2Colours = dh2 === null ? [] : themedColours(dh2);
        const rtColours = rt === null ? [] : themedColours(rt);
        await expect(dh2Colours.length).toBeGreaterThan(0);
        await expect(rtColours.length).toBeGreaterThan(0);
        // The two lines' headers differ in what they render, so the palettes are compared
        // as sets: DH2 uses colours RT does not.
        const rtSet = new Set(rtColours);
        await expect(dh2Colours.some((colour) => !rtSet.has(colour))).toBe(true);
    },
};
