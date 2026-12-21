import { Fragment, type ReactElement } from 'react'
import {
  CalendarDays,
  FileText,
  History,
  Paperclip,
  Search,
  TextSearch,
  type LucideIcon,
} from 'lucide-react'
import { isModEvent } from '@meowdown/core'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { useNoteLinkNavigation } from '@/hooks/use-note-link-navigation.ts'
import { useNoteLabel } from '@/hooks/use-note-label.ts'
import { useRouterActions } from '@/routing/router.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'
import {
  formatShortDate,
  isTagName,
  isToolPending,
  type AssistantPart,
  type NoteHitSummary,
} from '@reflect/core'
import { routeForPath } from '@reflect/app'

type ToolPart = Extract<AssistantPart, { kind: 'tool' }>

interface ChatToolChipProps {
  part: ToolPart
}

const TOOL_ICONS: Record<ToolPart['call']['tool'], LucideIcon> = {
  search: Search,
  find: TextSearch,
  recents: History,
  dailies: CalendarDays,
  assets: Paperclip,
  read: FileText,
}

/**
 * The transparent-context chip for one tool call: a spinner while pending, the
 * tool's icon after. A failed call appends its error and wraps, so a long
 * label never cuts the error off.
 */
export function ChatToolChip({ part }: ChatToolChipProps): ReactElement {
  const Icon = TOOL_ICONS[part.call.tool]
  return (
    <Marker className="items-start text-xs text-text-muted">
      <MarkerIcon>
        {isToolPending(part) ? <Spinner /> : <Icon aria-hidden className="size-3.5" />}
      </MarkerIcon>
      <MarkerContent className={part.error === null ? 'truncate' : undefined}>
        <ToolSummary part={part} />
        {part.error !== null ? <span>{` — ${part.error}`}</span> : null}
      </MarkerContent>
    </Marker>
  )
}

function ToolSummary({ part }: ChatToolChipProps): ReactElement {
  const { navigate } = useRouterActions()
  const dateFormat = useSetting('dateFormat')
  const { call } = part

  switch (call.tool) {
    case 'search': {
      const result = part.result?.tool === 'search' ? part.result : null
      return (
        <>
          {`Searched “${call.query}”`}
          {result !== null ? <NoteListing notes={result.hits} noun="note" /> : null}
        </>
      )
    }
    case 'find': {
      const result = part.result?.tool === 'find' ? part.result : null
      const groups = call.groups
        .map((group) => {
          const words = group.map((word) => `“${word}”`).join(' or ')
          return call.groups.length > 1 && group.length > 1 ? `(${words})` : words
        })
        .join(' and ')
      const range =
        call.from !== null || call.to !== null
          ? ` in ${call.from !== null ? formatShortDate(call.from, dateFormat) : '…'} – ${
              call.to !== null ? formatShortDate(call.to, dateFormat) : '…'
            }`
          : ''
      const linked = call.linksTo !== null ? ` linking to ${call.linksTo}` : ''
      const query = `${groups}${range}${linked}`
      if (result === null) {
        return <>{`Finding for ${query}`}</>
      }
      if (result.error !== null) {
        return (
          <>
            {`Couldn't find ${query}`}
            <span>{` — ${result.error}`}</span>
          </>
        )
      }
      const count = result.notes.length
      return (
        <>
          {`Found ${count} note${count === 1 ? '' : 's'}${result.truncated ? ' (more matched)' : ''} for ${query}${count === 0 ? '' : ': '}`}
          <NoteLinks notes={result.notes} />
        </>
      )
    }
    case 'recents': {
      const result = part.result?.tool === 'recents' ? part.result : null
      return (
        <>
          {'Listed '}
          {call.tag !== null && isTagName(call.tag) ? (
            <button
              type="button"
              onClick={() => navigate({ kind: 'allNotes', tag: call.tag })}
              className="underline-offset-2 hover:text-text hover:underline"
            >
              #{call.tag}
            </button>
          ) : (
            <span>{call.tag === null ? 'recent' : `#${call.tag}`}</span>
          )}
          {' notes'}
          {result === null ? null : result.error === null ? (
            <NoteListing notes={result.notes} noun="note" />
          ) : (
            <span>{` — ${result.error}`}</span>
          )}
        </>
      )
    }
    case 'dailies': {
      const result = part.result?.tool === 'dailies' ? part.result : null
      return (
        <>
          {`Listed daily notes ${formatShortDate(call.start, dateFormat)} – ${formatShortDate(call.end, dateFormat)}`}
          {result !== null ? <NoteListing notes={result.days} noun="day" /> : null}
        </>
      )
    }
    case 'assets': {
      const result = part.result?.tool === 'assets' ? part.result : null
      const assets = result?.assets ?? call.paths.map((path) => ({ path, error: null }))
      const labels = assets.map(({ path, error }) => {
        const name = path.split('/').pop() ?? path
        return error === null ? name : `${name} — ${error}`
      })
      return <>{`Read ${labels.join(', ')}`}</>
    }
    case 'read': {
      const result = part.result?.tool === 'read' ? part.result : null
      return (
        <>
          {'Read '}
          {result === null ? (
            <span>{call.paths.join(', ')}</span>
          ) : (
            <NoteLinks notes={result.notes} />
          )}
        </>
      )
    }
  }
}

interface NoteListingProps {
  notes: readonly NoteHitSummary[]
  noun: string
}

/**
 * ` · 2 notes: A, B`
 */
function NoteListing({ notes, noun }: NoteListingProps): ReactElement {
  return (
    <>
      {` · ${notes.length} ${noun}${notes.length === 1 ? '' : 's'}${notes.length === 0 ? '' : ': '}`}
      <NoteLinks notes={notes} />
    </>
  )
}

interface NoteLinksProps {
  notes: readonly { path: string; title: string | null; error?: string | null }[]
}

/**
 * Each note links through on its own, or shows its refusal.
 */
function NoteLinks({ notes }: NoteLinksProps): ReactElement {
  const navigateNoteLink = useNoteLinkNavigation()
  const noteLabel = useNoteLabel()
  return (
    <>
      {notes.map(({ path, title, error = null }, index) => (
        <Fragment key={`${path}-${index}`}>
          {index > 0 ? <span>, </span> : null}
          {error === null ? (
            <button
              type="button"
              onClick={(event) => {
                navigateNoteLink({
                  target: routeForPath(path),
                  openInNewWindow: isModEvent(event),
                })
              }}
              className="underline-offset-2 hover:text-text hover:underline"
            >
              {title === null ? path : noteLabel({ path, title })}
            </button>
          ) : (
            <span>{`${path} — ${error}`}</span>
          )}
        </Fragment>
      ))}
    </>
  )
}
