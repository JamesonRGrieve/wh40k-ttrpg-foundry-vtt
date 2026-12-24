const { fontStacks, stack } = require('./fonts.js');

// Gothic 40K design tokens — `:root` and theme-scoped CSS custom properties
// emitted via Tailwind's `addBase` plugin. Ports the legacy
// `src/css/abstracts/_gothic-theme.css` data block into Tailwind configuration
// without changing rendered output. Existing `var(--wh40k-foo)` consumers
// continue to work unchanged.
//
// Foundry V13+ uses .theme-light / .theme-dark on body. Light theme is the
// default and shares its values with `:root` (so anything outside Foundry's
// theme classes still gets sane defaults).

const palette = {
    '--wh40k-gold': '#d4af37',
    '--wh40k-gold-bright': '#ffd700',
    '--wh40k-gold-dark': '#b8941f',
    '--wh40k-gold-glow': 'rgba(212, 175, 55, 0.3)',
    '--wh40k-bronze': '#cd7f32',
    '--wh40k-bronze-dark': '#8b5a2b',
    '--wh40k-red': '#8b0000',
    '--wh40k-red-bright': '#dc143c',
    '--wh40k-red-dark': '#5a0000',
    '--wh40k-green': '#2d5a2d',
    '--wh40k-green-bright': '#4ade80',
    '--wh40k-accent-gold': '#d4a520',
    // Text on an --wh40k-accent-gold fill, which is the same in both themes (#651).
    '--wh40k-text-on-gold': '#0a0a0f',
    // The tile behind white-on-transparent icon art, which needs a dark ground on both themes (#651).
    '--wh40k-icon-tile': '#1a1510',
    '--wh40k-accent-combat': '#a82020',
    '--wh40k-accent-red': '#e74c3c',
    '--wh40k-accent-skills': '#2a7a9a',
    '--wh40k-accent-talents': '#a07818',
    '--wh40k-accent-equipment': '#3a5f5f',
    '--wh40k-accent-powers': '#6a2090',
    '--wh40k-accent-bio': '#6a5a4a',
    '--wh40k-accent-info': '#3498db',
    '--wh40k-accent-green': '#27ae60',
    '--wh40k-accent-green-bright': '#2ecc71',
    '--wh40k-accent-psychic': '#9b59b6',
    '--wh40k-color-gold': '#d4af37',
    '--wh40k-color-gold-dark': '#8b7015',
    '--wh40k-color-gold-light': '#e6c84a',
    '--wh40k-color-brass': '#b5a642',
    '--wh40k-color-crimson': '#8b0000',
    '--wh40k-color-success': '#2d5016',
    '--wh40k-color-warning': '#8b6914',
    '--wh40k-text-primary': '#e8e0d0',
    '--wh40k-text-secondary': '#b8a890',
    '--wh40k-bg-overlay-light': 'rgba(255, 255, 255, 0.05)',
    '--wh40k-bg-overlay-medium': 'rgba(0, 0, 0, 0.2)',
    '--wh40k-bg-input': 'rgba(0, 0, 0, 0.3)',
    '--wh40k-bg-paper': 'rgba(30, 25, 20, 0.9)',
    '--wh40k-bg-paper-light': 'rgba(40, 35, 28, 0.85)',
    '--wh40k-bg-subtle': 'rgba(50, 45, 35, 0.6)',
    '--wh40k-bg-translucent': 'rgba(30, 25, 20, 0.7)',
    '--wh40k-border-light': 'rgba(120, 100, 80, 0.4)',
    '--wh40k-border-medium': 'rgba(120, 100, 80, 0.6)',
};

// Built from the one set of stacks the Tailwind theme reads (tailwind/fonts.js, #709).
// Display and heading put Foundry's own Modesto Condensed first.
const typography = {
    '--wh40k-font-header': stack(fontStacks.header),
    '--wh40k-font-display': stack(["'Modesto Condensed'", ...fontStacks.display]),
    '--wh40k-font-heading': stack(["'Modesto Condensed'", ...fontStacks.heading]),
    '--wh40k-font-body': stack(fontStacks.body),
    '--wh40k-font-ui': stack(fontStacks.ui),
    '--wh40k-font-alt': stack(fontStacks.alt),
    '--wh40k-font-size-xs': '0.7rem',
    '--wh40k-font-size-sm': '0.8rem',
    '--wh40k-font-size-base': '0.9rem',
    '--wh40k-font-size-md': '1rem',
    '--wh40k-text-h3': '1.1rem',
};

const layout = {
    '--wh40k-space-xs': '4px',
    '--wh40k-space-sm': '8px',
    '--wh40k-space-md': '12px',
    '--wh40k-space-lg': '16px',
    '--wh40k-space-xl': '24px',
    '--wh40k-radius-sm': '2px',
    '--wh40k-radius-md': '4px',
    '--wh40k-radius-lg': '8px',
    '--wh40k-transition-fast': '150ms ease',
    '--wh40k-transition-base': '200ms ease',
    '--wh40k-transition-medium': '300ms ease',
};

const lightTheme = {
    '--wh40k-sheet-bg': 'rgba(250, 244, 233, 0.95)',
    // A sheet window's body: opaque, so the window behind never reads through (#694).
    '--wh40k-window-surface': 'rgb(250, 244, 233)',
    '--wh40k-panel-bg': 'rgba(255, 255, 255, 0.5)',
    '--wh40k-panel-bg-solid': 'rgba(255, 255, 255, 0.85)',
    '--wh40k-panel-bg-translucent': 'rgba(255, 255, 255, 0.35)',
    '--wh40k-panel-body-bg': 'rgba(255, 255, 255, 0.4)',
    '--wh40k-input-bg': 'rgba(255, 255, 255, 0.75)',
    '--wh40k-input-bg-focus': 'rgba(255, 255, 255, 0.9)',
    '--wh40k-text-dark': '#2a1a0a',
    '--wh40k-text-medium': '#3a2820',
    '--wh40k-text-muted': '#6a5a43',
    '--wh40k-text-subtle': '#8b7355',
    '--wh40k-border-color': 'rgba(120, 46, 34, 0.45)',
    '--wh40k-border-color-light': 'rgba(120, 46, 34, 0.25)',
    '--wh40k-border-color-strong': 'rgba(120, 46, 34, 0.7)',
    '--wh40k-border-accent': 'rgba(74, 55, 40, 0.3)',
    '--wh40k-shadow-soft': 'rgba(0, 0, 0, 0.05)',
    '--wh40k-shadow-medium': 'rgba(0, 0, 0, 0.12)',
    '--wh40k-text-shadow': 'rgba(255, 255, 255, 0.8)',
    '--wh40k-hud-item-bg': 'rgba(255, 255, 255, 0.4)',
    '--wh40k-circle-bg': 'radial-gradient(circle at 30% 30%, rgba(255, 255, 255, 0.85), rgba(210, 210, 210, 0.65))',
    '--wh40k-btn-bg': 'rgba(255, 255, 255, 0.4)',
    '--wh40k-btn-bg-hover': 'rgba(255, 255, 255, 0.6)',
    '--wh40k-accent-overlay': 'rgba(36, 107, 131, 0.12)',
    '--wh40k-accent-border': 'rgba(36, 107, 131, 0.25)',
    // Category accent label colours (#655): each ≥ 4.5:1 on its accent wash.
    '--wh40k-talents-primary': '#6e500c',
    '--wh40k-traits-primary': '#6a2090',
    '--wh40k-dynasty-primary': '#74560c',
    // Gold label text on panel washes (#260): ≥ 4.5:1 on the theme's panel.
    '--wh40k-accent-gold-text': '#6e500c',
    // Danger label text (#660, the Profane Object strip): ≥ 4.5:1 on a crimson wash.
    '--wh40k-danger-text': '#9e1c1c',
    // Its green counterpart, for a signed bonus on a panel.
    '--wh40k-success-text': '#1d6430',
};

const darkTheme = {
    '--wh40k-sheet-bg': 'rgba(30, 25, 22, 0.95)',
    // A sheet window's body: opaque, so the window behind never reads through (#694).
    '--wh40k-window-surface': 'rgb(30, 25, 22)',
    '--wh40k-panel-bg': 'rgba(40, 35, 30, 0.7)',
    '--wh40k-panel-bg-solid': 'rgba(45, 40, 35, 0.9)',
    '--wh40k-panel-bg-translucent': 'rgba(50, 45, 40, 0.5)',
    '--wh40k-panel-body-bg': 'rgba(35, 30, 25, 0.6)',
    '--wh40k-input-bg': 'rgba(50, 45, 40, 0.8)',
    '--wh40k-input-bg-focus': 'rgba(60, 55, 48, 0.9)',
    '--wh40k-text-dark': '#e8dcc8',
    '--wh40k-text-medium': '#d4c8b4',
    '--wh40k-text-muted': '#a89880',
    '--wh40k-text-subtle': '#8a7a6a',
    '--wh40k-border-color': 'rgba(180, 140, 100, 0.4)',
    '--wh40k-border-color-light': 'rgba(180, 140, 100, 0.25)',
    '--wh40k-border-color-strong': 'rgba(212, 175, 55, 0.5)',
    '--wh40k-border-accent': 'rgba(180, 140, 100, 0.35)',
    '--wh40k-shadow-soft': 'rgba(0, 0, 0, 0.2)',
    '--wh40k-shadow-medium': 'rgba(0, 0, 0, 0.35)',
    '--wh40k-text-shadow': 'rgba(0, 0, 0, 0.6)',
    '--wh40k-hud-item-bg': 'rgba(60, 55, 48, 0.6)',
    '--wh40k-circle-bg': 'radial-gradient(circle at 30% 30%, rgba(70, 65, 58, 0.85), rgba(50, 45, 40, 0.75))',
    '--wh40k-btn-bg': 'rgba(60, 55, 48, 0.5)',
    '--wh40k-btn-bg-hover': 'rgba(80, 72, 62, 0.6)',
    '--wh40k-accent-overlay': 'rgba(212, 175, 55, 0.08)',
    '--wh40k-accent-border': 'rgba(212, 175, 55, 0.2)',
    // Category accent label colours (#655): each ≥ 4.5:1 on its accent wash.
    '--wh40k-talents-primary': '#e0b84a',
    '--wh40k-traits-primary': '#c99be6',
    '--wh40k-dynasty-primary': '#d4a520',
    // Gold label text on panel washes (#260): ≥ 4.5:1 on the theme's panel.
    '--wh40k-accent-gold-text': '#e0b84a',
    // Danger label text (#660, the Profane Object strip): ≥ 4.5:1 on a crimson wash.
    '--wh40k-danger-text': '#f87171',
    '--wh40k-success-text': '#4ade80',
};

// Theme-invariant semantic tokens — same value in light and dark, applied to
// :root and both .theme-* selectors so any theme cascade still resolves them.
const semantic = {
    '--wh40k-wounds-primary': '#8b0000',
    '--wh40k-wounds-secondary': '#b63a2b',
    '--wh40k-wounds-bg': 'rgba(139, 0, 0, 0.08)',
    '--wh40k-wounds-border': 'rgba(139, 0, 0, 0.4)',
    '--wh40k-fate-primary': '#2563eb',
    '--wh40k-fate-bg': 'rgba(37, 99, 235, 0.08)',
    '--wh40k-fate-border': 'rgba(37, 99, 235, 0.4)',
    '--wh40k-corruption-primary': '#147058',
    '--wh40k-corruption-bg': 'rgba(20, 112, 88, 0.08)',
    '--wh40k-skills-primary': '#2a7a9a',
    '--wh40k-skills-secondary': '#3a9aba',
    '--wh40k-skills-bg': 'rgba(42, 122, 154, 0.08)',
    '--wh40k-skills-border': 'rgba(42, 122, 154, 0.4)',
    '--wh40k-combat-border': 'rgba(168, 32, 32, 0.4)',
    '--wh40k-talents-bg': 'rgba(160, 120, 24, 0.08)',
    '--wh40k-talents-border': 'rgba(160, 120, 24, 0.4)',
    '--wh40k-traits-bg': 'rgba(106, 32, 144, 0.08)',
    '--wh40k-equipment-bg': 'rgba(58, 95, 95, 0.08)',
    '--wh40k-equipment-border': 'rgba(58, 95, 95, 0.4)',
    '--wh40k-powers-primary': '#6a2090',
    '--wh40k-powers-secondary': '#8a40b0',
    '--wh40k-powers-bg': 'rgba(106, 32, 144, 0.08)',
    '--wh40k-powers-border': 'rgba(106, 32, 144, 0.4)',
    '--wh40k-dynasty-bg': 'rgba(212, 165, 32, 0.08)',
    '--wh40k-bio-border': 'rgba(106, 90, 74, 0.3)',
    '--wh40k-success-primary': '#2d5a2d',
    '--wh40k-success-secondary': '#4ade80',
    '--wh40k-success-bg': 'rgba(45, 90, 45, 0.1)',
    '--wh40k-warning-primary': '#d97706',
    '--wh40k-warning-secondary': '#fbbf24',
    '--wh40k-warning-bg': 'rgba(217, 119, 6, 0.1)',
    '--wh40k-danger-primary': '#dc2626',
    '--wh40k-danger-secondary': '#ef4444',
    '--wh40k-danger-bg': 'rgba(220, 38, 38, 0.1)',
};

// The chat message surface. Foundry paints every `.chat-message` as light
// parchment with dark text whatever the sheet theme, so the chat cards' tokens
// follow the message, not the body: on a dark-theme world the body's dark panel
// washes landed on parchment as a mid grey that no text colour could read on
// (the damage card's red label and Assign Damage button were ~1.3:1). The light
// theme's panel washes plus dark text tokens; every text value is ≥ 4.5:1 on
// parchment, whisper, emote and blind messages under each card wash.
const chatSurface = {
    ...lightTheme,
    '--wh40k-card-text': '#2a1a0a',
    '--wh40k-card-muted': '#5a4630',
    '--wh40k-text-bright': '#1a1008',
    '--wh40k-text-dark': '#2a1a0a',
    '--wh40k-text-medium': '#3a2820',
    '--wh40k-text-muted': '#5a4630',
    '--wh40k-text-secondary': '#5a4630',
    '--wh40k-card-gold': '#6e500c',
    // Text on a --wh40k-card-gold fill (a damage card's hit badge): light on the deep gold (#698).
    '--wh40k-card-gold-ink': '#fbf6ea',
    '--wh40k-accent-gold': '#6e500c',
    '--wh40k-talents-primary': '#6e500c',
    '--wh40k-bronze': '#74431a',
    '--wh40k-wounds-secondary': '#8e1c12',
    '--wh40k-danger-secondary': '#9e1c1c',
    '--wh40k-accent-red': '#9e1c1c',
    '--wh40k-success-secondary': '#1d6430',
    '--wh40k-accent-green': '#1d6430',
    '--wh40k-warning-secondary': '#7e4400',
    '--wh40k-powers-secondary': '#64288a',
    '--wh40k-accent-psychic': '#64288a',
    '--wh40k-accent-info': '#1c5a88',
};

// A dark card surface (chat cards drawn on a near-black panel). The element that
// paints the dark background declares `data-wh40k-surface="dark"`, and these
// tokens re-point what its children read back from the light chat surface: the
// dark theme's panel washes, the text tokens (the shared modifier-breakdown
// partial's `--wh40k-card-text` / `--wh40k-card-muted`, the theme text tokens)
// and the accent colours, plus the card's own text colour (Foundry's chat
// message colour is dark). Every text value is ≥ 4.5:1 on each dark card panel
// over either chat background.
const darkSurface = {
    ...darkTheme,
    'color': '#e8e4d9',
    '--wh40k-card-text': '#e8e4d9',
    '--wh40k-card-muted': '#b8ae9c',
    '--wh40k-text-bright': '#f2ead8',
    '--wh40k-text-dark': '#e8dcc8',
    '--wh40k-text-medium': '#d4c8b4',
    '--wh40k-text-muted': '#b8ae9c',
    '--wh40k-text-secondary': '#c8b8a0',
    '--wh40k-card-gold': '#e0b84a',
    // Text on a --wh40k-card-gold fill: dark on the bright gold (#698).
    '--wh40k-card-gold-ink': '#0a0a0f',
    '--wh40k-accent-gold': '#e0b84a',
    '--wh40k-talents-primary': '#e0b84a',
    '--wh40k-bronze': '#e0a060',
    '--wh40k-wounds-secondary': '#f07a6c',
    '--wh40k-danger-secondary': '#f87171',
    '--wh40k-accent-red': '#f87171',
    '--wh40k-success-secondary': '#4ade80',
    '--wh40k-accent-green': '#4ade80',
    '--wh40k-warning-secondary': '#fbbf24',
    '--wh40k-powers-secondary': '#c99be6',
    '--wh40k-accent-psychic': '#c99be6',
    '--wh40k-accent-info': '#7cc0f0',
    '--wh40k-border-color': 'rgba(180, 140, 100, 0.4)',
    '--wh40k-border-color-light': 'rgba(180, 140, 100, 0.25)',
};

// Rogue Trader frames its sheets and cards in void blue (tailwind.config.js
// `void-l20`, #5b8fc4) and keeps gold lettering, so it reads apart from the Dark
// Heresy bronze/gold lines. Only frame tokens move: panel outlines, dividers and
// the sidebar edge (`--wh40k-sidebar-accent`, read by sidebar-container.ts).
const rtFrame = {
    '--wh40k-sidebar-accent': '#5b8fc4',
    '--wh40k-border-color': 'rgba(91, 143, 196, 0.4)',
    '--wh40k-border-color-light': 'rgba(91, 143, 196, 0.25)',
    '--wh40k-border-color-strong': 'rgba(91, 143, 196, 0.6)',
    '--wh40k-border-accent': 'rgba(91, 143, 196, 0.35)',
};

// Wrapped in `@layer wh40k-tokens` to bypass Tailwind v3's addBase rule-merging:
// without the layer wrapper, addBase silently DROPS the `body.theme-dark` rule
// because it shares property names with the earlier `:root, body.theme-light`
// rule. The merge isn't aware that the selectors are disjoint and the values
// differ — so dark-theme tokens (`--wh40k-panel-bg` etc.) never reach the
// output and every panel renders with the light-theme parchment background.
// Wrapping in any custom @layer (or @media) gives the rules a unique parent
// and addBase emits them verbatim. The native `@layer` cascade ordering is
// fine here because the only consumers of these vars are `var(--wh40k-*)`
// references — no specificity contest with other layers.
module.exports = {
    '@layer wh40k-tokens': {
        ':root': {
            ...palette,
            ...typography,
            ...layout,
        },
        ':root, body.theme-light': lightTheme,
        'body.theme-dark': darkTheme,
        ':root, body.theme-light, body.theme-dark': semantic,
        '.chat-message': chatSurface,
        '[data-wh40k-surface="dark"]': darkSurface,
        '[data-wh40k-system="rt"]': rtFrame,
    },
};
