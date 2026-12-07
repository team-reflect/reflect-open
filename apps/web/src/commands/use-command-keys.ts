import { useEffect } from 'react'
import { getIsComposing } from '@meowdown/core'
import { APP_COMMANDS, type AppCommandId } from '@reflect/app'
import { useAppServices, useCoreServices } from '@/services/services-provider.tsx'

const HISTORY_COMMAND_IDS = new Set<AppCommandId>(['history.back', 'history.forward'])

// AppKit owns these key equivalents on macOS. Keep them in the registry for
// display, collision detection, and the plain-browser/non-macOS fallback, but
// do not consume their keydown in the webview before the native menu sees it.
const NATIVE_MACOS_MENU_COMMAND_IDS = new Set<AppCommandId>([
  'sidebar.toggle',
  'note.find',
  'note.findNext',
  'note.findPrevious',
])

/**
 * Run the command that each keydown types, for every command handled in this
 * window, and hand off `main-window` commands from secondary windows to `main`.
 * Mount once per window.
 */
export function useCommandKeys(): void {
  const { platform } = useCoreServices()
  const { commands, appMenu, window: appWindow } = useAppServices()

  useEffect(() => {
    // Runs the command of `event`, in the phase that `history` names.
    function run(event: KeyboardEvent, history: boolean): void {
      if (getIsComposing()) {
        return
      }
      const id = commands.commandForKeyDown(event)
      if (id === null || HISTORY_COMMAND_IDS.has(id) !== history) {
        return
      }
      const isSecondaryMainCommand =
        !appWindow.isMainWindow() && APP_COMMANDS[id].target === 'main-window'
      if (isSecondaryMainCommand && commands.isBlocked(id)) {
        // Consume the chord so macOS AppKit does not route it to `main`.
        event.preventDefault()
        return
      }
      // Only the main window installs the macOS app menu, so `isInstalled()`
      // stays false in note windows even though the app-wide menu is active.
      const nativeMenuActive =
        platform.isMacosDesktop && (!appWindow.isMainWindow() || appMenu.isInstalled())
      if (nativeMenuActive && NATIVE_MACOS_MENU_COMMAND_IDS.has(id)) {
        return
      }
      if (isSecondaryMainCommand) {
        void appMenu.handOffToMainWindow(id)
        // Keeps a matching native menu accelerator from firing a second time.
        event.preventDefault()
        return
      }
      if (commands.trigger(id)) {
        // Also keeps the native menu's matching accelerator from firing the
        // same command again: the webview consumes the key equivalent.
        event.preventDefault()
      }
    }

    // History moves are app chrome: they win even when the focused editor
    // would otherwise consume the bracket chord while bubbling.
    function onKeyDownCapture(event: KeyboardEvent): void {
      run(event, true)
    }

    // The focused editor gets first refusal. meowdown's `Mod-k` consumes the
    // keydown (preventDefault) only when it turns a selection or the link at
    // the caret into a link; otherwise `Mod-k` falls through to the palette.
    function onKeyDown(event: KeyboardEvent): void {
      if (!event.defaultPrevented) {
        run(event, false)
      }
    }

    const controller = new AbortController()
    window.addEventListener('keydown', onKeyDownCapture, {
      capture: true,
      signal: controller.signal,
    })
    window.addEventListener('keydown', onKeyDown, { signal: controller.signal })
    return () => controller.abort()
  }, [commands, appMenu, appWindow, platform])
}
