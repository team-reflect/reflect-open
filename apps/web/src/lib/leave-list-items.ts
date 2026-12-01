import './leave-list-items.css'

interface LeaveListItemsOptions {
  /**
   * The element that scrolls the list.
   */
  scroller: HTMLElement
  /**
   * The items that leave: one run of siblings, in document order.
   */
  items: readonly HTMLElement[]
  /**
   * The height (px) that the list loses with the items.
   */
  height: number
}

/**
 * Animates items out of a vertical list: the items fade, and the items after
 * them close the gap. Resolves when the animation ends; the caller then
 * removes the items. The items keep their size, so this also fits a
 * virtualized list. A list runs one such animation at a time.
 */
export async function leaveListItems({
  scroller,
  items,
  height,
}: LeaveListItemsOptions): Promise<void> {
  const list = items.at(-1)?.parentElement
  if (!list || list.querySelector(':scope > [data-leaving]') !== null) {
    return
  }
  // A shorter list pulls back a scroll offset near its end, so the items
  // before the leaving ones move down by that much.
  const maxOffset = Math.max(0, scroller.scrollHeight - height - scroller.clientHeight)
  const pull = Math.max(0, Math.min(height, scroller.scrollTop - maxOffset))
  list.style.setProperty('--leave-shift', `${-height}px`)
  list.style.setProperty('--leave-pull', `${pull}px`)
  for (const item of items) {
    item.dataset.leaving = pull > 0 ? 'pull' : ''
  }
  const transitions = list
    .getAnimations({ subtree: true })
    .filter((animation) => animation instanceof CSSTransition)
  await Promise.allSettled(transitions.map((transition) => transition.finished))
}
