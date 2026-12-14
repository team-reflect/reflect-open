import { useSyncExternalStore } from 'react'

const listeners = new Set<() => void>()
let activeWindow: Window = window

function setActiveWindow(next: Window): void {
  if (activeWindow === next) {
    return
  }
  activeWindow = next
  for (const listener of listeners) {
    listener()
  }
}

const ACTIVATING_EVENTS = ['focus', 'focusin', 'pointerdown', 'keydown'] as const

function listenForActivation(realm: Window, signal: AbortSignal): void {
  const activate = (): void => setActiveWindow(realm)
  for (const type of ACTIVATING_EVENTS) {
    realm.addEventListener(type, activate, { capture: true, signal })
  }
}

listenForActivation(window, new AbortController().signal)

/**
 * Make `realm` the active window whenever it takes focus or input, until the
 * returned cleanup runs. The main window is active when no tracked window is.
 */
export function trackActiveWindow(realm: Window): () => void {
  const controller = new AbortController()
  listenForActivation(realm, controller.signal)
  if (realm.document.hasFocus()) {
    setActiveWindow(realm)
  }
  return () => {
    controller.abort()
    if (activeWindow === realm) {
      setActiveWindow(window)
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * The window that last took focus or input: the main window or a note window.
 */
export function getActiveWindow(): Window {
  return activeWindow
}

/**
 * {@link getActiveWindow}, as React state.
 */
export function useActiveWindow(): Window {
  return useSyncExternalStore(subscribe, getActiveWindow)
}
