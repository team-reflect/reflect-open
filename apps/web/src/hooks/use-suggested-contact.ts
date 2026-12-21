import { useQuery } from '@tanstack/react-query'
import type { ContactMatch } from '@reflect/core'
import { queryKeys } from '@/lib/query-client.ts'
import { useGraphInfo } from '@/providers/graph-provider.tsx'
import { useSetting } from '@/providers/settings-provider.tsx'
import { useCoreServices } from '@/services/services-provider.tsx'
import { useContactsCanLookup } from './use-contacts-state.ts'

/**
 * The Apple Contact this note's title exactly matches, or `null`. It answers
 * only when the integration is enabled, the permission readable, and the
 * note is not a daily note. Suppression follows Reflect Classic's model:
 *
 * - **content**: a body that already has contact details (an email, an
 *   `Email:`/`Phone:` bullet) gets no card. This also hides the card after Add.
 * - **dismissals**: a contact in the note's `ignoredContacts` frontmatter
 *   list never re-suggests; other contacts still may.
 *
 * Keyed under the `index` scope: resolving the card writes the note, the
 * watcher re-indexes it, and the index invalidation refetches this.
 */
export function useSuggestedContact(path: string): ContactMatch | null {
  const graph = useGraphInfo()
  const contactsEnabled = useSetting('contactsEnabled')
  // Re-render when the contacts gate changes; `showsSuggestionFor` reads it.
  useContactsCanLookup()
  const { contactSuggestions } = useCoreServices()
  const enabled = graph !== null && contactSuggestions.showsSuggestionFor({ contactsEnabled }, path)
  const { data } = useQuery({
    queryKey: queryKeys.index.suggestedContact(graph?.root, path),
    queryFn: () => contactSuggestions.suggestionFor(path),
    enabled,
  })
  // A disabled query still serves its last cached answer, so check the gate
  // here: the card drops as soon as the integration or permission goes off.
  return enabled ? (data ?? null) : null
}
