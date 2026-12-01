import { flushSync } from 'react-dom'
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
  /**
   * Removes the items from the list, in a React update.
   */
  remove: () => void
}

/**
 * Animates items out of a vertical list, then removes them: the items fade,
 * and the items after them close the gap. The items keep their size until
 * `remove` runs, so this also fits a virtualized list. A list runs one such
 * animation at a time; a second call removes its items at once.
 */
export async function leaveListItems({
  scroller,
  items,
  height,
  remove,
}: LeaveListItemsOptions): Promise<void> {
  const list = items.at(-1)?.parentElement
  if (!list || list.hasAttribute('data-leave-list')) {
    remove()
    return
  }
  // A shorter list pulls back a scroll offset near its end, so the items
  // before the leaving ones move down by that much.
  const maxOffset = Math.max(0, scroller.scrollHeight - height - scroller.clientHeight)
  const pull = Math.max(0, Math.min(height, scroller.scrollTop - maxOffset))
  list.style.setProperty('--leave-shift', `${-height}px`)
  list.style.setProperty('--leave-pull', `${pull}px`)
  list.dataset.leaveList = pull > 0 ? 'pull' : ''
  for (const item of items) {
    item.toggleAttribute('data-leaving', true)
  }
  const transitions = list
    .getAnimations({ subtree: true })
    .filter((animation) => animation instanceof CSSTransition)
  await Promise.allSettled(transitions.map((transition) => transition.finished))
  // The removal and the end of the leave styles paint together.
  // eslint-disable-next-line @eslint-react/dom-no-flush-sync
  flushSync(remove)
  for (const item of items) {
    item.toggleAttribute('data-leaving', false)
  }
  delete list.dataset.leaveList
  list.style.removeProperty('--leave-shift')
  list.style.removeProperty('--leave-pull')
}
