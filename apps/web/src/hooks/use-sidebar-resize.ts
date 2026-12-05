import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  clampSidebarWidth,
  CONTEXT_SIDEBAR_WIDTH_RANGE,
  SIDEBAR_WIDTH_RANGE,
  type SidebarWidthRange,
} from '@reflect/core'
import { getIsComposing } from '@meowdown/core'
import {
  useContextSidebarWidth,
  useSettingsService,
  useSidebarWidth,
} from '@/providers/settings-provider.tsx'

/**
 * How far one arrow-key press moves the divider, in CSS pixels.
 */
const KEYBOARD_STEP_PX = 16

/**
 * Pointer travel before a press counts as a drag. A shorter press is a click
 * and keeps the saved preference.
 */
const DRAG_ACTIVATE_PX = 3

/**
 * The center note pane never gives up more than this to the rails.
 */
export const EDITOR_MIN_WIDTH_PX = 360

/**
 * Tailwind's `lg` breakpoint. CSS hides the context aside below it.
 */
const CONTEXT_BREAKPOINT_PX = 1024

export type ResizableSidebarPanel = 'workspace' | 'context'

/**
 * DOM ids of the AppShell asides, for the separators' `aria-controls`.
 */
export const SIDEBAR_PANEL_IDS: Record<ResizableSidebarPanel, string> = {
  workspace: 'workspace-sidebar',
  context: 'context-sidebar',
}

interface PanelSpec {
  /**
   * The window edge the panel hugs. It decides which drag direction widens it.
   */
  readonly side: 'left' | 'right'
  readonly settingsKey: 'sidebarWidth' | 'contextSidebarWidth'
  /**
   * The root CSS variable the AppShell's width class reads.
   */
  readonly cssVariable: string
  readonly range: SidebarWidthRange
  /**
   * The other rail's landmark label, measured when computing drag room.
   */
  readonly otherAsideLabel: string
}

const PANEL_SPECS: Record<ResizableSidebarPanel, PanelSpec> = {
  workspace: {
    side: 'left',
    settingsKey: 'sidebarWidth',
    cssVariable: '--sidebar-width',
    range: SIDEBAR_WIDTH_RANGE,
    otherAsideLabel: 'Context',
  },
  context: {
    side: 'right',
    settingsKey: 'contextSidebarWidth',
    cssVariable: '--context-sidebar-width',
    range: CONTEXT_SIDEBAR_WIDTH_RANGE,
    otherAsideLabel: 'Workspace',
  },
}

/**
 * What each rail renders at a given viewport width.
 */
export interface EffectiveSidebarWidths {
  workspace: number
  context: number
}

/**
 * The single source of truth for rendered rail widths. Settings keep the
 * preferred widths; this derives what the viewport can honor. It reserves
 * {@link EDITOR_MIN_WIDTH_PX} for the note pane and scales both rails down
 * proportionally when they do not fit. A rail never shrinks below its range
 * minimum: on a tiny window the editor gives way instead. The context rail
 * counts against the budget only at viewports where CSS shows it.
 */
export function effectiveSidebarWidths(
  viewportWidth: number,
  preferredWorkspace: number,
  preferredContext: number,
): EffectiveSidebarWidths {
  const workspace = clampSidebarWidth(SIDEBAR_WIDTH_RANGE, preferredWorkspace)
  const context = clampSidebarWidth(CONTEXT_SIDEBAR_WIDTH_RANGE, preferredContext)
  const contextVisible = viewportWidth >= CONTEXT_BREAKPOINT_PX
  const budget = Math.max(0, viewportWidth - EDITOR_MIN_WIDTH_PX)
  const total = workspace + (contextVisible ? context : 0)
  if (total <= budget) {
    return { workspace, context }
  }
  const scale = budget / total
  return {
    workspace: Math.max(SIDEBAR_WIDTH_RANGE.min, Math.floor(workspace * scale)),
    context: contextVisible
      ? Math.max(CONTEXT_SIDEBAR_WIDTH_RANGE.min, Math.floor(context * scale))
      : context,
  }
}

interface DragState {
  pointerId: number
  startX: number
  startWidth: number
  /**
   * The widest this drag may go: the range max, minus what the viewport lacks.
   */
  cap: number
  /**
   * Set once travel passes {@link DRAG_ACTIVATE_PX}. A never-activated press is a click.
   */
  activated: boolean
}

/**
 * The width variables with an *activated* drag in flight. `SidebarWidthEffect`
 * skips re-asserting the persisted width for a listed variable, because the
 * async settings hydration can land mid-drag and move the rail away from the
 * pointer. Registration waits for activation, so a bare press never suppresses
 * a hydration. The release writes the variable and commits it to settings.
 */
export const activeSidebarWidthDrags = new Set<string>()

/**
 * While a drag is live, the cursor reads `col-resize` everywhere (pointer
 * capture does not pin the cursor) and text selection is off. The chrome
 * follows {@link activeSidebarWidthDrags}, so it stays while a second pointer
 * still drags the other rail.
 */
function syncDragChrome(): void {
  const style = document.documentElement.style
  if (activeSidebarWidthDrags.size > 0) {
    style.setProperty('cursor', 'col-resize')
    style.setProperty('user-select', 'none')
    style.setProperty('-webkit-user-select', 'none')
  } else {
    style.removeProperty('cursor')
    style.removeProperty('user-select')
    style.removeProperty('-webkit-user-select')
  }
}

export interface SidebarResize {
  /**
   * The rail's rendered width: live during a drag, viewport-effective otherwise.
   */
  width: number
  /**
   * The clamp range, for the separator's `aria-value*` attributes.
   */
  range: SidebarWidthRange
  dragging: boolean
  handlers: {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
    onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void
    onDoubleClick: () => void
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void
  }
}

/**
 * Drag-to-resize for one AppShell sidebar. During a drag the width goes
 * straight to the panel's CSS variable, so the app does not re-render at
 * pointer rate. The clamped result commits to settings once on release (per
 * keystroke for the keyboard), and only when it changed. Gestures rebase on
 * the rail's *rendered* width and clamp to the viewport's room (see
 * {@link effectiveSidebarWidths}), so a gesture against the wall keeps the
 * saved preference. Double-click restores the fresh-install width (the macOS
 * divider convention). Arrow keys follow ARIA separator semantics: ArrowRight
 * widens the left panel and narrows the right one; Home/End jump to the
 * rail's minimum/maximum.
 */
export function useSidebarResize(panel: ResizableSidebarPanel): SidebarResize {
  const { side, settingsKey, cssVariable, range, otherAsideLabel } = PANEL_SPECS[panel]
  const settingsService = useSettingsService()
  const sidebarWidth = useSidebarWidth()
  const contextSidebarWidth = useContextSidebarWidth()
  const settingsWidth = settingsKey === 'sidebarWidth' ? sidebarWidth : contextSidebarWidth
  const dragRef = useRef<DragState | null>(null)
  const [dragWidth, setDragWidth] = useState<number | null>(null)

  // Read by the unmount cleanup, which outlives the render's closure.
  const settingsWidthRef = useRef(settingsWidth)
  useEffect(() => {
    settingsWidthRef.current = settingsWidth
  }, [settingsWidth])

  const applyWidth = useCallback(
    (width: number): void => {
      document.documentElement.style.setProperty(cssVariable, `${width}px`)
    },
    [cssVariable],
  )

  const commitWidth = useCallback(
    (width: number): void => {
      if (settingsKey === 'sidebarWidth') {
        settingsService.update({ sidebarWidth: width })
      } else {
        settingsService.update({ contextSidebarWidth: width })
      }
    },
    [settingsKey, settingsService],
  )

  // The aside's rendered width, not the persisted one: the viewport can render
  // the rail narrower than the setting, and stepping from the setting would
  // make the divider lag the pointer. Layoutless tests measure zero and fall
  // back to the setting.
  const renderedBaseWidth = useCallback(
    (handle: HTMLElement): number => {
      const rendered = handle.parentElement?.getBoundingClientRect().width
      return rendered ? clampSidebarWidth(range, rendered) : settingsWidth
    },
    [range, settingsWidth],
  )

  // The range max, capped by the viewport minus the note pane's reserve and
  // the other rail's rendered width (zero when that rail is hidden or absent).
  const gestureCap = useCallback(
    (handle: HTMLElement): number => {
      const shell = handle.parentElement?.parentElement
      const other = shell?.querySelector(`aside[aria-label="${CSS.escape(otherAsideLabel)}"]`)
      const otherWidth = other?.getBoundingClientRect().width ?? 0
      const available = Math.floor(window.innerWidth - EDITOR_MIN_WIDTH_PX - otherWidth)
      return Math.min(range.max, Math.max(range.min, available))
    },
    [otherAsideLabel, range],
  )

  const widthAt = useCallback(
    (drag: DragState, clientX: number): number => {
      const travel = clientX - drag.startX
      const delta = side === 'left' ? travel : -travel
      return Math.min(drag.cap, clampSidebarWidth(range, drag.startWidth + delta))
    },
    [range, side],
  )

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      if (event.button !== 0 || dragRef.current !== null) {
        return
      }
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId)
      } catch {
        // Synthetic tests do not have a live pointer to capture.
      }
      const startWidth = renderedBaseWidth(event.currentTarget)
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth,
        // Never below the rendered width: proportional scaling can floor the
        // other rail at its minimum and leave this one wider than the budget.
        // The cap stops growth and keeps the current width on the first move.
        cap: Math.max(startWidth, gestureCap(event.currentTarget)),
        activated: false,
      }
    },
    [renderedBaseWidth, gestureCap],
  )

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) {
        return
      }
      if (!drag.activated) {
        if (Math.abs(event.clientX - drag.startX) < DRAG_ACTIVATE_PX) {
          return
        }
        drag.activated = true
        activeSidebarWidthDrags.add(cssVariable)
        syncDragChrome()
      }
      const next = widthAt(drag, event.clientX)
      applyWidth(next)
      setDragWidth(next)
    },
    [widthAt, applyWidth, cssVariable],
  )

  const release = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) {
        return
      }
      dragRef.current = null
      // A never-activated press is a click: it registered no suppression and
      // commits nothing. A drag back to its starting width commits nothing.
      if (drag.activated) {
        activeSidebarWidthDrags.delete(cssVariable)
        syncDragChrome()
        const next = widthAt(drag, event.clientX)
        applyWidth(next)
        if (next !== drag.startWidth) {
          commitWidth(next)
        }
        setDragWidth(null)
      }
    },
    [widthAt, applyWidth, commitWidth, cssVariable],
  )

  const onDoubleClick = useCallback((): void => {
    applyWidth(range.fallback)
    commitWidth(range.fallback)
  }, [applyWidth, commitWidth, range])

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>): void => {
      if (getIsComposing()) {
        return
      }
      if (dragRef.current !== null) {
        return
      }
      const base = renderedBaseWidth(event.currentTarget)
      const cap = Math.max(base, gestureCap(event.currentTarget))
      const grow = side === 'left' ? 1 : -1
      let next: number
      switch (event.key) {
        case 'ArrowRight':
          next = clampSidebarWidth(range, base + KEYBOARD_STEP_PX * grow)
          break
        case 'ArrowLeft':
          next = clampSidebarWidth(range, base - KEYBOARD_STEP_PX * grow)
          break
        case 'Home':
          next = range.min
          break
        case 'End':
          next = range.max
          break
        default:
          return
      }
      event.preventDefault()
      next = Math.min(cap, next)
      // Pressing into a wall (the range or the viewport's room) commits
      // nothing, so the saved preference survives.
      if (next === base) {
        return
      }
      applyWidth(next)
      commitWidth(next)
    },
    [side, range, renderedBaseWidth, gestureCap, applyWidth, commitWidth],
  )

  // A drag interrupted by unmount (sidebar collapsed, context route left)
  // never commits. The cleanup removes the cursor and selection overrides and
  // reverts the CSS variable, so the rail reopens at the persisted width.
  useEffect(() => {
    return () => {
      const drag = dragRef.current
      if (drag !== null && drag.activated) {
        activeSidebarWidthDrags.delete(cssVariable)
        syncDragChrome()
        applyWidth(settingsWidthRef.current)
      }
    }
  }, [applyWidth, cssVariable])

  // The separator's reported value tracks viewport scaling, so the hook
  // re-renders on window resize like `SidebarWidthEffect` does.
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = (): void => {
      setViewportWidth(window.innerWidth)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [])

  const effective = effectiveSidebarWidths(viewportWidth, sidebarWidth, contextSidebarWidth)

  return {
    width: dragWidth ?? effective[panel],
    range,
    dragging: dragWidth !== null,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: release,
      onPointerCancel: release,
      onDoubleClick,
      onKeyDown,
    },
  }
}
