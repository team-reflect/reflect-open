import type { TagFacet } from '@reflect/types'
import { page } from 'vitest/browser'
import { noop } from '@ocavue/utils'
import { describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { EMPTY_ALL_NOTES_FILTERS, type Route } from '@reflect/app'
import {
  markHighlight,
  type EmbedStatus,
  type FilteredSearchHit,
  type SearchService,
} from '@reflect/core'
import {
  TEST_EMBED_MODEL,
  createTestCoreServices,
  createTestDatabaseService,
  createTestEmbeddingRuntimeService,
  createTestRetrievalService,
  seedNotes,
  createTestPlatformService,
  type TestPlatformOptions,
} from '@reflect/core/testing'
import { useRouterState } from '@/routing/router.tsx'
import { MOBILE_PLATFORM, renderInApp } from '@/test-utils/render-in-app.tsx'
import { MobileAllNotes, matchingTagFacets, rowForHit } from './all-notes.tsx'

function hit(overrides: Partial<FilteredSearchHit>): FilteredSearchHit {
  return {
    path: 'notes/a.md',
    title: 'A',
    highlightedTitle: 'A',
    dailyDate: null,
    snippet: null,
    preview: '',
    mtime: 0,
    isPinned: false,
    isPrivate: false,
    tags: [],
    ...overrides,
  }
}

describe('rowForHit', () => {
  it('renders an FTS snippet as highlighted segments', () => {
    // \u0001/\u0002 are the index's highlight markers (core's search.ts).
    const row = rowForHit(hit({ snippet: `a ${markHighlight('match')} here` }), 'mdy')
    expect(row.snippet).toEqual([
      { text: 'a ', highlighted: false },
      { text: 'match', highlighted: true },
      { text: ' here', highlighted: false },
    ])
  })

  it('falls back to the stored preview when no text was searched', () => {
    const row = rowForHit(hit({ preview: 'First line of the note.' }), 'mdy')
    expect(row.snippet).toEqual([{ text: 'First line of the note.', highlighted: false }])
  })

  it('renders no snippet line for an empty preview', () => {
    expect(rowForHit(hit({}), 'mdy').snippet).toEqual([])
  })

  it('highlights free-text matches in the note title', () => {
    const row = rowForHit(
      hit({ title: 'Tim MacCaw', highlightedTitle: `${markHighlight('Tim Mac')}Caw` }),
      'mdy',
    )
    expect(row.titleSegments).toEqual([
      { text: 'Tim Mac', highlighted: true },
      { text: 'Caw', highlighted: false },
    ])
  })

  it('uses the index title markers for tokenizer-normalized matches', () => {
    const row = rowForHit(
      hit({ title: 'Café Alpha', highlightedTitle: `${markHighlight('Café')} Alpha` }),
      'mdy',
    )
    expect(row.titleSegments).toEqual([
      { text: 'Café', highlighted: true },
      { text: ' Alpha', highlighted: false },
    ])
  })

  it('does not highlight a body-only query that appears inside the title', () => {
    const row = rowForHit(hit({ title: 'Oscar plans', highlightedTitle: 'Oscar plans' }), 'mdy')
    expect(row.titleSegments).toEqual([{ text: 'Oscar plans', highlighted: false }])
  })

  it('allows regular notes, but not daily notes, to expose delete', () => {
    expect(rowForHit(hit({ path: 'notes/a.md', dailyDate: null }), 'mdy').canDelete).toBe(true)
    expect(
      rowForHit(hit({ path: 'daily/2026-08-15.md', dailyDate: '2026-08-15' }), 'mdy').canDelete,
    ).toBe(false)
  })

  it('titles a daily note by its day in the chosen date format, without highlights', () => {
    const daily = hit({
      path: 'daily/2026-08-15.md',
      title: '2026-08-15',
      highlightedTitle: `${markHighlight('2026')}-08-15`,
      dailyDate: '2026-08-15',
    })
    expect(rowForHit(daily, 'mdy').titleSegments).toEqual([
      { text: 'Sat, August 15th, 2026', highlighted: false },
    ])
    expect(rowForHit(daily, 'iso').titleSegments).toEqual([
      { text: '2026-08-15', highlighted: false },
    ])
  })
})

describe('matchingTagFacets', () => {
  const facets: TagFacet[] = [
    { tag: 'Book', count: 3 },
    { tag: 'notebook', count: 1 },
    { tag: 'work', count: 5 },
  ]

  it('matches case-insensitively on folded substrings', () => {
    expect(matchingTagFacets(facets, 'boo').map((facet) => facet.tag)).toEqual(['Book', 'notebook'])
  })

  it('lists every tag for a bare # (empty partial)', () => {
    expect(matchingTagFacets(facets, '')).toHaveLength(3)
  })
})

describe('MobileAllNotes', () => {
  it('Back from a restored tag view with no history clears the tag', async () => {
    let route: Route | null = null
    function Harness(): ReactElement {
      route = useRouterState().route
      const tag = route.kind === 'allNotes' ? route.tag : null
      return (
        <MobileAllNotes
          query=""
          onQueryChange={noop}
          tag={tag}
          filters={EMPTY_ALL_NOTES_FILTERS}
          onFiltersChange={noop}
        />
      )
    }
    await renderInApp(<Harness />, { route: { kind: 'allNotes', tag: 'work' } })

    await page.getByRole('button', { name: 'Back' }).click()

    expect(route).toEqual({ kind: 'allNotes', tag: null })
  })
})

describe('MobileAllNotes search mode', () => {
  async function renderSearch(
    query: string,
    embedStatus: EmbedStatus,
    platform: TestPlatformOptions = {},
  ) {
    const database = createTestDatabaseService()
    seedNotes(database, [{ path: 'notes/rust.md', markdown: '# Rust Notes\n' }])
    const searchWithFilters = vi
      .fn<SearchService['searchWithFilters']>()
      .mockResolvedValue([
        hit({ path: 'notes/lexical.md', title: 'Lexical', highlightedTitle: 'Lexical' }),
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
      ],
    })
    const core = createTestCoreServices({
      database,
      search: { searchWithFilters },
      retrieval,
      embeddingRuntime: createTestEmbeddingRuntimeService({ status: embedStatus }),
      platform: createTestPlatformService(platform),
    })
    const view = await renderInApp(
      <MobileAllNotes
        query={query}
        onQueryChange={noop}
        tag={null}
        filters={EMPTY_ALL_NOTES_FILTERS}
        onFiltersChange={noop}
      />,
      { core, route: { kind: 'allNotes', tag: null }, settings: { semanticSearchEnabled: true } },
    )
    return { view, searchWithFilters, retrieval }
  }

  it('asks for pinned notes first on iOS, unless the setting turns it off', async () => {
    const { view, searchWithFilters } = await renderSearch(
      '',
      { status: 'loading' },
      MOBILE_PLATFORM,
    )

    await expect.element(view.getByText('Lexical')).toBeVisible()
    expect(searchWithFilters.mock.calls.at(-1)?.[1]).toMatchObject({ pinnedFirst: true })

    view.core.settings.update({ allNotesPinnedFirst: 'off' })
    await vi.waitFor(() => {
      expect(searchWithFilters.mock.calls.at(-1)?.[1]).toMatchObject({ pinnedFirst: false })
    })
  })

  it('blends semantic hits into a plain query and shows the chunk text as the snippet', async () => {
    const { view, retrieval } = await renderSearch('rust', {
      status: 'ready',
      model: TEST_EMBED_MODEL,
    })

    await expect.element(view.getByText('borrow checker notes')).toBeVisible()
    await expect.element(view.getByText('Rust Notes')).toBeVisible()
    expect(view.container.querySelector('mark')).toBeNull()
    expect(retrieval.retrieveCalls()).toMatchObject([
      { query: 'rust', options: { mode: 'hybrid' } },
    ])
  })

  it('keeps a query with a filter token lexical', async () => {
    const { view, searchWithFilters, retrieval } = await renderSearch('rust is:pinned', {
      status: 'ready',
      model: TEST_EMBED_MODEL,
    })

    await expect.element(view.getByText('Lexical')).toBeVisible()
    expect(searchWithFilters.mock.calls.at(-1)?.[0]).toMatchObject({ text: 'rust', filtered: true })
    expect(retrieval.retrieveCalls()).toEqual([])
  })

  it('stays lexical while the model is not ready', async () => {
    const { view, retrieval } = await renderSearch('rust', { status: 'loading' })

    await expect.element(view.getByText('Lexical')).toBeVisible()
    expect(retrieval.retrieveCalls()).toEqual([])
  })
})
