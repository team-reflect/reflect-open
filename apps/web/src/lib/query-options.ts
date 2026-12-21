import { queryOptions } from '@tanstack/react-query'
import type {
  CoreServices,
  DailyNoteService,
  IndexQueryService,
  SuggestedBacklinkService,
} from '@reflect/core'
import { queryKeys } from '@/lib/query-client.ts'

export function createTemplatesQueryOptions(
  indexQuery: IndexQueryService,
  root: string | undefined,
) {
  return queryOptions({
    queryKey: queryKeys.index.templates(root),
    queryFn: () => indexQuery.listTemplates(),
  })
}

export function createDailyDatesQueryOptions(
  dailyNotes: DailyNoteService,
  root: string | undefined,
  start: string,
  end: string,
) {
  return queryOptions({
    queryKey: queryKeys.index.dailyDates(root, start, end),
    queryFn: () => dailyNotes.dailyDatesInRange(start, end),
  })
}

/** A note's suggested backlinks; see `useSuggestedBacklinks` for when it refetches. */
export function createSuggestedBacklinksQueryOptions(
  suggestedBacklinks: SuggestedBacklinkService,
  root: string | undefined,
  path: string,
) {
  return queryOptions({
    queryKey: queryKeys.suggestedBacklinks.note(root, path),
    queryFn: () => suggestedBacklinks.getSuggestedBacklinks(path),
  })
}

export function createChatConversationsQueryOptions(
  chatHistory: CoreServices['chatHistory'],
  root: string | undefined,
) {
  return queryOptions({
    queryKey: queryKeys.chat.conversations(root),
    queryFn: () => chatHistory.listRecent(),
  })
}
