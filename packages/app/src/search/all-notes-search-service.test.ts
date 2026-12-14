import { describe, expect, it } from 'vitest'
import {
  createSearchService,
  createWikiResolverService,
  parseSearchQuery,
  type FilteredSearchHit,
  type ParsedSearchQuery,
  type RetrieveOptions,
} from '@reflect/core'
import {
  createTestClockService,
  createTestCoreServices,
  createTestDatabaseService,
  createTestRetrievalService,
  seedNotes,
} from '@reflect/core/testing'
import { ALL_NOTES_SEARCH_LIMIT } from './all-notes-filters.ts'
import { createAllNotesSearchService } from './all-notes-search-service.ts'

const NOON_JUNE_9 = new Date(2026, 5, 9, 12).getTime()

function lexicalHit(path: string, title: string): FilteredSearchHit {
  return {
    path,
    title,
    highlightedTitle: title,
    dailyDate: null,
    snippet: null,
    preview: '',
    mtime: 0,
    isPinned: false,
    isPrivate: false,
    tags: [],
  }
}

function setup() {
  const searches: ParsedSearchQuery[] = []
  const retrieval = createTestRetrievalService({
    retrieve: () => [
      {
        path: 'notes/rust.md',
        title: 'Rust Notes',
        score: 0.9,
        snippet: 'borrow checker notes',
        heading: null,
        isPrivate: false,
      },
      {
        path: 'daily/2026-06-08.md',
        title: '2026-06-08',
        score: 0.5,
        snippet: '',
        heading: null,
        isPrivate: false,
      },
    ],
  })
  const database = createTestDatabaseService()
  const service = createAllNotesSearchService({
    search: {
      searchWithFilters: (parsed) => {
        searches.push(parsed)
        return Promise.resolve([lexicalHit('notes/lexical.md', 'Lexical')])
      },
    },
    retrieval,
    indexQuery: createTestCoreServices({ database }).indexQuery,
    clock: createTestClockService({ now: NOON_JUNE_9 }),
  })
  return { service, searches, retrieval }
}

describe('AllNotesSearchService', () => {
  it('adapts hybrid hits to All tab rows with their file time and pin', async () => {
    const database = createTestDatabaseService()
    seedNotes(database, [
      { path: 'notes/rust.md', markdown: '---\npinned: true\n---\n# Rust Notes\n', mtime: 5 },
      { path: 'daily/2026-06-08.md', markdown: 'Ferris\n', mtime: 7 },
    ])
    const retrieval = createTestRetrievalService({
      retrieve: () => [
        {
          path: 'notes/rust.md',
          title: 'Rust Notes',
          score: 0.9,
          snippet: 'borrow checker notes',
          heading: null,
          isPrivate: false,
        },
        {
          path: 'daily/2026-06-08.md',
          title: '2026-06-08',
          score: 0.5,
          snippet: '',
          heading: null,
          isPrivate: false,
        },
        {
          path: 'notes/gone.md',
          title: 'Gone',
          score: 0.4,
          snippet: 'removed since',
          heading: null,
          isPrivate: false,
        },
      ],
    })
    const service = createAllNotesSearchService({
      search: createSearchService({
        database,
        wikiResolver: createWikiResolverService({ database }),
      }),
      retrieval,
      indexQuery: createTestCoreServices({ database }).indexQuery,
      clock: createTestClockService(),
    })

    await expect(
      service.search(parseSearchQuery('rust'), { hybrid: true, pinnedFirst: true }),
    ).resolves.toEqual([
      {
        path: 'notes/rust.md',
        title: 'Rust Notes',
        highlightedTitle: 'Rust Notes',
        dailyDate: null,
        snippet: 'borrow checker notes',
        preview: '',
        mtime: 5,
        isPinned: true,
        isPrivate: false,
        tags: [],
      },
      {
        path: 'daily/2026-06-08.md',
        title: '2026-06-08',
        highlightedTitle: '2026-06-08',
        dailyDate: '2026-06-08',
        snippet: null,
        preview: '',
        mtime: 7,
        isPinned: false,
        isPrivate: false,
        tags: [],
      },
    ])
    const options: RetrieveOptions = { mode: 'hybrid', limit: ALL_NOTES_SEARCH_LIMIT }
    expect(retrieval.retrieveCalls()).toEqual([{ query: 'rust', options }])
    database.close()
  })

  it('keeps the All tab list and filtered queries on the filtered search', async () => {
    const { service, searches, retrieval } = setup()
    await service.search(parseSearchQuery(''), { hybrid: true, pinnedFirst: true })
    await service.search(parseSearchQuery('rust is:pinned'), {
      hybrid: true,
      pinnedFirst: true,
    })
    expect(searches).toMatchObject([
      { text: '', filtered: false },
      { text: 'rust', filtered: true },
    ])
    expect(retrieval.retrieveCalls()).toEqual([])
  })

  it('lists the no-text rows with their tags, in the asked order', async () => {
    const database = createTestDatabaseService()
    seedNotes(database, [
      {
        path: 'notes/pinned.md',
        markdown: '---\npinned: true\n---\n# Pinned\n#Zeta #alpha\n',
        mtime: 1,
      },
      { path: 'notes/newer.md', markdown: '# Newer\n#alpha\n', mtime: 30 },
      { path: 'notes/older.md', markdown: '# Older\nbody\n', mtime: 20 },
      { path: 'daily/2026-01-02.md', markdown: '#alpha\n', mtime: 10 },
    ])
    const service = createAllNotesSearchService({
      search: createSearchService({
        database,
        wikiResolver: createWikiResolverService({ database }),
      }),
      retrieval: createTestRetrievalService(),
      indexQuery: createTestCoreServices({ database }).indexQuery,
      clock: createTestClockService(),
    })
    const rows = (query: string, pinnedFirst: boolean): Promise<FilteredSearchHit[]> => {
      return service.search(parseSearchQuery(query), { hybrid: false, pinnedFirst })
    }
    const paths = async (query: string, pinnedFirst: boolean): Promise<string[]> => {
      return (await rows(query, pinnedFirst)).map((note) => note.path)
    }

    expect(await paths('', false)).toEqual(['notes/newer.md', 'notes/older.md', 'notes/pinned.md'])
    expect(await paths('', true)).toEqual(['notes/pinned.md', 'notes/newer.md', 'notes/older.md'])
    expect(await paths('is:pinned', false)).toEqual(['notes/pinned.md'])
    // A tag also lists the daily notes that carry it.
    expect(await paths('#Alpha', false)).toEqual([
      'notes/newer.md',
      'daily/2026-01-02.md',
      'notes/pinned.md',
    ])
    expect(await rows('is:pinned', false)).toMatchObject([
      {
        path: 'notes/pinned.md',
        title: 'Pinned',
        tags: ['alpha', 'Zeta'],
        mtime: 1,
        isPinned: true,
      },
    ])
    database.close()
  })

  it('resolves an updated-at preset against the clock', () => {
    const { service } = setup()
    expect(service.updatedPresetFilter('today')).toEqual({
      label: 'Today',
      afterMs: new Date(2026, 5, 9).getTime(),
      beforeMs: null,
    })
    expect(service.updatedPresetFilter('week')).toEqual({
      label: 'Last 7 days',
      afterMs: new Date(2026, 5, 3).getTime(),
      beforeMs: null,
    })
  })
})
