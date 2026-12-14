/**
 * The Font Awesome glyphs the stories show (#753).
 *
 * Foundry serves Font Awesome Pro as a web font, which this repo cannot ship. The free
 * icon packages are a dependency, so Storybook draws each `<i class="fas fa-…">` from
 * their outlines: the icon's shape is a CSS mask filled with the text colour. A Pro-only
 * icon gets a plain diamond, so a button never looks empty.
 */

/** One icon as the Font Awesome packages export it: `[width, height, aliases, unicode, path]`. */
export interface IconDefinitionLike {
    iconName: string;
    icon: readonly [number, number, ReadonlyArray<string | number>, string, string | readonly string[]];
}

/** The glyph an icon without an outline of its own gets. */
const FALLBACK = 'diamond';

/** The custom properties holding an icon's outline and its width in ems. */
function glyph({ icon: [width, height, , , path] }: IconDefinitionLike): string {
    const shape = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${width} ${height}'><path d='${
        typeof path === 'string' ? path : path.join(' ')
    }'/></svg>`;
    return `--fa-glyph:url("data:image/svg+xml,${encodeURIComponent(shape)}");--fa-width:${(width / height).toFixed(3)}em`;
}

/** Every name an icon answers to: its own and its older ones (`gear`, `cog`). */
function namesOf({ iconName, icon }: IconDefinitionLike): string[] {
    return [iconName, ...icon[2].filter((alias): alias is string => typeof alias === 'string')];
}

/** The stylesheet for the icons whose name is in `used`. Pure. */
export function fontAwesomeCss(solid: readonly IconDefinitionLike[], regular: readonly IconDefinitionLike[], used: ReadonlySet<string>): string {
    const fallback = solid.find((icon) => icon.iconName === FALLBACK);
    const rules = [
        `:is(.fa,.fas,.far,.fab,.fa-solid,.fa-regular,.fa-brands){display:inline-block;font-style:normal;line-height:1;${
            fallback === undefined ? '' : glyph(fallback)
        }}`,
        `:is(.fa,.fas,.far,.fab,.fa-solid,.fa-regular,.fa-brands)::before{content:'';display:inline-block;width:var(--fa-width);height:1em;vertical-align:-0.125em;background:currentColor;-webkit-mask:var(--fa-glyph) center/contain no-repeat;mask:var(--fa-glyph) center/contain no-repeat}`,
    ];
    const add = (icons: readonly IconDefinitionLike[], prefix: string): void => {
        for (const icon of icons) {
            const names = namesOf(icon).filter((name) => used.has(name));
            if (names.length > 0) rules.push(`${names.map((name) => `${prefix}.fa-${name}`).join(',')}{${glyph(icon)}}`);
        }
    };
    // One class more than the base rule's, so an icon's own outline wins over the fallback.
    add(solid, ':is(.fa,.fas,.fa-solid)');
    add(regular, ':is(.far,.fa-regular)');
    return rules.join('\n');
}

/** The icon names a source text mentions (`fa-gear` → `gear`). */
export function iconNamesIn(source: string): string[] {
    return Array.from(source.matchAll(/\bfa-([a-z0-9]+(?:-[a-z0-9]+)*)/g), ([, name = '']) => name);
}
