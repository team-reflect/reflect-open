import type { ReactElement, ReactNode } from 'react'
import type { GraphInfo } from '@reflect/core'
import { PaletteProvider, usePalette } from '@/components/command-palette/palette-provider.tsx'
import { WhatsNewDialog } from '@/components/whats-new/whats-new-dialog.tsx'
import { WorkspaceContent } from '@/components/workspace-content.tsx'
import { AudioMemoProvider } from '@/providers/audio-memo-provider.tsx'
import { FocusedDailyProvider } from '@/providers/focused-daily-provider.tsx'
import { DeepLinkProvider } from '@/providers/deep-link-provider.tsx'
import { NoteFindProvider } from '@/providers/note-find-provider.tsx'
import { NoteTemplatesProvider } from '@/providers/note-templates-provider.tsx'
import { ShortcutsProvider } from '@/providers/shortcuts-provider.tsx'
import { SidebarProvider } from '@/providers/sidebar-provider.tsx'
import { V1ImportProvider } from '@/providers/v1-import-provider.tsx'
import { RouterProvider } from '@/routing/router.tsx'
import { NoteWindowsHost } from '@/windows/note-windows-host.tsx'

interface GraphWorkspaceProps {
  graph: GraphInfo
}

/**
 * The main surface once a graph is open: mounts the per-graph
 * providers, the typed router, the ⌘K palette, and the sidebar state ,
 * around {@link WorkspaceContent}. The app opens to today's daily note, the
 * chronological spine. Keyed by the graph root so switching graphs starts a
 * fresh history.
 */
export function GraphWorkspace({ graph }: GraphWorkspaceProps): ReactElement {
  return (
    <RouterProvider key={graph.root}>
      <PaletteProvider>
        <ShortcutsProvider>
          <NoteTemplatesProvider>
            <SidebarProvider>
              {/* Above the sidebar: a recording must survive the sidebar (and its
                  mic button) unmounting on collapse. */}
              <AudioMemoProvider graph={graph}>
                {/* Inside the router: deep links navigate. */}
                <PaletteDeepLinks>
                  {/* Tracks the focused day in the daily stream so the right
                      sidebar describes it, not just the routed day. */}
                  <FocusedDailyProvider>
                    <NoteFindProvider>
                      {/* The Reflect Classic import lives above the routed
                          views so closing settings can't orphan a running
                          import. */}
                      <V1ImportProvider>
                        <WorkspaceContent graph={graph} />
                        <WhatsNewDialog />
                      </V1ImportProvider>
                    </NoteFindProvider>
                  </FocusedDailyProvider>
                </PaletteDeepLinks>
                <NoteWindowsHost />
              </AudioMemoProvider>
            </SidebarProvider>
          </NoteTemplatesProvider>
        </ShortcutsProvider>
      </PaletteProvider>
    </RouterProvider>
  )
}

/**
 * Routes deep links into the workspace. A search link opens the ⌘K palette
 * with its query, over the screen on view.
 */
function PaletteDeepLinks({ children }: { children: ReactNode }): ReactElement {
  const { openPalette } = usePalette()
  return <DeepLinkProvider search={openPalette}>{children}</DeepLinkProvider>
}
