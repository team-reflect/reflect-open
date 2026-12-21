import { useCallback, type ReactElement } from 'react'
import type { ImageUrlResolver, WikiEmbedResolver } from '@meowdown/core'
import { errorMessage, splitFrontmatter, type NoteRevision } from '@reflect/core'
import { InlineAlert } from '@/components/inline-alert.tsx'
import { Spinner } from '@/components/ui/spinner.tsx'
import { MarkdownPreview } from '@/editor/markdown-preview.tsx'
import { useNoteRevisionText } from '@/hooks/use-note-history.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'

interface NoteRevisionPreviewProps {
  revision: NoteRevision
}

/** The selected revision rendered read-only, as the note looked then. */
export function NoteRevisionPreview({ revision }: NoteRevisionPreviewProps): ReactElement {
  const { text, error } = useNoteRevisionText(revision)
  const graph = useGraphInfo()
  const { attachments } = useCoreServices()
  // A passive preview, like the link hover preview: local raster images only,
  // never a network request. Attachments resolve against today's files, so
  // one deleted since shows as missing.
  const resolveImageUrl = useCallback<ImageUrlResolver>(
    (source) => {
      return graph === null
        ? undefined
        : attachments.resolvePreviewImageUrl(revision.path, source, graph.generation)
    },
    [attachments, graph, revision.path],
  )
  const resolveWikiEmbed = useCallback<WikiEmbedResolver>(
    ({ target }) => attachments.resolveWikiEmbed(target),
    [attachments],
  )

  if (error !== null) {
    return <InlineAlert tone="error">{errorMessage(error)}</InlineAlert>
  }
  if (text === undefined) {
    return (
      <div className="flex justify-center py-8">
        <Spinner className="size-4 text-text-muted" />
      </div>
    )
  }
  return (
    <MarkdownPreview
      content={splitFrontmatter(text).body}
      sourcePath={revision.path}
      interactive={false}
      resolveImageUrl={resolveImageUrl}
      resolveWikiEmbed={resolveWikiEmbed}
    />
  )
}
