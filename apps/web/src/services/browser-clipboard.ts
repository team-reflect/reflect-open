import type { ClipboardService } from '@reflect/app'

class NavigatorClipboardServiceImpl implements ClipboardService {
  readonly #realm: () => Window

  constructor(realm: () => Window) {
    this.#realm = realm
  }

  writeText(text: string): Promise<void> {
    return this.#realm().navigator.clipboard.writeText(text)
  }
}

/**
 * The web clipboard API, which the Tauri webview also provides. A write needs
 * a focused document, so it goes through the window that `realm` returns.
 */
export function createNavigatorClipboardService(realm: () => Window): ClipboardService {
  return new NavigatorClipboardServiceImpl(realm)
}
