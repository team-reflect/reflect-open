import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react'
import type { AppServices, NoteWindow } from '@reflect/app'
import { usePalette } from '@/components/command-palette/palette-provider.tsx'
import { NoteWindowContent } from '@/components/note-window-content.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { DeepLinkProvider } from '@/providers/deep-link-provider.tsx'
import { FocusedDailyProvider } from '@/providers/focused-daily-provider.tsx'
import { NoteFindProvider } from '@/providers/note-find-provider.tsx'
import { RouterProvider } from '@/routing/router.tsx'
import { AppServicesProvider, useAppServices } from '@/services/services-provider.tsx'

/**
 * A note window's UI over its window-scoped services, under the providers
 * of the main window's graph workspace.
 */
export function NoteWindowView({ noteWindow }: { noteWindow: NoteWindow }): ReactElement {
  const app = useAppServices()
  const { services, initialRoute } = noteWindow
  const windowServices = useMemo<AppServices>(() => ({ ...app, ...services }), [app, services])
  return (
    <AppServicesProvider services={windowServices}>
      <RouterProvider initialRoute={initialRoute}>
        <NoteWindowDeepLinks>
          <FocusedDailyProvider>
            <NoteFindProvider>
              <TooltipProvider>
                <NoteWindowContent />
              </TooltipProvider>
            </NoteFindProvider>
          </FocusedDailyProvider>
        </NoteWindowDeepLinks>
      </RouterProvider>
    </AppServicesProvider>
  )
}

/**
 * Routes the deep links of a note window into it. A search link shows its
 * results in the main window's palette.
 */
function NoteWindowDeepLinks({ children }: { children: ReactNode }): ReactElement {
  const { openPalette } = usePalette()
  const { noteWindows } = useAppServices()
  const search = useCallback(
    (query: string) => {
      void noteWindows.main.window.focus()
      openPalette(query)
    },
    [noteWindows, openPalette],
  )
  return <DeepLinkProvider search={search}>{children}</DeepLinkProvider>
}
