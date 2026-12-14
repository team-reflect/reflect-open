import { invoke } from '@tauri-apps/api/core'
import { PhysicalPosition } from '@tauri-apps/api/dpi'
import { getAllWebviewWindows } from '@tauri-apps/api/webviewWindow'
import { getCurrentWindow, Window } from '@tauri-apps/api/window'
import { MAIN_WINDOW_LABEL, type CloseRequestedHandler, type WindowHost } from '@reflect/app'
import type { IpcBridgeService, Unlisten } from '@reflect/core'
import {
  noteWindowCascadeOffset,
  noteWindowFeatures,
  portalUrl,
  type PortalWindowsHost,
} from '@/windows/portal-windows-host.ts'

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

class TauriMainWindowHostImpl implements WindowHost {
  readonly label = MAIN_WINDOW_LABEL
  readonly #ipc: IpcBridgeService

  constructor(ipc: IpcBridgeService) {
    this.#ipc = ipc
  }

  async setTitle(title: string): Promise<void> {
    await getCurrentWindow().setTitle(title)
  }

  onCloseRequested(handler: CloseRequestedHandler): Promise<Unlisten> {
    return getCurrentWindow().onCloseRequested(handler)
  }

  async hide(): Promise<void> {
    await getCurrentWindow().hide()
  }

  async reveal(): Promise<void> {
    await this.#ipc.call('reveal_main_window', {})
  }

  async focus(): Promise<void> {
    await this.#ipc.call('focus_main_window', {})
  }

  destroy(): void {}

  async startDragging(): Promise<void> {
    await getCurrentWindow().startDragging()
  }

  print(): void {
    window.print()
  }

  async toggleDevtools(): Promise<void> {
    await this.#ipc.call('toggle_devtools', { windowLabel: null })
  }
}

/**
 * A note window, driven from the main webview through the window plugin.
 * Never through the popup's `Window.close()`, which leaves a zombie native window.
 */
class TauriNoteWindowHostImpl implements WindowHost {
  readonly label: string
  readonly #ipc: IpcBridgeService
  readonly #takeCascadeOffset: () => number | undefined
  readonly #forget: () => void

  constructor(
    label: string,
    ipc: IpcBridgeService,
    takeCascadeOffset: () => number | undefined,
    forget: () => void,
  ) {
    this.label = label
    this.#ipc = ipc
    this.#takeCascadeOffset = takeCascadeOffset
    this.#forget = forget
  }

  async setTitle(title: string): Promise<void> {
    await (await this.#window())?.setTitle(title)
  }

  async onCloseRequested(handler: CloseRequestedHandler): Promise<Unlisten> {
    const window = await this.#window()
    if (window === null) {
      throw new Error(`no window ${this.label}`)
    }
    return await window.onCloseRequested(handler)
  }

  async hide(): Promise<void> {
    await (await this.#window())?.hide()
  }

  async reveal(): Promise<void> {
    const window = await this.#window()
    if (window === null) {
      return
    }
    const offset = this.#takeCascadeOffset()
    if (offset !== undefined) {
      const main = getCurrentWindow()
      const [origin, scale] = await Promise.all([main.outerPosition(), main.scaleFactor()])
      await window.setPosition(
        new PhysicalPosition(origin.x + offset * scale, origin.y + offset * scale),
      )
    }
    await window.show()
    await window.setFocus()
  }

  async focus(): Promise<void> {
    const window = await this.#window()
    await window?.unminimize()
    await window?.show()
    await window?.setFocus()
  }

  async destroy(): Promise<void> {
    this.#forget()
    await (await this.#window())?.destroy()
  }

  async startDragging(): Promise<void> {
    await (await this.#window())?.startDragging()
  }

  async print(): Promise<void> {
    await invoke('plugin:webview|print', { label: this.label })
  }

  async toggleDevtools(): Promise<void> {
    await this.#ipc.call('toggle_devtools', { windowLabel: this.label })
  }

  #window(): Promise<Window | null> {
    return Window.getByLabel(this.label)
  }
}

export interface TauriWindowsHostDeps {
  readonly ipc: IpcBridgeService
}

class TauriWindowsHostImpl implements PortalWindowsHost {
  readonly multiWindow = true
  readonly #deps: TauriWindowsHostDeps
  readonly #main: WindowHost
  readonly #popups = new Map<string, globalThis.Window>()
  readonly #cascadeOffsets = new Map<string, number>()

  constructor(deps: TauriWindowsHostDeps) {
    this.#deps = deps
    this.#main = new TauriMainWindowHostImpl(deps.ipc)
  }

  open(label: string): globalThis.Window | null {
    const offset = noteWindowCascadeOffset(this.#openCount())
    const popup = window.open(portalUrl(label), '_blank', noteWindowFeatures())
    if (popup !== null) {
      this.#popups.set(label, popup)
      this.#cascadeOffsets.set(label, offset)
    }
    return popup
  }

  #openCount(): number {
    return [...this.#popups.values()].filter((popup) => !popup.closed).length
  }

  realm(label: string): globalThis.Window | null {
    if (label === MAIN_WINDOW_LABEL) {
      return window
    }
    const popup = this.#popups.get(label)
    if (popup === undefined || popup.closed) {
      this.#popups.delete(label)
      return null
    }
    return popup
  }

  window(label: string): WindowHost {
    return label === MAIN_WINDOW_LABEL
      ? this.#main
      : new TauriNoteWindowHostImpl(
          label,
          this.#deps.ipc,
          () => {
            const offset = this.#cascadeOffsets.get(label)
            this.#cascadeOffsets.delete(label)
            return offset
          },
          () => {
            this.#popups.delete(label)
            this.#cascadeOffsets.delete(label)
          },
        )
  }

  focusedWindowLabel(): Promise<string | null> {
    return focusedLabel()
  }
}

/**
 * The Tauri windows: `main` runs the app, and each note window is a native
 * window that the main webview opened with `window.open` and renders into.
 */
export function createTauriWindowsHost(deps: TauriWindowsHostDeps): PortalWindowsHost {
  return new TauriWindowsHostImpl(deps)
}
