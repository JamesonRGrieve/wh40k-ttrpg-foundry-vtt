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
/**
 * Vite middleware that intercepts `/icons/...` requests and returns a tiny
 * inline SVG placeholder. The Storybook bundle does not ship Foundry's
 * `/icons/` static tree (we are no longer allowed to redistribute it), so
 * any template or story mock that references `icons/svg/d20.svg`,
 * `icons/skills/...`, etc. would otherwise 404 and render as a broken-image
 * placeholder in the captured screenshots. The placeholder keeps the layout
 * intact and visually communicates "icon was here" without leaking Foundry
 * assets — see the issue-198 / issue-201 / issue-205 regression history.
 */
function storyIconStubPlugin(): Plugin {
    // Single 32×32 amber-tinted disc. ~200 bytes; rendered as `image/svg+xml`.
    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <circle cx="16" cy="16" r="14" fill="rgba(212,175,55,0.25)" stroke="rgba(212,175,55,0.6)" stroke-width="1.5"/>
  <circle cx="16" cy="16" r="4" fill="rgba(212,175,55,0.6)"/>
</svg>`;
    return {
        name: 'wh40k-story-icon-stub',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url && /^\/icons\//.test(req.url)) {
                    res.setHeader('Content-Type', 'image/svg+xml');
                    res.setHeader('Cache-Control', 'public, max-age=3600');
                    res.end(svg);
                    return;
                }
                next();
            });
        },
        // Build-time equivalent — serve the same stub from the static preview
        // bundle so Playwright running against `pnpm build-storybook` output
        // gets the same behaviour.
        configurePreviewServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url && /^\/icons\//.test(req.url)) {
                    res.setHeader('Content-Type', 'image/svg+xml');
                    res.end(svg);
                    return;
                }
                next();
            });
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
    // Icons referenced as `/icons/...` URLs are not resolved by the Storybook
    // bundle — they fall back to broken-image alt text. Stories that need a
    // visible icon should use the registered icon helper which renders the
    // bundled inline SVG, not a Foundry-served URL.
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
            plugins: [storyChromeCssPlugin(), storyIconStubPlugin()],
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
