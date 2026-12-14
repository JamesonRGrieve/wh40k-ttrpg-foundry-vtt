/** The elements that act on a click of their own: an action button, a link, or a form field. */
const CONTROL_SELECTOR = '[data-action], button, a[href], input, select, textarea';

/**
 * Whether a click on `container` landed on a control nested inside it, which handles the click itself.
 * A clickable row or header (open the item, toggle the panel) must then stay out of it: a draw, stow or
 * drop button on a weapon row must not also open the weapon's sheet. The container counts as a
 * control only when the click lands on it directly, never as its own nested control.
 */
export function isNestedControlClick(target: EventTarget | null, container: Element): boolean {
    if (!(target instanceof Element)) return false;
    const control = target.closest(CONTROL_SELECTOR);
    return control !== null && control !== container && container.contains(control);
}
