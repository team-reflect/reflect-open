import { MAIN_WINDOW_LABEL, type CloseRequestedHandler, type WindowHost } from '@reflect/app'
import type { Unlisten } from '@reflect/core'
import { noop } from '@ocavue/utils'
import {
  noteWindowCascadeOffset,
  noteWindowFeatures,
  portalUrl,
  type PortalWindowsHost,
} from '@/windows/portal-windows-host.ts'

class DomWindowHostImpl implements WindowHost {
  readonly label: string
  readonly #realm: () => Window | null
  readonly #forget: () => void

  constructor(label: string, realm: () => Window | null, forget: () => void) {
    this.label = label
    this.#realm = realm
    this.#forget = forget
  }

  setTitle(title: string): void {
    const realm = this.#realm()
    if (realm !== null) {
      realm.document.title = title
    }
  }

  onCloseRequested(handler: CloseRequestedHandler): Unlisten {
    const realm = this.#realm()
    if (realm === null || this.label === MAIN_WINDOW_LABEL) {
      return noop
    }
    const controller = new AbortController()
    realm.addEventListener('pagehide', () => void handler({ preventDefault: noop }), {
      signal: controller.signal,
    })
    return () => controller.abort()
  }

  hide(): void {}

  reveal(): void {
    this.focus()
  }

  focus(): void {
    this.#realm()?.focus()
  }

  destroy(): void {
    if (this.label !== MAIN_WINDOW_LABEL) {
      this.#realm()?.close()
      this.#forget()
    }
  }

  startDragging(): void {}

  print(): void {
    this.#realm()?.print()
  }

  toggleDevtools(): void {}
}

class BrowserWindowsHostImpl implements PortalWindowsHost {
  readonly multiWindow = true
  readonly #popups = new Map<string, Window>()
  readonly #main: WindowHost

  constructor() {
    this.#main = new DomWindowHostImpl(MAIN_WINDOW_LABEL, () => window, noop)
  }

  open(label: string): Window | null {
    const offset = noteWindowCascadeOffset(this.#openCount())
    const popup = window.open(
      portalUrl(label),
      label,
      noteWindowFeatures({ left: window.screenX + offset, top: window.screenY + offset }),
    )
    if (popup !== null) {
      this.#popups.set(label, popup)
    }
    return popup
  }

  #openCount(): number {
    return [...this.#popups.values()].filter((popup) => !popup.closed).length
  }

  realm(label: string): Window | null {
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
      : new DomWindowHostImpl(
          label,
          () => this.realm(label),
          () => this.#popups.delete(label),
        )
  }

  focusedWindowLabel(): string | null {
    if (window.document.hasFocus()) {
      return MAIN_WINDOW_LABEL
    }
    for (const [label, popup] of this.#popups) {
      if (!popup.closed && popup.document.hasFocus()) {
        return label
      }
    }
    return null
  }
}

/**
 * Note windows as browser popups: the plain-browser dev host.
 */
export function createBrowserWindowsHost(): PortalWindowsHost {
  return new BrowserWindowsHostImpl()
}

/**
 * The page's own window, with no note windows: a mobile webview.
 */
export function createDomWindowHost(): WindowHost {
  return new DomWindowHostImpl(MAIN_WINDOW_LABEL, () => window, noop)
}
