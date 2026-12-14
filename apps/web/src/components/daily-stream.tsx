import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Virtualizer, type VirtualizerHandle } from 'virtua'
import { NotePane } from '@/components/note-pane.tsx'
import type { NoteEditorHandle } from '@/editor/note-editor.tsx'
import { dailyPath, formatDayLabel } from '@reflect/core'
import {
  createDayWindow,
  dateAtIndex,
  extendDayWindowBack,
  indexOfDate,
  neighborDate,
} from '@reflect/app'
import { cn } from '@/lib/utils.ts'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useToday } from '@/lib/use-today.ts'
import { useSetFocusedDailyDate } from '@/providers/focused-daily-provider.tsx'
import { useScreenEntry, useScreenScroll } from '@/routing/router.tsx'
import { clamp } from '@ocavue/utils'

/**
 * The size guess virtua uses for a row it has not measured yet.
 */
export const ESTIMATED_DAY_HEIGHT = 220

interface DailyStreamProps {
  /**
   * The day to anchor to, or the live local day for the `today` route.
   */
  target: { kind: 'today' } | { kind: 'date'; date: string }
}

/**
 * The reading gutter (`.reflect-content-gutter` in styles/index.css): a
 * `padding-inline` applied inside a full-width element, so the side gutters
 * belong to the element and a click anywhere across a row focuses its note.
 * The normal-note editor reuses the class (route-content.tsx).
 *
 * An ordinary class, not a `px-*` utility: on the editor it must out-cascade the
 * un-layered `.reflect-editor` padding reset, which every `@layer utilities` rule
 * loses to regardless of order.
 */
const CONTENT_GUTTER = 'reflect-content-gutter'

/**
 * A virtualized chronological run of days, past above and future below. Every
 * day is a virtual note: a visible row mounts the editor lazily
 * (`createIfMissing`), so a day becomes a real `daily/*.md` only when edited.
 * Offscreen rows unmount and flush through the save pipeline's final-flush path.
 * The window is a range around today that grows back only when an arrival lands
 * before it, so index to date is pure offset math.
 */
export function DailyStream({ target }: DailyStreamProps): ReactElement {
  const { arrivalSeq, arrivalFocusEditor, entryId } = useScreenEntry()
  const { saveScroll, loadScroll } = useScreenScroll()
  const virtualizerRef = useRef<VirtualizerHandle>(null)
  // The window anchors at today-on-mount and only grows back, when an arrival
  // lands before it.
  const today = useToday()
  const [dayWindow, setDayWindow] = useState(() => createDayWindow(today))
  // Rows derive their date from the index; the array only tells virtua how many
  // rows exist.
  const data = useMemo(() => Array.from({ length: dayWindow.count }), [dayWindow.count])
  const [scrollIndex, setScrollIndex] = useState<number>(dayWindow.anchorIndex)
  const [focusIndex, setFocusIndex] = useState<number>(dayWindow.anchorIndex)
  const targetDate = target.kind === 'today' ? today : target.date
  const dateFormat = useSetting('dateFormat')

  // targetDate is read at arrival time, not reacted to. On the `today` route
  // it follows this component's live clock (the value that paints the today
  // highlight), but midnight drift alone is not a navigation. The next real
  // arrival (⌘D, a link) reads the fresh value and anchors to the new day.
  const targetDateRef = useRef(targetDate)
  useLayoutEffect(() => {
    targetDateRef.current = targetDate
  }, [targetDate])

  // Mirrored like targetDate: the focus request belongs to the arrival that
  // bumped `arrivalSeq`, so the anchor effect reads it through a ref. A later
  // flag clear without an arrival (a no-op ⌘[ at the bottom of the stack) must
  // not re-anchor a stream nobody navigated.
  const arrivalFocusEditorRef = useRef(arrivalFocusEditor)
  useLayoutEffect(() => {
    arrivalFocusEditorRef.current = arrivalFocusEditor
  }, [arrivalFocusEditor])

  // Only the day navigated to receives focus, once per navigation, so a row
  // that scrolls offscreen and back never steals focus. Capture arrivals (⌘D,
  // the sidebar's Daily notes row; the router's `arrivalFocusEditor`) put the
  // caret at the end of the day's content, every other arrival at the start.
  // The slot is consumed when the editor mounts and focuses, not at render
  // time, so a virtualizer re-render before the lazy load completes keeps it.
  const focusPendingRef = useRef<{ date: string; selection: 'start' | 'end' } | null>(null)
  const consumeFocus = useCallback(() => {
    focusPendingRef.current = null
  }, [])

  // The route stays on the day navigated to, but focus moves between rows, and
  // the context sidebar must describe the focused day.
  const setFocusedDailyDate = useSetFocusedDailyDate()

  // Cross-note arrow navigation (ArrowUp at the top of a day goes to the end of
  // the previous day; ArrowDown at the bottom goes to the start of the next).
  // The neighbor's editor may be unmounted, so a registry of mounted handles
  // plus one pending-focus slot applies the caret position when its row
  // registers. Independent of the `⌘D` path (`focusPendingRef`).
  const dayHandlesRef = useRef(new Map<string, NoteEditorHandle>())
  const pendingFocusRef = useRef<{ date: string; position: 'start' | 'end' } | null>(null)

  const focusDay = useCallback((handle: NoteEditorHandle, position: 'start' | 'end') => {
    handle.focus()
    // meowdown's setSelection also scrolls the caret into view.
    handle.setSelection(position)
  }, [])

  const registerHandle = useCallback(
    (date: string, handle: NoteEditorHandle | null) => {
      if (handle === null) {
        dayHandlesRef.current.delete(date)
        return
      }
      dayHandlesRef.current.set(date, handle)
      const pending = pendingFocusRef.current
      if (pending?.date === date) {
        pendingFocusRef.current = null
        focusDay(handle, pending.position)
      }
    },
    [focusDay],
  )

  // The date heading is chrome outside the editor, so a click on it would land
  // nowhere. The listener lives on the H2 itself: every other part of the row
  // already belongs to the editor's click-to-focus area via the content gutter.
  const handleSubjectClick = useCallback(
    (date: string) => {
      // No selection guard: the heading is unselectable chrome (the global
      // `user-select: none`), so there is no copy gesture to protect, and
      // mousedown on it leaves an editor selection standing, so gating on
      // `getSelection()` would swallow these clicks.
      const mounted = dayHandlesRef.current.get(date)
      if (mounted) {
        focusDay(mounted, 'start')
        return
      }
      // The lazy editor has not mounted yet: queue the focus for
      // `registerHandle`. Click fires after the container's pointerdown clear,
      // so the slot survives to the mount.
      pendingFocusRef.current = { date, position: 'start' }
    },
    [focusDay],
  )

  const handleExitBoundary = useCallback(
    (date: string, direction: 'up' | 'down'): boolean => {
      const target = neighborDate(dayWindow, date, direction === 'up' ? -1 : 1)
      if (target === null) {
        // Window edge: hand the key back so the editor no-ops.
        return false
      }
      const position: 'start' | 'end' = direction === 'up' ? 'end' : 'start'
      const mounted = dayHandlesRef.current.get(target)
      if (mounted) {
        focusDay(mounted, position)
        return true
      }
      // Scrolling the row into the rendered range mounts it, and
      // `registerHandle` applies the queued focus.
      pendingFocusRef.current = { date: target, position }
      virtualizerRef.current?.scrollToIndex(indexOfDate(dayWindow, target), {
        align: direction === 'up' ? 'end' : 'start',
      })
      return true
    },
    [dayWindow, focusDay],
  )

  // Re-anchor on every explicit arrival (`arrivalSeq` bumps even when ⌘D is
  // pressed while already on today, where the router clears the entry's saved
  // position; `entryId` covers back/forward between entries whose routes
  // resolve to the same day). A restored entry carries its saved day; a fresh
  // navigation anchors to the target day.
  //
  // A layout effect, not a passive one: virtua applies an imperative scroll in a
  // pre-paint microtask, so the target day is pinned before the first frame
  // instead of the window top painting and then lurching down.
  useLayoutEffect(() => {
    const target = targetDateRef.current
    const saved = loadScroll()
    const restored = typeof saved === 'object' ? saved : null
    const extended = extendDayWindowBack(dayWindow, restored?.key ?? target)
    if (extended !== dayWindow) {
      // The effect re-runs on the grown window to anchor there. Tracked indices
      // move with it.
      const added = extended.anchorIndex - dayWindow.anchorIndex
      setScrollIndex((index) => index + added)
      setFocusIndex((index) => index + added)
      setDayWindow(extended)
      return
    }
    if (restored !== null) {
      // A restored arrival also cancels any focus still pending from a prior
      // navigation the user backed out of before that day's editor mounted (both
      // the ⌘D autofocus and a queued cross-note boundary focus). The day would
      // otherwise steal focus when its row scrolls into view.
      focusPendingRef.current = null
      pendingFocusRef.current = null
      virtualizerRef.current?.scrollToIndex(indexOfDate(dayWindow, restored.key), {
        align: 'start',
        offset: restored.offset,
      })
      return
    }
    pendingFocusRef.current = null
    focusPendingRef.current = {
      date: target,
      selection: arrivalFocusEditorRef.current ? 'end' : 'start',
    }
    virtualizerRef.current?.scrollToIndex(indexOfDate(dayWindow, target), { align: 'start' })
  }, [arrivalSeq, entryId, dayWindow, loadScroll])

  // Save the day at the viewport top and how far into it the viewport starts.
  const saveDayScroll = useCallback(
    (scrollTop: number) => {
      const virtualizer = virtualizerRef.current
      if (!virtualizer) return
      const index = virtualizer.findItemIndex(scrollTop)
      saveScroll({
        key: dateAtIndex(dayWindow, index),
        offset: scrollTop - virtualizer.getItemOffset(index),
      })
    },
    [dayWindow, saveScroll],
  )

  const onScrollOffset = useCallback((offset: number) => {
    const scrollIndex = virtualizerRef.current?.findItemIndex(offset)
    if (scrollIndex == null) return
    setScrollIndex(scrollIndex)
  }, [])

  const keepMounted = useMemo(() => {
    const keepMounted = new Set<number>()
    for (const referenceIndex of [focusIndex, scrollIndex]) {
      for (let delta = -3; delta <= 3; delta++) {
        keepMounted.add(clamp(referenceIndex + delta, 0, dayWindow.count - 1))
      }
    }
    return Array.from(keepMounted).sort()
  }, [focusIndex, scrollIndex, dayWindow.count])

  return (
    <div
      data-testid="daily-stream"
      className="h-full overflow-auto"
      onScroll={(event) => saveDayScroll(event.currentTarget.scrollTop)}
      // An explicit click/touch picks its own focus target, so a focus still
      // pending for an unmounted day must not steal the caret later. Typing is
      // deliberately not a cancel: ⌘D-then-type still lands focus in today.
      onPointerDownCapture={() => {
        focusPendingRef.current = null
        pendingFocusRef.current = null
      }}
    >
      <Virtualizer
        ref={virtualizerRef}
        data={data}
        itemSize={ESTIMATED_DAY_HEIGHT}
        bufferSize={2 * ESTIMATED_DAY_HEIGHT}
        keepMounted={keepMounted}
        // Every growth is followed by a scroll to a day, which virtua's prepend
        // compensation could land after and undo (seen in Chromium, so Windows'
        // WebView2). Rows measured before a growth keep their sizes at their old
        // indices, now earlier days, until they remount.
        shift={false}
        onScroll={onScrollOffset}
      >
        {(_, index) => {
          const date = dateAtIndex(dayWindow, index)
          const isToday = date === today
          // Past days hug their content; today and future days reserve most of
          // a viewport of writing room. ISO dates compare lexically.
          const isPast = date < today
          const pendingFocus = focusPendingRef.current
          const focusSelection =
            pendingFocus !== null && pendingFocus.date === date ? pendingFocus.selection : null
          const autoFocus = focusSelection !== null
          return (
            <section
              key={date}
              data-index={index}
              data-print-path={dailyPath(date)}
              className="border-b border-border py-6"
              onFocusCapture={() => {
                setFocusedDailyDate(date)
                setFocusIndex(index)
              }}
            >
              <h2
                className={cn(
                  'reflect-daily-subject mb-3',
                  CONTENT_GUTTER,
                  isToday && 'text-accent',
                )}
                onClick={() => handleSubjectClick(date)}
              >
                {formatDayLabel(date, dateFormat)}
              </h2>
              <NotePane
                path={dailyPath(date)}
                dailyDate={date}
                registerHandle={registerHandle}
                onExitBoundary={handleExitBoundary}
                autoFocus={autoFocus}
                autoFocusSelection={focusSelection ?? 'start'}
                onAutoFocused={consumeFocus}
                gutterClassName={CONTENT_GUTTER}
                editorClassName={isPast ? 'min-h-[100px]' : 'min-h-[60vh]'}
              />
            </section>
          )
        }}
      </Virtualizer>
      <div aria-hidden className="h-60" />
    </div>
  )
}
