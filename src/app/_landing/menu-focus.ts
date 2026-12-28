/**
 * The phone menu and the keyboard: what happens when focus moves out of the
 * header while the menu is open.
 *
 * The menu is a disclosure, so nothing traps focus in it, and Tab past its
 * last link goes on into the page. It used to stay open when that happened.
 * On a short screen (a phone on its side, a zoomed browser) the pinned header
 * and its open menu fill the window, so the control that had just taken
 * focus sat behind them: a keyboard user was typing into something they
 * could not see (WCAG 2.2, 2.4.11 Focus Not Obscured).
 *
 * Kept apart from the component, and free of React, so the unit suite can
 * drive it with a stand in for the document. There is no browser in that
 * suite. What needs one is in tests/e2e/landing.spec.mjs.
 */

type FocusSource = Pick<Document, 'addEventListener' | 'removeEventListener'>

/**
 * True when `target` is a node outside `header`. No target, or a target that
 * is not a node (the window), is not outside: only a real element that took
 * focus counts.
 */
export function isOutside(
  header: Pick<Node, 'contains'> | null,
  target: EventTarget | null,
): target is Node {
  if (header === null || target === null) return false
  if (typeof (target as { nodeType?: unknown }).nodeType !== 'number') return false
  return !header.contains(target as Node)
}

/**
 * Calls `onLeave` with the newly focused element whenever focus lands
 * outside the header. Returns the function that stops watching.
 *
 * It listens for focus arriving somewhere (focusin on the document), not for
 * focus leaving the header. A blur also fires when a tap lands on something
 * that takes no focus, which in Safari includes the Menu button itself, and
 * closing on that would let the tap's own click open the menu straight back.
 * Focus that arrives outside the header has really left it.
 */
export function watchFocusLeaving(
  doc: FocusSource,
  header: () => Pick<Node, 'contains'> | null,
  onLeave: (focused: Node) => void,
): () => void {
  const onFocusIn = (event: Event) => {
    if (isOutside(header(), event.target)) onLeave(event.target)
  }
  doc.addEventListener('focusin', onFocusIn)
  return () => doc.removeEventListener('focusin', onFocusIn)
}

/**
 * True when a control is not wholly in view below the pinned header: part of
 * it is under the header, or above or below the window.
 */
export function isObscured(
  control: { top: number; bottom: number },
  headerBottom: number,
  viewportHeight: number,
): boolean {
  return control.top < headerBottom || control.bottom > viewportHeight
}
