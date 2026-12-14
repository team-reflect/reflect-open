import { useEffect, useEffectEvent, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PortalContainerProvider } from '@base-ui/react/portal-container'
import { trackInputWindow } from '@meowdown/core'
import type { WindowService } from '@reflect/app'
import { registerPortalWindow } from '@/realm/realm-shim.ts'
import { trackActiveWindow } from './active-window.ts'
import { mirrorDocument } from './mirror-document.ts'
import { OwnerWindowProvider } from './owner-window.ts'
import { PORTAL_PATH, type PortalWindowsHost } from './portal-windows-host.ts'

const READY_POLL_MS = 10

interface WindowPortalProps {
  host: PortalWindowsHost
  /**
   * The window to open, render into, and close.
   */
  window: WindowService
  /**
   * The user or the host closed the window, or it never opened. Unmount the
   * portal to close it for good.
   */
  onClosed: () => void
  children: ReactNode
}

interface OpenPortal {
  realm: Window
  container: HTMLElement
}

function isPortalReady(realm: Window): boolean {
  return realm.location.pathname === PORTAL_PATH && realm.document.readyState === 'complete'
}

/**
 * Open a native window on the portal page and render `children` into its
 * document from this React tree. The native window shows after the first
 * commit, and closes when the portal unmounts.
 */
export function WindowPortal({
  host,
  window: appWindow,
  onClosed,
  children,
}: WindowPortalProps): ReactElement | null {
  const [open, setOpen] = useState<OpenPortal | null>(null)
  const closed = useEffectEvent(onClosed)
  const { label } = appWindow

  useEffect(() => {
    const realm = host.realm(label) ?? host.open(label)
    if (realm === null) {
      closed()
      return
    }
    const controller = new AbortController()
    let cleanup: (() => void) | null = null
    let timer = 0
    const poll = (): void => {
      if (controller.signal.aborted) {
        return
      }
      if (realm.closed) {
        closed()
        return
      }
      if (!isPortalReady(realm)) {
        timer = window.setTimeout(poll, READY_POLL_MS)
        return
      }
      const container = realm.document.getElementById('root')
      if (container === null) {
        closed()
        return
      }
      const unregister = registerPortalWindow(realm)
      const stopMirror = mirrorDocument(document, realm.document)
      const stopTracking = trackActiveWindow(realm)
      const stopInput = trackInputWindow(realm)
      const stopClose = appWindow.onCloseRequested((event) => {
        event.preventDefault()
        closed()
      })
      cleanup = () => {
        stopClose()
        stopInput()
        stopTracking()
        stopMirror()
        unregister()
      }
      setOpen({ realm, container })
    }
    poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      cleanup?.()
      setOpen(null)
      // A remount in the same task (StrictMode) finds the window open again.
      queueMicrotask(() => {
        if (!isMounted(label)) {
          void appWindow.destroy()
        }
      })
    }
  }, [host, label, appWindow])

  useEffect(() => {
    if (open !== null) {
      void appWindow.reveal()
    }
  }, [open, appWindow])

  useEffect(() => {
    mounted.set(label, (mounted.get(label) ?? 0) + 1)
    return () => {
      mounted.set(label, (mounted.get(label) ?? 1) - 1)
    }
  }, [label])

  if (open === null) {
    return null
  }
  return createPortal(
    <OwnerWindowProvider value={open.realm}>
      <PortalContainerProvider value={open.realm.document.body}>{children}</PortalContainerProvider>
    </OwnerWindowProvider>,
    open.container,
  )
}

const mounted = new Map<string, number>()

function isMounted(label: string): boolean {
  return (mounted.get(label) ?? 0) > 0
}
