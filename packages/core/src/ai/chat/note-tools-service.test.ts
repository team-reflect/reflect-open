import type { DailyNoteRow } from '@reflect/types'
import { createTestGraphSessionService } from '../../testing/graph-session.ts'
import { describe, expect, it, vi } from 'vitest'
import { AppError } from '../../errors.ts'
import type { ToolExecutionOptions } from '@reflect/modules/ai'
import type {
  FindAllOptions,
  FindAllResult,
  RetrievalHit,
  RetrieveOptions,
} from '../../embeddings/retrieval-service.ts'
import type { DailyNotesRange } from '../../daily/daily-note-service.ts'
import type { ParsedSearchQuery } from '../../indexing/filter-query.ts'
import type { FilteredSearchHit, FilteredSearchOptions } from '../../indexing/search-service.ts'
import {
  ASSET_UNAVAILABLE_ERROR,
  MAX_ASSET_DESCRIPTION_CHARS,
  MAX_READ_ASSETS,
  NO_ASSET_DESCRIPTION_ERROR,
  NOT_AN_ASSET_ERROR,
  readAssetsInput,
  type ReadAssetResult,
  type ReadAssetsOutput,
} from './read-assets.ts'
import {
  MAX_NOTE_CONTENT_CHARS,
  MAX_READ_NOTES,
  readNotesInput,
  type ReadNoteResult,
  type ReadNotesOutput,
} from './read-notes.ts'
import { createAssetPrivacyService } from '../../assets/asset-privacy-service.ts'
import { createPrivacyService } from '../../privacy/privacy-service.ts'
import {
  createTestNoteFileService,
  createTestRetrievalService,
  createTestXArchiveService,
} from '../../testing/index.ts'
import {
  createNoteToolsService,
  INVALID_TAG_ERROR,
  MAX_DAILY_NOTE_DAYS,
  MAX_FIND_NOTES,
  NOTE_TOOLS_NAMESPACE,
  UNKNOWN_LINK_TARGET_ERROR,
  UNSEARCHABLE_WORDS_ERROR,
  REVERSED_RANGE_ERROR,
  findInNotesInput,
  type FindInNotesOutput,
  type ListDailyNotesOutput,
  type ListRecentNotesOutput,
  type NoteTools,
  type SearchNotesOutput,
} from './note-tools-service.ts'

/**
 * The effects one test scripts; the rest answer as an empty graph does.
 */
interface ToolEffects {
  retrieveFn?: (query: string, options?: RetrieveOptions) => Promise<RetrievalHit[]>
  findAllFn?: (
    groups: readonly (readonly string[])[],
    options: FindAllOptions,
  ) => Promise<FindAllResult>
  readNoteFn?: (path: string) => Promise<string>
  searchFn?: (
    parsed: ParsedSearchQuery,
    options?: FilteredSearchOptions,
  ) => Promise<FilteredSearchHit[]>
  listDailyNotesFn?: (range: DailyNotesRange) => Promise<DailyNoteRow[]>
  assetReferencingNotePathsFn?: (assetPath: string, owners?: readonly string[]) => Promise<string[]>
  xArchiveOwners?: Readonly<Record<string, readonly string[]>>
  semanticSearchEnabled?: boolean
}

/**
 * One `list_recent_notes` query: the tag keys and the search options.
 */
type RecentQuery = FilteredSearchOptions & { tags: string[] }

/**
 * The tool set of a `NoteToolsService` over `effects`, with the real privacy gate.
 */
function buildNoteTools(effects: ToolEffects = {}): NoteTools {
  const noteFile = createTestNoteFileService()
  vi.spyOn(noteFile, 'read').mockImplementation(async (path: string): Promise<string> => {
    if (effects.readNoteFn === undefined) {
      throw new AppError('notFound', `${path} not found`)
    }
    return await effects.readNoteFn(path)
  })
  const retrieval = createTestRetrievalService()
  vi.spyOn(retrieval, 'retrieve').mockImplementation(
    effects.retrieveFn ?? (() => Promise.resolve([])),
  )
  vi.spyOn(retrieval, 'findAll').mockImplementation(
    effects.findAllFn ?? (() => Promise.resolve({ ok: true, hits: [], truncated: false })),
  )
  const assetReferences = {
    notePaths: effects.assetReferencingNotePathsFn ?? (() => Promise.resolve([])),
  }
  const xArchive = createTestXArchiveService(
    effects.xArchiveOwners === undefined ? {} : { owners: effects.xArchiveOwners },
  )
  return createNoteToolsService({
    retrieval,
    noteFile,
    search: { searchWithFilters: effects.searchFn ?? (() => Promise.resolve([])) },
    dailyNotes: { listDailyNotes: effects.listDailyNotesFn ?? (() => []) },
    assetReferences,
    assetPrivacy: createAssetPrivacyService({ noteFile, xArchive, assetReferences }),
    xArchive,
    privacy: createPrivacyService({
      noteFile,
      graphSession: createTestGraphSessionService({ graph: { generation: 1 } }),
    }),
  }).build({ semanticSearchEnabled: effects.semanticSearchEnabled ?? true, generation: 1 })
}

const CALL: ToolExecutionOptions<Record<string, unknown>> = {
  toolCallId: 'call-1',
  messages: [],
  context: {},
}

// Sentinels that cannot collide with prompt copy or fixture prose, so the
// not-in-payload assertions below can never pass vacuously.
const PRIVATE_TITLE = 'sentinel-title-01jxq3'
const PRIVATE_PATH = 'notes/sentinel-path-01jxq3.md'
const PRIVATE_BODY = 'sentinel-body-01jxq3'

function hit(overrides: Partial<RetrievalHit>): RetrievalHit {
  return {
    path: 'notes/public.md',
    title: 'Public note',
    score: 1,
    snippet: 'a public snippet',
    heading: null,
    isPrivate: false,
    ...overrides,
  }
}

function recentHit(overrides: Partial<FilteredSearchHit>): FilteredSearchHit {
  return {
    path: 'notes/public.md',
    title: 'Public note',
    highlightedTitle: 'Public note',
    dailyDate: null,
    snippet: null,
    preview: 'a public preview',
    mtime: 1_750_000_000_000,
    isPinned: false,
    isPrivate: false,
    tags: [],
    ...overrides,
  }
}

function dailyRow(date: string, overrides: Partial<DailyNoteRow> = {}): DailyNoteRow {
  return {
    path: `daily/${date}.md`,
    title: date,
    dailyDate: date,
    preview: 'a daily preview',
    mtime: 1_750_000_000_000,
    isPrivate: false,
    ...overrides,
  }
}

async function runSearch(
  tools: NoteTools,
  input: { query: string; limit?: number },
): Promise<SearchNotesOutput> {
  return await tools.search_notes.execute(input, CALL)
}

async function runReadNotes(tools: NoteTools, paths: string[]): Promise<ReadNotesOutput> {
  return await tools.read_notes.execute({ paths }, CALL)
}

async function runRead(tools: NoteTools, path: string): Promise<ReadNoteResult> {
  const [note] = (await runReadNotes(tools, [path])).notes
  if (note === undefined) {
    throw new Error('read_notes returned no notes')
  }
  return note
}

async function runReadAssets(tools: NoteTools, paths: string[]): Promise<ReadAssetsOutput> {
  return await tools.read_assets.execute({ paths }, CALL)
}

async function runReadAsset(tools: NoteTools, path: string): Promise<ReadAssetResult> {
  const [asset] = (await runReadAssets(tools, [path])).assets
  if (asset === undefined) {
    throw new Error('read_assets returned no assets')
  }
  return asset
}

async function runRecents(
  tools: NoteTools,
  input: { limit?: number; tag?: string | null },
): Promise<ListRecentNotesOutput> {
  return await tools.list_recent_notes.execute(input, CALL)
}

async function runDailies(
  tools: NoteTools,
  input: { start: string; end: string },
): Promise<ListDailyNotesOutput> {
  return await tools.list_daily_notes.execute(input, CALL)
}

describe('search_notes', () => {
  it('always retrieves with excludePrivateContent', async () => {
    const seen: Array<RetrieveOptions | undefined> = []
    const tools = buildNoteTools({
      retrieveFn: (_query, options) => {
        seen.push(options)
        return Promise.resolve([])
      },
    })
    await runSearch(tools, { query: 'atlas' })
    expect(seen).toEqual([{ limit: 8, mode: 'hybrid', excludePrivateContent: true }])
  })

  it('uses lexical retrieval when semantic search is disabled', async () => {
    const seen: Array<RetrieveOptions | undefined> = []
    const tools = buildNoteTools({
      semanticSearchEnabled: false,
      retrieveFn: (_query, options) => {
        seen.push(options)
        return Promise.resolve([])
      },
    })
    await runSearch(tools, { query: 'atlas' })
    expect(seen).toEqual([{ limit: 8, mode: 'lexical', excludePrivateContent: true }])
  })

  it('drops private hits entirely — not even the title goes out', async () => {
    const tools = buildNoteTools({
      retrieveFn: () => {
        return Promise.resolve([
          hit({}),
          hit({ path: PRIVATE_PATH, title: PRIVATE_TITLE, snippet: '', isPrivate: true }),
        ])
      },
      readNoteFn: () => Promise.resolve('a public body\n'),
    })
    const output = await runSearch(tools, { query: 'diary' })
    const payload = JSON.stringify(output)
    expect(payload).not.toContain(PRIVATE_TITLE)
    expect(payload).not.toContain(PRIVATE_PATH)
    expect(output.hits).toEqual([
      { path: 'notes/public.md', title: 'Public note', snippet: 'a public snippet', heading: null },
    ])
  })

  it('drops a hit whose live frontmatter turned private before reindex (TOCTOU)', async () => {
    const tools = buildNoteTools({
      // The stale index still says public…
      retrieveFn: () => Promise.resolve([hit({ path: PRIVATE_PATH, title: PRIVATE_TITLE })]),
      // …but the note on disk was just marked private.
      readNoteFn: () => Promise.resolve('---\nprivate: true\n---\n# Diary\n'),
    })
    const output = await runSearch(tools, { query: 'diary' })
    expect(output.hits).toEqual([])
    expect(JSON.stringify(output)).not.toContain(PRIVATE_TITLE)
  })

  it('fails closed: an unreadable hit is dropped, not sent', async () => {
    const tools = buildNoteTools({
      retrieveFn: () => Promise.resolve([hit({ path: PRIVATE_PATH, title: PRIVATE_TITLE })]),
      readNoteFn: () => Promise.reject(new AppError('io', 'disk error')),
    })
    const output = await runSearch(tools, { query: 'diary' })
    expect(output.hits).toEqual([])
  })

  it('passes the requested limit through', async () => {
    const seen: Array<RetrieveOptions | undefined> = []
    const tools = buildNoteTools({
      retrieveFn: (_query, options) => {
        seen.push(options)
        return Promise.resolve([])
      },
    })
    await runSearch(tools, { query: 'atlas', limit: 3 })
    expect(seen[0]?.limit).toBe(3)
  })
})

/** Execute `find_in_notes` directly. */
async function runFind(
  tools: NoteTools,
  input: Parameters<NoteTools['find_in_notes']['execute']>[0],
): Promise<FindInNotesOutput> {
  return await tools.find_in_notes.execute(input, CALL)
}

describe('find_in_notes', () => {
  it('registers in the OpenAI namespace required by ChatGPT plans', () => {
    expect(buildNoteTools().find_in_notes.providerOptions).toEqual({
      openai: { namespace: NOTE_TOOLS_NAMESPACE },
    })
  })

  it('passes the groups, the note cap and the filters to retrieval', async () => {
    const seen: Array<{ groups: readonly (readonly string[])[]; options: FindAllOptions }> = []
    const tools = buildNoteTools({
      findAllFn: (groups, options) => {
        seen.push({ groups, options })
        return Promise.resolve({ ok: true, hits: [], truncated: false })
      },
    })
    await runFind(tools, { groups: [['Andy', 'Bob'], ['beets']], from: '2026-06-01', to: null })
    expect(seen).toEqual([
      {
        groups: [['Andy', 'Bob'], ['beets']],
        options: { limit: MAX_FIND_NOTES, from: '2026-06-01', to: null, linksTo: null },
      },
    ])
  })

  it('treats null and empty strings as unused optional inputs, as local models send them', () => {
    expect(findInNotesInput.parse({ groups: [['Andy']], from: '', to: null, linksTo: '' })).toEqual(
      { groups: [['Andy']], from: null, to: null, linksTo: null },
    )
  })

  it('returns the gated hits with their snippets and the truncation flag', async () => {
    const tools = buildNoteTools({
      findAllFn: () => Promise.resolve({ ok: true, hits: [hit({})], truncated: true }),
      readNoteFn: () => Promise.resolve('a public body\n'),
    })
    await expect(runFind(tools, { groups: [['Andy']] })).resolves.toEqual({
      ok: true,
      hits: [
        {
          path: 'notes/public.md',
          title: 'Public note',
          snippet: 'a public snippet',
          heading: null,
        },
      ],
      truncated: true,
    })
  })

  it('drops a hit whose live frontmatter turned private before reindex (TOCTOU)', async () => {
    const tools = buildNoteTools({
      findAllFn: () => {
        return Promise.resolve({
          ok: true,
          hits: [hit({ path: PRIVATE_PATH, title: PRIVATE_TITLE, snippet: PRIVATE_BODY })],
          truncated: false,
        })
      },
      readNoteFn: () => Promise.resolve('---\nprivate: true\n---\n# Diary\n'),
    })
    const output = await runFind(tools, { groups: [['diary']] })
    expect(output).toEqual({ ok: true, hits: [], truncated: false })
    const payload = JSON.stringify(output)
    expect(payload).not.toContain(PRIVATE_TITLE)
    expect(payload).not.toContain(PRIVATE_BODY)
  })

  it('refuses a link target that names no note', async () => {
    const tools = buildNoteTools({
      findAllFn: () => Promise.resolve({ ok: false, reason: 'unresolvedLink' }),
    })
    await expect(runFind(tools, { groups: [['Bob']], linksTo: 'Andrew' })).resolves.toEqual({
      ok: false,
      error: UNKNOWN_LINK_TARGET_ERROR,
    })
  })

  it('refuses a reversed date range', async () => {
    const tools = buildNoteTools({
      findAllFn: () => Promise.resolve({ ok: false, reason: 'reversedRange' }),
    })
    await expect(
      runFind(tools, { groups: [['Andy']], from: '2026-10-31', to: '2026-06-01' }),
    ).resolves.toEqual({ ok: false, error: REVERSED_RANGE_ERROR })
  })

  it('refuses words that cannot be searched', async () => {
    const tools = buildNoteTools({
      findAllFn: () => Promise.resolve({ ok: false, reason: 'unsearchableWords' }),
    })
    await expect(runFind(tools, { groups: [['--']] })).resolves.toEqual({
      ok: false,
      error: UNSEARCHABLE_WORDS_ERROR,
    })
  })
})

describe('read_notes', () => {
  it('reads several notes in one call, isolating a per-note miss', async () => {
    const bodies: Record<string, string> = {
      'notes/a.md': '# A\n\nAlpha.\n',
      'notes/b.md': '# B\n\nBeta.\n',
    }
    const tools = buildNoteTools({
      readNoteFn: (path) => {
        const body = bodies[path]
        if (body === undefined) {
          return Promise.reject(new AppError('notFound', 'no such note'))
        }
        return Promise.resolve(body)
      },
    })
    const output = await runReadNotes(tools, ['notes/a.md', 'notes/gone.md', 'notes/b.md'])
    // Order is preserved and a missing note refuses on its own; the readable
    // notes around it still come back.
    expect(output.notes.map((note) => note.ok)).toEqual([true, false, true])
    expect(output.notes[1]).toMatchObject({ ok: false, path: 'notes/gone.md' })
  })

  it('reads the first paths of an over-cap call and returns the rest as skipped', async () => {
    const readPaths: string[] = []
    const tools = buildNoteTools({
      readNoteFn: (path) => {
        readPaths.push(path)
        return Promise.resolve('# Note\n')
      },
    })
    const paths = Array.from({ length: MAX_READ_NOTES + 2 }, (_, i) => `notes/${i}.md`)
    const output = await runReadNotes(tools, readNotesInput.parse({ paths }).paths)
    expect(readPaths).toEqual(paths.slice(0, MAX_READ_NOTES))
    expect(output.skipped).toEqual(paths.slice(MAX_READ_NOTES))
  })

  it('returns the body without frontmatter, titled from the note', async () => {
    const tools = buildNoteTools({
      readNoteFn: () => {
        return Promise.resolve('---\npinned: true\n---\n# Project Atlas\n\nLaunch plan.\n')
      },
    })
    const output = await runRead(tools, 'notes/atlas.md')
    if (!output.ok) {
      expect.unreachable('expected a successful read')
    }
    expect(output.note.title).toBe('Project Atlas')
    expect(output.note.content).toBe('# Project Atlas\n\nLaunch plan.\n')
    expect(output.note.truncated).toBe(false)
  })

  it('refuses a private note from its live frontmatter', async () => {
    const tools = buildNoteTools({
      readNoteFn: () => Promise.resolve(`---\nprivate: true\n---\n# Diary\n\n${PRIVATE_BODY}\n`),
    })
    const output = await runRead(tools, PRIVATE_PATH)
    if (output.ok) {
      expect.unreachable('expected a refusal')
    }
    expect(output.error).toContain('private')
    expect(JSON.stringify(output)).not.toContain(PRIVATE_BODY)
  })

  it('reports a missing note instead of throwing', async () => {
    const tools = buildNoteTools({
      readNoteFn: () => Promise.reject(new AppError('notFound', 'no such note')),
    })
    const output = await runRead(tools, 'notes/gone.md')
    if (output.ok) {
      expect.unreachable('expected a miss')
    }
    expect(output.error).toContain('No note exists')
  })

  it('caps oversized notes and flags the cut', async () => {
    const body = 'x'.repeat(MAX_NOTE_CONTENT_CHARS + 10)
    const tools = buildNoteTools({ readNoteFn: () => Promise.resolve(body) })
    const output = await runRead(tools, 'notes/big.md')
    if (!output.ok) {
      expect.unreachable('expected a successful read')
    }
    expect(output.note.content.length).toBe(MAX_NOTE_CONTENT_CHARS)
    expect(output.note.truncated).toBe(true)
  })
})

describe('read_assets', () => {
  const ASSET = 'assets/chart.png'
  const SIDECAR = 'assets/chart.png.reflect.md'
  const DESCRIPTION_BODY = 'sentinel-description-01jxq3'
  const PUBLIC_REF = '# Board deck\n\n![chart](assets/chart.png)\n'
  const PRIVATE_REF = `---\nprivate: true\n---\n# Diary\n\n![chart](assets/chart.png)\n`

  /**
   * Tools over an in-memory file map and a fixed referencing-notes answer.
   */
  function assetTools(files: Record<string, string>, refs: string[]): NoteTools {
    return buildNoteTools({
      readNoteFn: (path) => {
        const source = files[path]
        if (source === undefined) {
          return Promise.reject(new AppError('notFound', 'no such file'))
        }
        return Promise.resolve(source)
      },
      assetReferencingNotePathsFn: () => Promise.resolve(refs),
    })
  }

  it('returns the sidecar body without frontmatter for a public-referenced asset', async () => {
    const tools = assetTools(
      {
        [SIDECAR]: `---\nreflectAsset: true\nsource: ${ASSET}\n---\nA bar chart.\n\nOCR: ${DESCRIPTION_BODY}\n`,
        'notes/deck.md': PUBLIC_REF,
      },
      ['notes/deck.md'],
    )
    const output = await runReadAsset(tools, ASSET)
    if (!output.ok) {
      expect.unreachable('expected a successful read')
    }
    expect(output.asset.path).toBe(ASSET)
    expect(output.asset.description).toBe(`A bar chart.\n\nOCR: ${DESCRIPTION_BODY}`)
    expect(output.asset.truncated).toBe(false)
  })

  it('asks the X archive for the owners of an archived media file', async () => {
    const media = 'assets/x/media/1.jpg'
    const archive = 'assets/x/posts/1.json'
    const seenOwners: (readonly string[] | undefined)[] = []
    const files: Record<string, string> = {
      [`${media}.reflect.md`]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`,
      'notes/post.md': `# Post\n\n![post](${archive})\n`,
    }
    const tools = buildNoteTools({
      readNoteFn: (path) => {
        const source = files[path]
        if (source === undefined) {
          return Promise.reject(new AppError('notFound', 'no such file'))
        }
        return Promise.resolve(source)
      },
      assetReferencingNotePathsFn: (_assetPath, owners) => {
        seenOwners.push(owners)
        return Promise.resolve(['notes/post.md'])
      },
      xArchiveOwners: { [media]: [archive] },
    })

    const output = await runReadAsset(tools, media)

    // The note embeds the archive file, not the media file: only the owners
    // from the X archive make the asset count as publicly referenced.
    expect(seenOwners).toEqual([[archive]])
    expect(output.ok).toBe(true)
  })

  it('canonicalizes markdown-spelled paths to the indexed assets/… form', async () => {
    const spacedSidecar = 'assets/chart one.png.reflect.md'
    const tools = assetTools(
      {
        [SIDECAR]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`,
        [spacedSidecar]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`,
        'notes/deck.md': '# Deck\n\n![a](assets/chart.png)\n\n![b](assets/chart%20one.png)\n',
      },
      ['notes/deck.md'],
    )
    for (const [spelled, canonical] of [
      ['./assets/chart.png', ASSET],
      ['assets/chart%20one.png', 'assets/chart one.png'],
    ] as const) {
      const output = await runReadAsset(tools, spelled)
      if (!output.ok) {
        expect.unreachable(`expected a successful read for ${spelled}`)
      }
      expect(output.asset.path).toBe(canonical)
      expect(output.asset.description).toBe(DESCRIPTION_BODY)
    }
  })

  it('reads several assets in one call, isolating a per-asset miss', async () => {
    const tools = assetTools(
      {
        [SIDECAR]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`,
        'notes/deck.md': PUBLIC_REF,
      },
      ['notes/deck.md'],
    )
    const output = await runReadAssets(tools, [ASSET, 'assets/undescribed.pdf'])
    expect(output.assets.map((asset) => asset.ok)).toEqual([true, false])
    expect(output.assets[1]).toMatchObject({
      ok: false,
      path: 'assets/undescribed.pdf',
      error: NO_ASSET_DESCRIPTION_ERROR,
    })
  })

  it('reads the first paths of an over-cap call and returns the rest as skipped', async () => {
    const tools = assetTools({}, [])
    const paths = Array.from({ length: MAX_READ_ASSETS + 2 }, (_, i) => `assets/${i}.png`)
    const output = await runReadAssets(tools, readAssetsInput.parse({ paths }).paths)
    expect(output.assets).toHaveLength(MAX_READ_ASSETS)
    expect(output.skipped).toEqual(paths.slice(MAX_READ_ASSETS))
  })

  it('refuses when any referencing note is private — live, and without the description', async () => {
    const tools = assetTools(
      {
        [SIDECAR]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`,
        'notes/deck.md': PUBLIC_REF,
        [PRIVATE_PATH]: PRIVATE_REF,
      },
      ['notes/deck.md', PRIVATE_PATH],
    )
    const output = await runReadAsset(tools, ASSET)
    if (output.ok) {
      expect.unreachable('expected a refusal')
    }
    expect(output.error).toBe(ASSET_UNAVAILABLE_ERROR)
    expect(JSON.stringify(output)).not.toContain(DESCRIPTION_BODY)
  })

  it('refuses an asset no note references, with the same unspecific message', async () => {
    const tools = assetTools(
      { [SIDECAR]: `---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n` },
      [],
    )
    const output = await runReadAsset(tools, ASSET)
    if (output.ok) {
      expect.unreachable('expected a refusal')
    }
    expect(output.error).toBe(ASSET_UNAVAILABLE_ERROR)
    expect(JSON.stringify(output)).not.toContain(DESCRIPTION_BODY)
  })

  it('fails closed when a referencing note cannot be read', async () => {
    const tools = buildNoteTools({
      readNoteFn: (path) => {
        if (path === SIDECAR) {
          return Promise.resolve(`---\nreflectAsset: true\n---\n${DESCRIPTION_BODY}\n`)
        }
        return Promise.reject(new AppError('io', 'disk error'))
      },
      assetReferencingNotePathsFn: () => Promise.resolve(['notes/deck.md']),
    })
    const output = await runReadAsset(tools, ASSET)
    if (output.ok) {
      expect.unreachable('expected a refusal')
    }
    expect(output.error).toBe(ASSET_UNAVAILABLE_ERROR)
  })

  it('rejects a non-asset path without touching the filesystem', async () => {
    const reads: string[] = []
    const tools = buildNoteTools({
      readNoteFn: (path) => {
        reads.push(path)
        return Promise.reject(new AppError('notFound', 'no such file'))
      },
      assetReferencingNotePathsFn: () => Promise.resolve([]),
    })
    for (const path of ['notes/secret.md', 'assets/chart.png.reflect.md']) {
      const output = await runReadAsset(tools, path)
      if (output.ok) {
        expect.unreachable('expected a refusal')
      }
      expect(output.error).toBe(NOT_AN_ASSET_ERROR)
    }
    expect(reads).toEqual([])
  })

  it('treats an empty sidecar body as no description', async () => {
    const tools = assetTools(
      { [SIDECAR]: '---\nreflectAsset: true\n---\n\n', 'notes/deck.md': PUBLIC_REF },
      ['notes/deck.md'],
    )
    const output = await runReadAsset(tools, ASSET)
    if (output.ok) {
      expect.unreachable('expected a miss')
    }
    expect(output.error).toBe(NO_ASSET_DESCRIPTION_ERROR)
  })

  it('answers unavailable, not no-description, for a blocked asset with an empty sidecar', async () => {
    const tools = assetTools(
      { [SIDECAR]: '---\nreflectAsset: true\n---\n\n', [PRIVATE_PATH]: PRIVATE_REF },
      [PRIVATE_PATH],
    )
    const output = await runReadAsset(tools, ASSET)
    if (output.ok) {
      expect.unreachable('expected a refusal')
    }
    expect(output.error).toBe(ASSET_UNAVAILABLE_ERROR)
  })

  it('caps an oversized description and flags the cut', async () => {
    const tools = assetTools(
      {
        [SIDECAR]: 'x'.repeat(MAX_ASSET_DESCRIPTION_CHARS + 10),
        'notes/deck.md': PUBLIC_REF,
      },
      ['notes/deck.md'],
    )
    const output = await runReadAsset(tools, ASSET)
    if (!output.ok) {
      expect.unreachable('expected a successful read')
    }
    expect(output.asset.description.length).toBe(MAX_ASSET_DESCRIPTION_CHARS)
    expect(output.asset.truncated).toBe(true)
  })
})

describe('list_recent_notes', () => {
  it('queries with the default limit and no tag', async () => {
    const seen: RecentQuery[] = []
    const tools = buildNoteTools({
      searchFn: (parsed, options) => {
        seen.push({ tags: parsed.filters.tags, ...options })
        return Promise.resolve([])
      },
    })
    await runRecents(tools, {})
    expect(seen).toEqual([{ tags: [], limit: 10, notesOnly: true, excludePrivate: true }])
  })

  it('passes an explicit limit and tag through', async () => {
    const seen: RecentQuery[] = []
    const tools = buildNoteTools({
      searchFn: (parsed, options) => {
        seen.push({ tags: parsed.filters.tags, ...options })
        return Promise.resolve([])
      },
    })
    await runRecents(tools, { limit: 3, tag: 'Book' })
    expect(seen).toEqual([{ tags: ['book'], limit: 3, notesOnly: true, excludePrivate: true }])
  })

  it('treats an explicit null tag as no filter', async () => {
    const seen: RecentQuery[] = []
    const tools = buildNoteTools({
      searchFn: (parsed, options) => {
        seen.push({ tags: parsed.filters.tags, ...options })
        return Promise.resolve([])
      },
    })
    await runRecents(tools, { tag: null })
    expect(seen).toEqual([{ tags: [], limit: 10, notesOnly: true, excludePrivate: true }])
  })

  it('refuses a non-tag filter without querying, pointing at the no-tag call', async () => {
    const seen: RecentQuery[] = []
    const tools = buildNoteTools({
      searchFn: (parsed, options) => {
        seen.push({ tags: parsed.filters.tags, ...options })
        return Promise.resolve([])
      },
    })
    for (const tag of ['*', ' ', '#book', ']INVALIDNOFILTER[']) {
      const output = await runRecents(tools, { tag })
      if (output.ok) {
        expect.unreachable('expected a refusal')
      }
      expect(output.tag).toBe(tag)
      expect(output.error).toBe(INVALID_TAG_ERROR)
    }
    expect(seen).toEqual([])
  })

  it('maps rows onto listings: preview as snippet, ISO modifiedAt, no daily date', async () => {
    const mtime = 1_750_000_000_000
    const tools = buildNoteTools({
      searchFn: () => Promise.resolve([recentHit({ mtime })]),
      readNoteFn: () => Promise.resolve('a public body\n'),
    })
    const output = await runRecents(tools, {})
    if (!output.ok) {
      expect.unreachable('expected a listing')
    }
    expect(output.notes).toEqual([
      {
        path: 'notes/public.md',
        title: 'Public note',
        dailyDate: null,
        snippet: 'a public preview',
        modifiedAt: new Date(mtime).toISOString(),
      },
    ])
  })

  it('drops a row whose live frontmatter turned private before reindex (TOCTOU)', async () => {
    const tools = buildNoteTools({
      searchFn: () => {
        return Promise.resolve([recentHit({ path: PRIVATE_PATH, title: PRIVATE_TITLE })])
      },
      readNoteFn: () => Promise.resolve('---\nprivate: true\n---\n# Diary\n'),
    })
    const output = await runRecents(tools, {})
    if (!output.ok) {
      expect.unreachable('expected a listing')
    }
    expect(output.notes).toEqual([])
    expect(JSON.stringify(output)).not.toContain(PRIVATE_TITLE)
  })

  it('fails closed: an unreadable row is dropped, not sent', async () => {
    const tools = buildNoteTools({
      searchFn: () => Promise.resolve([recentHit({})]),
      readNoteFn: () => Promise.reject(new AppError('io', 'disk error')),
    })
    const output = await runRecents(tools, {})
    if (!output.ok) {
      expect.unreachable('expected a listing')
    }
    expect(output.notes).toEqual([])
  })
})

describe('list_daily_notes', () => {
  it('queries the inclusive range with one row past the day cap', async () => {
    const seen: DailyNotesRange[] = []
    const tools = buildNoteTools({
      listDailyNotesFn: (range) => {
        seen.push(range)
        return Promise.resolve([])
      },
    })
    await runDailies(tools, { start: '2026-06-01', end: '2026-06-30' })
    expect(seen).toEqual([
      { start: '2026-06-01', end: '2026-06-30', limit: MAX_DAILY_NOTE_DAYS + 1 },
    ])
  })

  it('maps days with their dates and stays untruncated within the cap', async () => {
    const tools = buildNoteTools({
      listDailyNotesFn: () => Promise.resolve([dailyRow('2026-06-10'), dailyRow('2026-06-09')]),
      readNoteFn: () => Promise.resolve('a public body\n'),
    })
    const output = await runDailies(tools, { start: '2026-06-01', end: '2026-06-30' })
    expect(output.truncated).toBe(false)
    expect(output.days.map((day) => day.dailyDate)).toEqual(['2026-06-10', '2026-06-09'])
    expect(output.days[0]?.path).toBe('daily/2026-06-10.md')
  })

  it('cuts an over-cap range to the cap and flags the truncation', async () => {
    const days = Array.from({ length: MAX_DAILY_NOTE_DAYS + 1 }, (_, index) => {
      return dailyRow(`2026-05-${String(index + 1).padStart(2, '0')}`)
    })
    const tools = buildNoteTools({
      listDailyNotesFn: () => Promise.resolve(days),
      readNoteFn: () => Promise.resolve('a public body\n'),
    })
    const output = await runDailies(tools, { start: '2026-05-01', end: '2026-06-30' })
    expect(output.truncated).toBe(true)
    expect(output.days).toHaveLength(MAX_DAILY_NOTE_DAYS)
  })

  it('drops a daily whose live frontmatter turned private before reindex (TOCTOU)', async () => {
    const tools = buildNoteTools({
      listDailyNotesFn: () => {
        return Promise.resolve([
          dailyRow('2026-06-10', { path: PRIVATE_PATH, title: PRIVATE_TITLE }),
        ])
      },
      readNoteFn: () => Promise.resolve('---\nprivate: true\n---\n# Diary\n'),
    })
    const output = await runDailies(tools, { start: '2026-06-01', end: '2026-06-30' })
    expect(output.days).toEqual([])
    expect(JSON.stringify(output)).not.toContain(PRIVATE_TITLE)
  })
})
