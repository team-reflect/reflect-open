import type { MaybePromise } from '@reflect/utils'
import './leave-list-items.css'

interface LeaveListItemsOptions {
  /**
   * The element that scrolls the list.
   */
  scroller: HTMLElement
  /**
   * The items that leave: one run of siblings.
   */
  items: readonly HTMLElement[]
  /**
   * The height (px) that the list loses with the items.
   */
  height: number
  /**
   * Removes the items from the list. When it returns or resolves, the items
   * are out of the list's data, in an update that renders before the next
   * paint, as a store update does (a `setState` outside a React event does
   * not). The list must not scroll while it runs.
   */
  remove: () => MaybePromise<void>
}

/**
 * Animates items out of a vertical list, then removes them: the items fade,
 * and the items after them close the gap. The items keep their size until
 * `remove` runs. A list runs one such animation at a time; a second call
 * removes its items at once.
 */
export async function leaveListItems({
  scroller,
  items,
  height,
  remove,
}: LeaveListItemsOptions): Promise<void> {
  const first = items[0]
  const list = first?.parentElement
  if (!first || !list || list.hasAttribute('data-leave-list')) {
    await remove()
    return
  }
  // A shorter list pulls back a scroll offset near its end, so the items
  // before the leaving ones move down by that much.
  const maxOffset = Math.max(0, scroller.scrollHeight - height - scroller.clientHeight)
  const pull = Math.max(0, Math.min(height, scroller.scrollTop - maxOffset))
  // A sticky element moves with its item, so it gets the offset that puts it
  // where it sticks once the items are removed: at the sticky line, inside
  // its parent.
  const scrollerTop = scroller.getBoundingClientRect().top
  const leavingTop = first.getBoundingClientRect().top
  for (const sticky of list.querySelectorAll<HTMLElement>('[data-leave-sticky]')) {
    const parent = sticky.parentElement
    if (!parent) {
      continue
    }
    const rect = sticky.getBoundingClientRect()
    const parentRect = parent.getBoundingClientRect()
    const topMove = parentRect.top > leavingTop ? pull - height : pull
    const bottomMove = parentRect.bottom > leavingTop ? pull - height : pull
    const stickyLine = scrollerTop + Number.parseFloat(getComputedStyle(sticky).top)
    const top = Math.max(
      parentRect.top + topMove,
      Math.min(stickyLine, parentRect.bottom + bottomMove - rect.height),
    )
    sticky.style.setProperty('--leave-stick', `${top - rect.top - topMove}px`)
  }
  list.style.setProperty('--leave-shift', `${-height}px`)
  list.style.setProperty('--leave-pull', `${pull}px`)
  list.setAttribute('data-leave-list', pull > 0 ? 'pull' : '')
  for (const item of items) {
    item.toggleAttribute('data-leaving', true)
  }
  const transitions = list
    .getAnimations({ subtree: true })
    .filter((animation) => animation instanceof CSSTransition)
  await Promise.allSettled(transitions.map((transition) => transition.finished))
  try {
    await remove()
  } finally {
    for (const item of items) {
      item.toggleAttribute('data-leaving', false)
    }
    list.removeAttribute('data-leave-list')
  }
}
