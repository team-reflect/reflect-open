import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { isModEvent } from '@meowdown/core'
import type { ListSelection } from '@/lib/selection/use-list-selection.ts'
import type { ModClickEvent } from '@/hooks/use-note-link-navigation.ts'
import { useOwnerWindow } from '@/windows/owner-window.ts'
import { noop } from '@ocavue/utils'

export interface AllNotesKeyboardOptions {
  selection: ListSelection
  /**
   * The note paths in render order, the selection's keys resolve against these.
   */
  orderedPaths: readonly string[]
  /**
   * Open a note (Enter in place, ⌘Enter in a new window).
   */
  onOpen: (path: string, event?: ModClickEvent) => void
  /**
   * Ask to trash the selection (⌘⌫).
   */
  onRequestTrash: () => void
  /**
   * The All Notes surface; shortcuts back off when focus is outside it.
   */
  rootRef: RefObject<HTMLElement | null>
  /**
   * Bring a row into view after a keyboard move (Reflect Classic scrolls the selection).
   */
  scrollToIndex: (index: number) => void
}

/**
 * Elements that own their own keyboard nav, the shortcuts back off entirely.
 */
const OWNS_KEYS = '[role="menu"], [role="dialog"], [role="listbox"], input, textarea'

/**
 * The All Notes view's keyboard shortcuts (Reflect Classic parity), bound to one
 * `document` keydown listener for the screen's life, so they work without first
 * clicking into the list. Mirrors {@link import('@/lib/tasks/use-task-keyboard.ts').useTaskKeyboard}
 * with a smaller map: no inline editor, no add or complete.
 *
 * Plain ⌫/Delete is deliberately not bound, so a stray keypress cannot
 * bulk-trash. ⌘⌫ asks the screen to confirm first.
 *
 * The listener backs off when focus sits outside the surface, and inside it for
 * a control that owns the key: the Custom filter combobox, a portaled menu, or
 * the trash-confirm dialog.
 *
 * The listener registers once; a ref carries the latest render's closure.
 */
export function useAllNotesKeyboard({
  selection,
  orderedPaths,
  onOpen,
  onRequestTrash,
  rootRef,
  scrollToIndex,
}: AllNotesKeyboardOptions): void {
  const handlerRef = useRef<(event: KeyboardEvent) => void>(noop)
  const indexByPath = useMemo(
    () => new Map(orderedPaths.map((path, index) => [path, index])),
    [orderedPaths],
  )
  useEffect(() => {
    handlerRef.current = (event) => {
      // Respect anything a focused widget already handled (e.g. the combobox's
      // own arrow/Escape navigation).
      if (event.defaultPrevented) {
        return
      }
      const target = event.target instanceof Element ? event.target : null
      // Focus outside the surface keeps its own keys; `body`/no-focus and elements
      // inside the surface drive the shortcuts.
      const root = rootRef.current
      if (
        root !== null &&
        target !== null &&
        target !== root.ownerDocument.body &&
        !root.contains(target)
      ) {
        return
      }
      // Back off for a focused control inside the surface that owns the key.
      if (target?.closest(OWNS_KEYS) != null) {
        return
      }
      const mod = isModEvent(event)
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const delta = event.key === 'ArrowDown' ? 1 : -1
        if (event.shiftKey) {
          selection.extend(delta)
        } else {
          selection.move(delta)
        }
        const key = selection.activeKey()
        if (key !== null) {
          scrollToIndex(indexByPath.get(key) ?? -1)
        }
      } else if (mod && (event.key === 'a' || event.key === 'A')) {
        event.preventDefault()
        selection.selectAll()
      } else if (event.key === 'Enter') {
        // A focused control owns Return (the New note / Trash buttons, a filter
        // tab, a row's own indicator/subject), let it activate, don't also open
        // a note. The surface root and the list body aren't controls, so the
        // keyboard flow (arrow to a row, Return to open) still works.
        if (target?.closest('button, a, [role="button"], [role="link"]') != null) {
          return
        }
        // Return opens the first selected note (render order).
        const firstSelected = orderedPaths.find((path) => selection.isSelected(path))
        if (firstSelected !== undefined) {
          event.preventDefault()
          onOpen(firstSelected, event)
        }
      } else if (mod && event.key === 'Backspace') {
        if (selection.selectedCount > 0) {
          event.preventDefault()
          onRequestTrash()
        }
      } else if (event.key === 'Escape') {
        if (selection.selectedCount > 0) {
          event.preventDefault()
          selection.clear()
        }
      }
    }
  })

  const ownerWindow = useOwnerWindow()
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => handlerRef.current(event)
    const ownerDocument = ownerWindow.document
    ownerDocument.addEventListener('keydown', listener)
    return () => ownerDocument.removeEventListener('keydown', listener)
  }, [ownerWindow])
}
