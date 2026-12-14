import type { WindowsHost } from '@reflect/app'

/**
 * The native windows of the app, and a way to open a note window whose page
 * the main window renders into.
 */
export interface PortalWindowsHost extends WindowsHost {
  /**
   * Open the native window `label` on the portal page. Its document starts
   * as `about:blank` and becomes the portal page shortly after this returns.
   * `null` when the host refused.
   */
  open(label: string): Window | null
  /**
   * The DOM window of `label`, or `null` when it is not open.
   */
  realm(label: string): Window | null
}

/**
 * The same-origin URL of the page a note window loads.
 */
export const PORTAL_PATH = '/portal.html'

export function portalUrl(label: string): string {
  return `${PORTAL_PATH}?label=${encodeURIComponent(label)}`
}

const NOTE_WINDOW_WIDTH_PX = 760
const NOTE_WINDOW_HEIGHT_PX = 860
const CASCADE_STEP_PX = 48
const CASCADE_STEPS = 10

/**
 * The `window.open` features of a note window: cascaded down and right from
 * the main window by the number of open note windows.
 */
export function noteWindowFeatures(main: Window, openCount: number): string {
  const offset = CASCADE_STEP_PX * ((openCount % CASCADE_STEPS) + 1)
  return [
    'popup',
    `width=${NOTE_WINDOW_WIDTH_PX}`,
    `height=${NOTE_WINDOW_HEIGHT_PX}`,
    `left=${main.screenX + offset}`,
    `top=${main.screenY + offset}`,
  ].join(',')
}
