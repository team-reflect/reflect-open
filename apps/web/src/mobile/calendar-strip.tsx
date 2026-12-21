import { useEffect, useRef, type ReactElement } from 'react'
import { addDaysToIsoDate, getYearMonth } from '@reflect/utils'
import { getUserWeekStart } from '@reflect/core'
import { monthPickTarget, weekAtIndex } from '@reflect/app'
import { ChromeTopBar } from '@/mobile/chrome/chrome-top-bar.tsx'
import type { ChromePlus } from '@/mobile/chrome/screen-chrome.ts'
import { hapticImpactLight } from '@/mobile/haptics.ts'
import { useMobileServices } from '@/mobile/mobile-services.ts'
import { useDailyNoteDates } from '@/mobile/use-daily-note-dates.ts'
import { useWeekStrip } from '@/mobile/use-week-strip.ts'
import { WeekRow } from '@/mobile/week-row.tsx'
import { useStore } from '@/lib/use-store.ts'
import { sidebarVisible, useGraphMenu } from '@/mobile/sidebar.ts'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useRouterActions } from '@/routing/router.tsx'

interface CalendarStripProps {
  /**
   * The day the strip highlights: the route's selected day, or the target of
   * an in-flight carousel swipe, so the strip and month title lead the route.
   */
  date: string
  /**
   * Today's ISO date. The parent owns it, so the strip and the parent's
   * select logic share one value across midnight.
   */
  today: string
  /**
   * Bumped on an explicit re-arrival at the shown day (Daily tab tapped
   * while already there). It re-centers the strip with an unchanged `date`.
   */
  resetSeq: number
  onSelect: (date: string) => void
  plus: ChromePlus
}

/**
 * Reflect Classic's calendar strip: a month header over a pageable week row.
 * Swipes browse whole weeks and a tap selects a day. Browsing moves the
 * header month with the visible week; the strip snaps back to the
 * selection's week when the selection changes, so strip and carousel stay in
 * lockstep through `date`. The month title is a {@link MonthPicker}, and a
 * **Today** button shows when the selection is not today.
 */
export function CalendarStrip({
  date,
  today,
  resetSeq,
  onSelect,
  plus,
}: CalendarStripProps): ReactElement {
  const { haptics } = useMobileServices()
  const weekStartDay = useSetting('weekStartDay')
  const { navigate } = useRouterActions()
  const { scrollerRef, weekWindow, displayedWeekStart, showWeekOf } = useWeekStrip(
    date,
    weekStartDay,
  )
  const dailyNoteDates = useDailyNoteDates(
    weekWindow.start,
    addDaysToIsoDate(weekAtIndex(weekWindow, weekWindow.count - 1), 6),
  )

  // Header month: the selection's own month while its week is on screen;
  // while browsing, the visible week's dominant (middle-day) month.
  const selectionWeekStart = getUserWeekStart(date, weekStartDay)
  const headerDate =
    displayedWeekStart === selectionWeekStart ? date : addDaysToIsoDate(displayedWeekStart, 3)
  const showToday = date !== today

  const jumpToToday = (): void => {
    hapticImpactLight(haptics)
    onSelect(today)
    // Selecting today moves the strip only when `date` changes. Re-center, so
    // a browsed-away strip snaps back when the selection is already today.
    showWeekOf(today)
  }

  const sidebar = useStore(sidebarVisible)
  const graphMenu = useGraphMenu()

  const runAction = (id: string): void => {
    if (id === 'today') {
      jumpToToday()
    } else if (id === 'settings') {
      openSettings()
    } else {
      graphMenu.run(id)
    }
  }

  const openSettings = (): void => {
    hapticImpactLight(haptics)
    navigate({ kind: 'settings', page: 'main' })
  }

  const pickMonth = (picked: string): void => {
    const target = monthPickTarget(picked, date, today)
    onSelect(target)
    // Selecting the target moves the strip only when `date` changes. Picking
    // the selection's own month still snaps a browsed-away strip back.
    showWeekOf(target)
  }

  // An explicit re-arrival keeps `date`, so the follow effect keeps a
  // browsed-away strip in place. Re-center it here.
  const lastResetSeqRef = useRef(resetSeq)
  useEffect(() => {
    if (resetSeq === lastResetSeqRef.current) {
      return
    }
    lastResetSeqRef.current = resetSeq
    showWeekOf(date)
  }, [resetSeq, date, showWeekOf])

  return (
    <ChromeTopBar
      // On iPad the sidebar holds Settings, or the graph menu does while the
      // sidebar is hidden.
      leading={sidebar === null ? [{ id: 'settings', title: 'Settings', icon: 'settings' }] : []}
      trailing={[
        { id: 'today', title: 'Today', hidden: !showToday },
        ...(sidebar === false
          ? [{ id: 'graph', title: graphMenu.title, menu: graphMenu.items }]
          : []),
      ]}
      onAction={runAction}
      plus={plus}
      title={{
        kind: 'month',
        month: getYearMonth(headerDate),
        selected: getYearMonth(date),
        today: getYearMonth(today),
        onPick: pickMonth,
      }}
    >
      <div className="px-2 pb-1">
        <div ref={scrollerRef} data-scroll-x className="pager-x flex overflow-x-auto">
          {Array.from({ length: weekWindow.count }, (_, index) => {
            const weekStart = weekAtIndex(weekWindow, index)
            const weekEnd = addDaysToIsoDate(weekStart, 6)
            const contains = (day: string): boolean => day >= weekStart && day <= weekEnd
            return (
              <WeekRow
                key={weekStart}
                weekStart={weekStart}
                selectedDay={contains(date) ? date : null}
                todayDay={contains(today) ? today : null}
                dailyNoteDates={dailyNoteDates}
                onSelect={onSelect}
              />
            )
          })}
        </div>
      </div>
    </ChromeTopBar>
  )
}
