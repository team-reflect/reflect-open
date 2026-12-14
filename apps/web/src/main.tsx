// Must stay the first import: libraries cache the scheduling functions it replaces.
import '@/realm/install.ts'
// Must stay the second import: see `boot.ts`.
import { appServices, coreServices, portalWindows } from '@/boot.ts'

import { installAppMenu } from '@reflect/app'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClient } from '@/lib/query-client.ts'
import { registerAppKeymaps } from '@/lib/shortcuts.ts'
import { startPerfHud } from '@/perf-hud/flag.ts'
import { PlatformRoot, warmPlatformRoot } from '@platform-root'
import { EditorFullWidthEffect } from '@/providers/editor-full-width.tsx'
import { EditorTextSizeEffect } from '@/providers/editor-text-size.tsx'
import { ThemeEffect } from '@/providers/theme-provider.tsx'
import { AppServicesProvider, CoreServicesProvider } from '@/services/services-provider.tsx'
import { PortalWindowsProvider } from '@/windows/portal-windows-context.ts'
import '@/styles/index.css'

// Start the platform root's boot-critical work (on mobile, the
// iCloud-container resolve) now, ahead of React's first render.
warmPlatformRoot()
registerAppKeymaps(appServices.keymap)
installAppMenu(appServices.appMenu).catch((cause: unknown) => {
  coreServices.logger.error('failed to install the application menu', cause)
})

startPerfHud()

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Root element #root was not found')
}

const reactRootOptions = appServices.exceptionTelemetry.reactRootOptions()

// Platform-neutral providers only. Everything desktop- or mobile-specific
// (update checks, drag region, graph bootstrap mode) lives inside the
// platform root.
createRoot(rootElement, reactRootOptions).render(
  <StrictMode>
    <CoreServicesProvider services={coreServices}>
      <AppServicesProvider services={appServices}>
        <QueryClientProvider client={queryClient}>
          <PortalWindowsProvider value={portalWindows}>
            <EditorFullWidthEffect />
            <EditorTextSizeEffect />
            <ThemeEffect />
            <PlatformRoot />
          </PortalWindowsProvider>
        </QueryClientProvider>
      </AppServicesProvider>
    </CoreServicesProvider>
  </StrictMode>,
)
