import {
  createLifecycleService,
  createOperationsService,
  createSingleWindowsHost,
  type AppHost,
  type ContextMenuService,
  type DialogService,
} from '@reflect/app'
import {
  createBrowserHttpService,
  createNoDeepLinkSource,
  createPosixPathTransport,
  reachWebStorage,
  type ClockService,
  type CoreAdapters,
  type IpcBridge,
  type IpcBridgeService,
  type LoggerService,
  type PlatformFacts,
} from '@reflect/core'
import { convertFileSrc } from '@tauri-apps/api/core'
import {
  buildExceptionTelemetryDsn,
  createExceptionTelemetry,
  sentryExceptionTelemetrySdk,
} from '@/lib/exception-telemetry.ts'
import { createAndroidHttpService } from '@/services/android-http.ts'
import { createNavigatorClipboardService } from '@/services/browser-clipboard.ts'
import { getActiveWindow } from '@/windows/active-window.ts'
import { createBrowserDialogService } from '@/services/browser-dialog.ts'
import { createBrowserOpenerTransport } from '@/services/browser-opener.ts'
import { createBrowserImageCodec } from '@/services/browser-image-codec.ts'
import { createBrowserContextMenuService } from '@/services/browser-context-menu-service.tsx'
import { createDomLifecycleAdapter } from '@/services/dom-lifecycle.ts'
import type { HostKind } from '@/services/detect-platform.ts'
import { createTauriDeepLinkSource } from '@/services/tauri-deep-link.ts'
import { createSwiftDialogService } from '@/services/swift-dialog.ts'
import { createTauriDialogService } from '@/services/tauri-dialog.ts'
import { createTauriAppMenuHost } from '@/services/tauri-app-menu-host.ts'
import { createTauriContextMenuService } from '@/services/tauri-context-menu-service.ts'
import { createTauriHttpService } from '@/services/tauri-http.ts'
import { createTauriOpenerTransport } from '@/services/tauri-opener.ts'
import { createTauriPathTransport } from '@/services/tauri-path.ts'
import { createTauriUpdaterAdapter } from '@/services/tauri-updater.ts'
import { createBrowserWindowsHost, createDomWindowHost } from '@/services/browser-windows.ts'
import { createTauriWindowsHost } from '@/services/tauri-windows.ts'
import type { PortalWindowsHost } from '@/windows/portal-windows-host.ts'
import { createSwiftDeepLinkSource } from '@/services/swift-deep-link.ts'
import { createSwiftHttpService } from '@/services/swift-http.ts'
import { createSwiftNativeChromeHost } from '@/services/swift-native-chrome.ts'
import { createHostOpenerTransport } from '@/services/host-opener.ts'

/**
 * The host primitives that `boot.ts` builds once and shares between the layers.
 */
export interface DesktopPrimitives {
  readonly ipc: IpcBridgeService
  /**
   * The transport under `ipc`, for shell commands outside the command table.
   */
  readonly transport: IpcBridge
  readonly clock: ClockService
  readonly logger: LoggerService
}

export function createDesktopAdapters(
  facts: PlatformFacts,
  hostKind: HostKind,
  { ipc, transport, logger, clock }: DesktopPrimitives,
): Omit<CoreAdapters, 'ipc' | 'activity' | 'progress' | 'createGraphServices'> {
  const common = {
    platform: facts,
    clock,
    logger,
    storage: {
      local: reachWebStorage(logger, 'localStorage'),
      session: reachWebStorage(logger, 'sessionStorage'),
    },
    imageCodec: createBrowserImageCodec(),
  }
  switch (hostKind) {
    case 'tauri':
      return {
        ...common,
        http: createTauriHttpService(),
        path: createTauriPathTransport(),
        convertFileSrc,
        deepLink: createTauriDeepLinkSource(),
      }
    case 'swift':
      return {
        ...common,
        http: createSwiftHttpService(fetch),
        path: createPosixPathTransport('/'),
        deepLink: createSwiftDeepLinkSource(ipc, logger),
      }
    case 'android':
      return {
        ...common,
        http: createAndroidHttpService(transport),
        path: createPosixPathTransport('/'),
        convertFileSrc: (filePath, protocol) => {
          return `https://${protocol}.localhost/${encodeURIComponent(filePath)}`
        },
        deepLink: createNoDeepLinkSource(),
      }
    case 'browser':
      return {
        ...common,
        http: createBrowserHttpService(),
        path: createPosixPathTransport('/'),
      }
  }
}

/**
 * The windows of a host that opens note windows, or `null` on mobile.
 */
export function createPortalWindowsHost(
  facts: PlatformFacts,
  hostKind: HostKind,
  { ipc }: DesktopPrimitives,
): PortalWindowsHost | null {
  if (facts.appPlatform !== 'desktop' || facts.surface.mobileApp) {
    return null
  }
  switch (hostKind) {
    case 'tauri':
      return createTauriWindowsHost({ ipc })
    case 'browser':
      return createBrowserWindowsHost()
    case 'swift':
    case 'android':
      return null
  }
}

export function createDesktopHost(
  facts: PlatformFacts,
  hostKind: HostKind,
  { ipc, clock, logger }: DesktopPrimitives,
  portalWindows: PortalWindowsHost | null,
): AppHost {
  const lifecycle = createLifecycleService({ ipc, dom: createDomLifecycleAdapter(), clock, logger })
  const realm = (label: string): Window => portalWindows?.realm(label) ?? window
  const browserDialog = (label: string): DialogService => {
    return createBrowserDialogService(() => realm(label))
  }
  const browserContextMenu = (label: string): ContextMenuService => {
    return createBrowserContextMenuService(() => realm(label))
  }
  const common = {
    windows: portalWindows ?? createSingleWindowsHost(createDomWindowHost()),
    lifecycle,
    operations: createOperationsService({ clock }),
    clipboard: createNavigatorClipboardService(getActiveWindow),
  }
  const exceptionTelemetry = createExceptionTelemetry({
    dsn: buildExceptionTelemetryDsn(),
    release: `reflect@${facts.appVersion}`,
    os: facts.buildPlatform ?? 'unknown',
    sdk: sentryExceptionTelemetrySdk,
    logger,
  })
  const swiftDialog = createSwiftDialogService(ipc)
  switch (hostKind) {
    case 'tauri':
      return {
        ...common,
        dialog: (windowLabel: string) => createTauriDialogService({ ipc, windowLabel }),
        opener: createTauriOpenerTransport(),
        exceptionTelemetry,
        updater: createTauriUpdaterAdapter(facts),
        appMenuHost: createTauriAppMenuHost(),
        contextMenu: (windowLabel: string) => createTauriContextMenuService(windowLabel),
      }
    case 'swift':
      return {
        ...common,
        dialog: () => swiftDialog,
        opener: createHostOpenerTransport(ipc),
        exceptionTelemetry,
        nativeChrome: createSwiftNativeChromeHost(window),
      }
    case 'android':
      return {
        ...common,
        dialog: browserDialog,
        opener: createHostOpenerTransport(ipc),
        exceptionTelemetry,
        contextMenu: browserContextMenu,
      }
    case 'browser':
      return {
        ...common,
        dialog: browserDialog,
        opener: createBrowserOpenerTransport(),
        exceptionTelemetry,
        contextMenu: browserContextMenu,
      }
  }
}
