import { mergeConfig, type Plugin } from 'vite';
import type { StorybookConfig } from '@storybook/html-vite';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// ESM `__dirname` shim — Storybook loads `main.ts` as an ES module.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import postcss from 'postcss';
import postcssNested from 'postcss-nested';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import remarkGfm from 'remark-gfm';
import { far } from '@fortawesome/free-regular-svg-icons';
import { fas } from '@fortawesome/free-solid-svg-icons';
import { fontAwesomeCss, iconNamesIn } from '../stories/font-awesome-css';

// Absolute paths for the Storybook-specific Tailwind profile + chrome stylesheet.
// The chrome stylesheet replaces Foundry's `foundry2.css` (which we are no longer
// allowed to redistribute). It is compiled here with its OWN Tailwind config so
// the main app's `tw-` prefix and `.wh40k-rpg` important scope don't interfere.
const STORY_CHROME_CSS = path.resolve(__dirname, '../stories/css/foundry-chrome.css');
const STORY_TAILWIND_CONFIG = path.resolve(__dirname, '../tailwind.storybook.config.js');

/**
 * Vite plugin that intercepts imports of `stories/css/foundry-chrome.css` and
 * compiles them through a dedicated PostCSS pipeline using
 * `tailwind.storybook.config.js`. Every other CSS file (including the main
 * `src/css/entry.css`) continues to flow through Vite's normal PostCSS step
 * configured below, which uses the main `tailwind.config.js` automatically.
 *
 * This isolation matters: the main app's Tailwind config uses
 * `prefix: 'tw-'` and `important: '.wh40k-rpg'`, both of which would break
 * the chrome stylesheet's `@apply bg-... text-...` directives. Running a
 * second Tailwind pass via a per-file plugin keeps both configs pure.
 */
/** The stylesheet `.storybook/main.ts` fills with the Font Awesome glyphs the sources name (#753). */
const STORY_FONT_AWESOME_CSS = path.resolve(__dirname, '../stories/css/font-awesome.css');

/** Every `fa-…` name the templates, modules and stories mention. */
async function usedIconNames(): Promise<Set<string>> {
    const names = new Set<string>();
    for (const dir of ['../src/templates', '../src/module', '../stories']) {
        const root = path.resolve(__dirname, dir);
        for (const file of await fs.readdir(root, { recursive: true })) {
            if (!/\.(hbs|ts)$/.test(file)) continue;
            for (const name of iconNamesIn(await fs.readFile(path.join(root, file), 'utf8'))) names.add(name);
        }
    }
    return names;
}

function storyFontAwesomePlugin(): Plugin {
    return {
        name: 'wh40k-story-font-awesome',
        enforce: 'pre',
        async load(id) {
            if (id.split('?')[0] !== STORY_FONT_AWESOME_CSS) return null;
            return fontAwesomeCss(Object.values(fas), Object.values(far), await usedIconNames());
        },
    };
}

function storyChromeCssPlugin(): Plugin {
    return {
        name: 'wh40k-story-chrome-css',
        enforce: 'pre',
        async load(id) {
            // `id` may carry a `?import` / `?inline` suffix; strip it before comparing.
            const cleanId = id.split('?')[0];
            if (cleanId !== STORY_CHROME_CSS) return null;
            const css = await fs.readFile(STORY_CHROME_CSS, 'utf8');
            const result = await postcss([
                postcssNested(),
                tailwindcss({ config: STORY_TAILWIND_CONFIG }),
                autoprefixer(),
            ]).process(css, { from: STORY_CHROME_CSS, to: STORY_CHROME_CSS });
            // Return compiled CSS as a CSS module that Vite will inject as a <style>.
            // Wrapping in a default-exported empty string keeps the ESM shape Vite
            // expects from a `.css` module while letting `import '…/foundry-chrome.css'`
            // trigger the side-effect of style injection.
            return {
                code: result.css,
                map: result.map ? result.map.toString() : null,
            };
        },
    };
}

const config: StorybookConfig = {
    // The published Storybook is the system's docs hub (GitHub Pages, see
    // .github/workflows/docs.yml). Its top level is the user guide for players
    // and GMs (`docs/guide/*.mdx`, titled `Guide/…`). Everything aimed at
    // developers sits under one `Dev/` root via `titlePrefix`, which also
    // prefixes story ids with `dev-`:
    //   - `stories/` — the historical story convention plus the developer docs
    //     (`stories/dev-docs/*.mdx`, wrapping the Markdown in `docs/`);
    //   - co-located `*.stories.ts` under `src/module/` (the symmetry-coverage
    //     convention — every sheet/dialog gets a sibling story);
    //   - co-located stories under `src/templates/` (panel-only stories that
    //     target an .hbs partial directly). Without this entry Storybook silently
    //     misses them and Playwright specs that hit those story slugs get a
    //     "Couldn't find story matching ..." page — see the issue-190 history.
    stories: [
        '../docs/guide/*.mdx',
        { directory: '../stories', files: '**/*.@(mdx|stories.@(js|ts))', titlePrefix: 'Dev' },
        { directory: '../src/module', files: '**/*.stories.@(js|ts)', titlePrefix: 'Dev' },
        { directory: '../src/templates', files: '**/*.stories.@(js|ts)', titlePrefix: 'Dev' },
    ],
    // Foundry's compiled `foundry2.css`, `mce.css`, and the rest of
    // `.foundry-release/public/` are NOT bundled. The Storybook deployment
    // ships chrome styling that this repo authors itself (see
    // `stories/css/foundry-chrome.css` and `tailwind.storybook.config.js`).
    // Images named by a Foundry path (`icons/…`) get drawn placeholders
    // (`stories/story-art.ts`), and `<i class="fas fa-…">` glyphs come from the
    // free Font Awesome packages (`stories/font-awesome-css.ts`).
    // Screenshots the user guide shows (captured from the Tier B runs), served at guide-images/.
    staticDirs: [{ from: '../docs/guide/images', to: '/guide-images' }],
    // MDX compiles CommonMark only; remark-gfm adds the GitHub tables the guide is written in.
    addons: [
        {
            name: '@storybook/addon-docs',
            options: { mdxPluginOptions: { mdxCompileOptions: { remarkPlugins: [remarkGfm] } } },
        },
        '@storybook/addon-a11y',
    ],
    framework: {
        name: '@storybook/html-vite',
        options: {},
    },
    async viteFinal(viteConfig) {
        return mergeConfig(viteConfig, {
            plugins: [storyChromeCssPlugin(), storyFontAwesomePlugin()],
            css: {
                postcss: {
                    plugins: [postcssNested(), tailwindcss(), autoprefixer()],
                },
            },
            assetsInclude: ['**/*.hbs'],
        });
    },
};

export default config;
