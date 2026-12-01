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
   * Removes the items from the list, in an update that renders before the
   * next paint, as a store update does.
   */
  remove: () => void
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
  const last = items.at(-1)
  const list = last?.parentElement
  if (!last || !list || list.hasAttribute('data-leave-list')) {
    remove()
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
  const leavingBottom = last.getBoundingClientRect().bottom
  for (const sticky of list.querySelectorAll<HTMLElement>('[data-leave-sticky]')) {
    const parent = sticky.parentElement
    if (!parent) {
      continue
    }
    const rect = sticky.getBoundingClientRect()
    const parentRect = parent.getBoundingClientRect()
    const topMove = parentRect.top >= leavingBottom ? pull - height : pull
    const bottomMove = parentRect.bottom >= leavingBottom ? pull - height : pull
    const stickyLine = scrollerTop + Number.parseFloat(getComputedStyle(sticky).top)
    const top = Math.max(
      parentRect.top + topMove,
      Math.min(stickyLine, parentRect.bottom + bottomMove - rect.height),
    )
    sticky.style.setProperty('--leave-stick', `${top - rect.top - topMove}px`)
  }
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
  remove()
  for (const item of items) {
    item.toggleAttribute('data-leaving', false)
  }
  delete list.dataset.leaveList
  list.style.removeProperty('--leave-shift')
  list.style.removeProperty('--leave-pull')
}
