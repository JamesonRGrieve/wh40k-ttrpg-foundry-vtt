/**
 * The docs hub's look: dark parchment-and-brass in keeping with the system's sheets.
 * Text and link colours keep at least WCAG AA contrast against their backgrounds
 * (body text #e8e4d9 on #14110d is about 15:1; links #e0b84a about 9:1).
 */
import { create } from 'storybook/theming';

export const guideTheme = create({
    base: 'dark',
    brandTitle: 'WH40K RPG for Foundry VTT — User guide',
    brandUrl: 'https://github.com/jamesonrgrieve/wh40k-ttrpg-foundry-vtt',
    brandTarget: '_self',

    colorPrimary: '#c9a227',
    colorSecondary: '#e0b84a',

    appBg: '#100d0a',
    appContentBg: '#14110d',
    appPreviewBg: '#14110d',
    appBorderColor: '#3a2f1f',
    appBorderRadius: 6,

    fontBase: '"Roboto", "Segoe UI", system-ui, sans-serif',
    fontCode: '"Roboto Mono", ui-monospace, monospace',

    textColor: '#e8e4d9',
    textInverseColor: '#14110d',
    textMutedColor: '#b8ae96',

    barTextColor: '#cfc6b0',
    barHoverColor: '#e0b84a',
    barSelectedColor: '#e0b84a',
    barBg: '#1b1712',

    inputBg: '#1f1a14',
    inputBorder: '#4a3c26',
    inputTextColor: '#e8e4d9',
    inputBorderRadius: 4,
});
