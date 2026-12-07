import { emitTo } from '@tauri-apps/api/event'
import { getAllWebviewWindows, getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { MAIN_WINDOW_LABEL, type WindowHost } from '@reflect/app'
import type { LoggerService, Unlisten, WindowEventName, WindowEvents } from '@reflect/core'

type CloseRequestedHandler = Parameters<WindowHost['onCloseRequested']>[0]

function currentLabel(logger: LoggerService): string {
  try {
    return getCurrentWindow().label
  } catch (cause) {
    // A misclassified note window would boot the main-window singletons, so say so loudly.
    logger.warn('window label unavailable; assuming the main window:', cause)
    return MAIN_WINDOW_LABEL
  }
}

async function focusedLabel(): Promise<string | null> {
  const windows = await getAllWebviewWindows()
  const focused = await Promise.all(
    windows.map(async (window) => {
      try {
        const isFocused = await window.isFocused()
        return isFocused ? window.label : null
      } catch {
        // A window can close between enumeration and the focus check.
        return null
      }
    }),
  )
  return focused.find((label) => label !== null) ?? null
}

export interface TauriWindowHostDeps {
  readonly logger: LoggerService
}

class TauriWindowHostImpl implements WindowHost {
  readonly label: string
  readonly multiWindow = true

  constructor(deps: TauriWindowHostDeps) {
    this.label = currentLabel(deps.logger)
  }

  async setTitle(title: string): Promise<void> {
    await getCurrentWindow().setTitle(title)
  }

  focusedWindowLabel(): Promise<string | null> {
    return focusedLabel()
  }

  async emitTo<E extends WindowEventName>(
    label: string,
    event: E,
    payload: WindowEvents[E],
  ): Promise<void> {
    await emitTo({ kind: 'WebviewWindow', label }, event, payload)
  }

  async listen<E extends WindowEventName>(
    event: E,
    handler: (payload: WindowEvents[E]) => void,
  ): Promise<Unlisten> {
    return await getCurrentWebviewWindow().listen<WindowEvents[E]>(event, ({ payload }) => {
      handler(payload)
    })
  }

  async onCloseRequested(handler: CloseRequestedHandler): Promise<Unlisten> {
    return await getCurrentWindow().onCloseRequested(handler)
  }

  async hide(): Promise<void> {
    await getCurrentWindow().hide()
  }
}

/**
 * The Tauri webview window this script runs in.
 */
export function createTauriWindowHost(deps: TauriWindowHostDeps): WindowHost {
  return new TauriWindowHostImpl(deps)
}
