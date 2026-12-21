import { useEffect, useLayoutEffect } from 'react'
import { focusedEditorCommands } from '@/editor/formatting-toolbar-store.ts'
import { useSelector, useStore } from '@/lib/use-store.ts'
import { useAppServices } from '@/services/services-provider.tsx'

function selectIsVisible(height: number): boolean {
  return height > 0
}

/**
 * Whether the software keyboard is up. The tab bar hides on it: the shell
 * root ends at the keyboard's top, and Reflect Classic lets the keyboard cover
 * the bar instead of lifting it.
 */
export function useKeyboardVisible(): boolean {
  const { keyboard } = useAppServices()
  return useSelector(keyboard, selectIsVisible)
}

/**
 * The smallest visual-viewport shrink treated as the software keyboard;
 * anything under it is browser-chrome noise. Same threshold as Base UI:
 * https://github.com/mui/base-ui/blob/v1.7.0/packages/react/src/drawer/virtual-keyboard-provider/DrawerVirtualKeyboardProvider.tsx#L25
 */
const KEYBOARD_MIN_OVERLAP = 60

/**
 * How long after a blur a lingering overlap is treated as stale (iOS 26.0).
 */
const KEYBOARD_STALE_DELAY_MS = 1750

/**
 * `KeyboardTuning.swift` (`apple/Sources/KeyboardKit`) pins the webview frame
 * and scroll offset, so the visual-viewport shortfall is exactly the keyboard
 * overlap (decision 0003).
 */
function readKeyboardOverlap(): number {
  const viewport = window.visualViewport
  if (!viewport || viewport.scale !== 1) {
    return 0
  }
  const overlap = window.innerHeight - viewport.height - viewport.offsetTop
  return overlap > KEYBOARD_MIN_OVERLAP ? Math.round(overlap) : 0
}

/**
 * Mirrors the software keyboard's overlap height into `--keyboard-height` on
 * the document root and publishes it to the `KeyboardService`. With the
 * webview pinned by the iOS app, `visualViewport` is the keyboard signal and
 * no native event bridge is needed.
 */
export function useKeyboardHeightVar(): void {
  const { keyboard } = useAppServices()

  // The service drops no-op publishes.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) {
      return
    }
    const apply = (): void => {
      keyboard.publish(readKeyboardOverlap())
    }
    // iOS 26.0 leaves the visual viewport stale after the keyboard closes
    // (https://developer.apple.com/forums/thread/800125, fixed in 26.1). If
    // focus has left every editable element and an overlap still reads,
    // clear it.
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const onFocusOut = (): void => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        const el = document.activeElement
        const editing =
          (el instanceof HTMLElement && el.isContentEditable) || focusedKeyboardField() !== null
        if (!editing && readKeyboardOverlap() > 0) {
          keyboard.publish(0)
        }
      }, KEYBOARD_STALE_DELAY_MS)
    }
    apply()
    viewport.addEventListener('resize', apply)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      viewport.removeEventListener('resize', apply)
      document.removeEventListener('focusout', onFocusOut)
      clearTimeout(watchdog)
      keyboard.publish(0)
    }
  }, [keyboard])

  // A layout effect, so the shell resizes in the same paint.
  const height = useStore(keyboard)
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--keyboard-height', `${height}px`)
    return () => {
      document.documentElement.style.removeProperty('--keyboard-height')
    }
  }, [height])
}

/**
 * Input types that raise the software keyboard; `input.type` normalizes a
 * missing attribute to `'text'`. Same allowlist as Base UI:
 * https://github.com/mui/base-ui/blob/v1.7.0/packages/react/src/drawer/virtual-keyboard-provider/DrawerVirtualKeyboardProvider.tsx#L42
 */
const KEYBOARD_INPUT_TYPES = new Set([
  'email',
  'number',
  'password',
  'search',
  'tel',
  'text',
  'url',
])

function focusedKeyboardField(): HTMLElement | null {
  const el = document.activeElement
  if (el instanceof HTMLTextAreaElement) {
    return el
  }
  if (el instanceof HTMLInputElement && KEYBOARD_INPUT_TYPES.has(el.type)) {
    return el
  }
  // contenteditable (the editor) is useKeyboardCaretReveal's job; everything
  // else does not raise the keyboard.
  return null
}

/**
 * Scrolls the focused form field above the keyboard, whenever the keyboard
 * height changes or focus moves. The native scroll pin blocks WebKit's own
 * reveal, so one plain `scrollIntoView` is enough.
 */
export function useKeyboardFieldReveal(): void {
  const { keyboard } = useAppServices()
  const height = useStore(keyboard)

  useEffect(() => {
    if (height <= 0) {
      return
    }
    const reveal = (): void => {
      focusedKeyboardField()?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }
    // One frame late, so the drawer's keyboard padding is laid out first.
    const frame = requestAnimationFrame(reveal)
    document.addEventListener('focusin', reveal)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('focusin', reveal)
    }
  }, [height])
}

/**
 * Re-reveals the caret whenever the keyboard changes the visible area.
 *
 * Focus raises the keyboard before any height arrives, so the focus-time
 * reveal ran against the full-height viewport. Once the shell shrinks,
 * nothing else scrolls the caret back (WebKit's own reveal is pinned off in
 * `KeyboardTuning.swift`). Mount it once: every screen's editors publish to
 * the same focused-editor slot.
 */
export function useKeyboardCaretReveal(): void {
  const { keyboard } = useAppServices()
  const height = useStore(keyboard)

  useEffect(() => {
    if (height <= 0) {
      return
    }
    // Passive effect: runs after the paint that applied the shrunken shell,
    // so the scroll container is already at its final height.
    focusedEditorCommands()?.scrollCaretIntoView()
    // Backstop for chrome that settles a frame late (the tab bar swaps for
    // the toolbar); re-read the slot, the focused editor may have changed.
    const frame = requestAnimationFrame(() => {
      focusedEditorCommands()?.scrollCaretIntoView()
    })
    return () => {
      cancelAnimationFrame(frame)
    }
  }, [height])
}
