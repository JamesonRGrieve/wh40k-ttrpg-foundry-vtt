/**
 * Placeholder art for the stories (#753).
 *
 * Mock documents name Foundry's own art (`icons/svg/item-bag.svg`), which Storybook does
 * not ship. An image that cannot load such a path gets a drawn placeholder: a figure for
 * a portrait, a plain plaque for anything else. The `src` a play reads is left as
 * authored. An image with any other broken source stays broken, so a real fault shows.
 */

const FRAME = `<rect x='1' y='1' width='62' height='62' rx='6' fill='#2b2620' stroke='#a8894a' stroke-width='2'/>`;
const FIGURE = `<circle cx='32' cy='24' r='11' fill='#a8894a'/><path d='M10 60a22 22 0 0 1 44 0z' fill='#a8894a'/>`;
const PLAQUE = `<path d='M32 14l18 18-18 18-18-18z' fill='none' stroke='#a8894a' stroke-width='4'/>`;

function art(shape: string): string {
    return `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' width='256' height='256' viewBox='0 0 64 64'>${FRAME}${shape}</svg>`,
    )}`;
}

/** The placeholder for an image path Foundry would serve, or null for any other path. Pure. */
export function placeholderArt(src: string): string | null {
    const served = /^\/?(?:icons|systems|modules)\//.test(src);
    return served ? art(/portrait|mystery-man|cowled|token/i.test(src) ? FIGURE : PLAQUE) : null;
}

/** Give every image that fails to load its placeholder. Load errors do not bubble, so this listens on the way down. */
export function installStoryArt(root: Document): void {
    root.addEventListener(
        'error',
        (event) => {
            const image = event.target;
            if (!(image instanceof HTMLImageElement) || image.srcset !== '') return;
            const placeholder = placeholderArt(image.getAttribute('src') ?? '');
            if (placeholder !== null) image.srcset = `${placeholder} 1x`;
        },
        true,
    );
}
