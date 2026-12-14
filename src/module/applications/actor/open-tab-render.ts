/**
 * Which parts of a tabbed actor sheet an update redraws (#747).
 *
 * An actor sheet is a header, the tab strip and one part per tab, of which one shows. An
 * update redraws the header, the strip and the open tab; the hidden tabs are left as they
 * were and redrawn when they are opened. A sheet's first render draws every part.
 */

/** The parts an update redraws: all but the tabs that are not open. With no open tab among the parts, all of them. Pure. */
export function openTabParts(parts: readonly string[], tabs: readonly string[], open: string | undefined): string[] {
    if (open === undefined || !parts.includes(open) || !tabs.includes(open)) return [...parts];
    return parts.filter((part) => part === open || !tabs.includes(part));
}

/**
 * The tabs whose content is out of date after a render drew `rendered`: those already out
 * of date and every hidden tab, less the ones just drawn. The open tab is current after
 * any update, so a render of another part alone leaves it as it was. Pure.
 */
export function staleTabs(stale: ReadonlySet<string>, tabs: readonly string[], rendered: readonly string[], open: string | undefined): Set<string> {
    return new Set(tabs.filter((tab) => !rendered.includes(tab) && (tab !== open || stale.has(tab))));
}
