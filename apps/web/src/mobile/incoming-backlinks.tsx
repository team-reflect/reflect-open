import type { ReactElement } from 'react'
import { ChevronRight } from 'lucide-react'
import { BacklinkLoadMore } from '@/components/backlink-load-more.tsx'
import { useBacklinkNavigation } from '@/hooks/use-backlink-navigation.ts'
import { useBacklinkSources } from '@/hooks/use-backlink-sources.ts'
import { useBacklinksExpanded } from '@/hooks/use-backlinks-expanded.ts'
import { IncomingBacklinkGroup } from '@/mobile/incoming-backlink-group.tsx'
import { cn } from '@/lib/utils.ts'

interface IncomingBacklinksProps {
  /**
   * Graph-relative path of the note whose inbound links to show.
   */
  path: string
  /**
   * Extra classes for the section root (the host surface's gutter).
   */
  className?: string
}

/**
 * Incoming backlinks below a mobile note, over the same data layer as
 * desktop's `BacklinksPanel` but with touch chrome: a full-width header toggle
 * and always-visible per-group chevrons. The header collapses the linking
 * lines while the source titles stay visible. That state is shared live across
 * every mounted surface and persisted for the session, as in Reflect Classic.
 * Tapping a daily-note source swipes the day carousel to that date; other
 * sources open the note screen without focusing the editor, so the keyboard
 * stays down. Source-note pages load as the shared sentinel nears the
 * viewport. Renders nothing when the note has no inbound links. A failed
 * query shows an alert, because it means the index is broken.
 */
export function IncomingBacklinks({
  path,
  className,
}: IncomingBacklinksProps): ReactElement | null {
  const {
    groups,
    count,
    isError,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    loadMore,
  } = useBacklinkSources(path)
  const [expanded, setExpanded] = useBacklinksExpanded()
  const { openSource, onWikilinkClick } = useBacklinkNavigation()

  if (isError) {
    return (
      <section aria-label="Incoming backlinks" className={cn('mt-6', className)}>
        <p role="alert" className="text-sm text-text-muted">
          Couldn’t load backlinks.
        </p>
      </section>
    )
  }

  if (count === 0) {
    return null
  }

  return (
    <section aria-label="Incoming backlinks" className={cn('mt-6', className)}>
      <h3 className="text-sm font-medium text-text-muted">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-11 w-full items-center gap-2 text-left"
        >
          <ChevronRight
            aria-hidden
            className={cn('size-4 shrink-0 transition-transform', expanded && 'rotate-90')}
          />
          <span>{`Incoming backlink${count === 1 ? '' : 's'} (${count})`}</span>
        </button>
      </h3>

      {/* pl-6 is the header chevron plus its gap, so group titles line up with
          the header label. */}
      <div className="pl-6">
        {groups.map((group, index) => (
          <IncomingBacklinkGroup
            // Scoped to the open note: a source shared by two notes must not
            // carry its peeked or collapsed state from one note's section to
            // the other's.
            key={`${path}:${group.path}`}
            source={group}
            first={index === 0}
            expanded={expanded}
            onOpen={openSource}
            onWikilinkClick={onWikilinkClick}
          />
        ))}
        <BacklinkLoadMore
          hasNextPage={hasNextPage}
          isFetchingNextPage={isFetchingNextPage}
          isFetchNextPageError={isFetchNextPageError}
          loadMore={loadMore}
          className="py-2"
          buttonClassName="-ml-2 min-h-11"
        />
      </div>
    </section>
  )
}
