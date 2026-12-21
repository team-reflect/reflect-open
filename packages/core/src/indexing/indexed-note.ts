import { isIsoDate } from '@reflect/utils'
import type {
  IndexedAlias,
  IndexedClaim,
  IndexedEmail,
  IndexedLink,
  IndexedNote,
  IndexedTag,
  IndexedTask,
  NoteKind,
} from '@reflect/types'
import {
  markdownNoteReference,
  noteBasenameKey,
  wikiNoteReference,
} from '../graph/note-reference.ts'
import { dateFromDailyPath, foldGraphPath, isDaily, isTemplatePath } from '../graph/paths.ts'
import { hasSearchableChar } from '../lib/searchable-char.ts'
import {
  canonicalEmail,
  encodeTaskPath,
  extractEmailFields,
  foldKey,
  foldTag,
  gistBodyHash,
  isPinned,
  pinnedOrder,
  splitFrontmatter,
  subjectAliases,
  wikiLinkTargetForTitle,
  type ParsedNote,
} from '../markdown/index.ts'
import { previewSnippet } from './snippet.ts'
import { serializeWikiSuggestionAddress } from './suggest.ts'

/**
 * The index write payload: a {@link ParsedNote} flattened into the row-set the
 * Rust `index_apply` command upserts. Pure, no IO.
 *
 * The payload types are generated from `crates/types/src/index.rs`.
 */

/**
 * Version of the projection {@link buildIndexedNote} produces. Bump it whenever
 * the rows derived from an *unchanged* file change (a new column, a changed
 * derivation), so `NoteIndexer.sync` rebuilds graphs whose rows predate it. The
 * hash-based reconcile alone would never re-index an unchanged file, leaving
 * new columns at their migration defaults forever.
 */
export const PROJECTION_VERSION = 22

/**
 * Precedence of the spellings a note answers to (`note_claims.tier`): the
 * lowest tier claiming a key wins it. The numbers are the storage encoding:
 * migration 0019 and the CLI read the same values.
 */
export const CLAIM_TIER = {
  /**
   * Calendar-valid daily date (`daily/2026-07-26.md` answering to `2026-07-26`).
   */
  dailyDate: 1,
  /**
   * Authored title (frontmatter or first heading; filename when untitled).
   */
  title: 2,
  /**
   * Frontmatter or derived alias.
   */
  alias: 3,
  /**
   * Filename stem: the weakest address, how Obsidian names every note.
   */
  basename: 4,
} as const

export type {
  IndexedAlias,
  IndexedClaim,
  IndexedEmail,
  IndexedLink,
  IndexedNote,
  IndexedTag,
  IndexedTask,
  NoteKind,
}

/**
 * The `tasks.breadcrumbs` column's format: the ordered label array as one JSON
 * string.
 */
export function encodeTaskBreadcrumbs(breadcrumbs: readonly string[]): string {
  return JSON.stringify(breadcrumbs)
}

/**
 * The `aliases` projection: `aliases:` frontmatter verbatim, then the linkable
 * form of any rich title or rich frontmatter alias ({@link wikiLinkTargetForTitle}),
 * then the Reflect Classic subject aliases derived from the title (`Charlotte MacCaw // Mum`);
 * later stages skip keys an earlier row already claims. The derived rows are
 * index-only: the file's frontmatter is never rewritten to hold them. A
 * linkable-form row is only projected when it is an address a claim can
 * actually serve: distinct from its source's key and serializable as wiki-link
 * text ({@link serializeWikiSuggestionAddress}). The disk-fallback resolver
 * derives aliases through this same function, so index and disk agree.
 */
export function projectNoteAliases(parsed: ParsedNote): IndexedAlias[] {
  const aliases: IndexedAlias[] = parsed.frontmatter.aliases.map((alias) => ({
    alias,
    aliasKey: foldKey(alias),
  }))
  const claimed = new Set(aliases.map((row) => row.aliasKey))
  for (const richText of [parsed.title, ...parsed.frontmatter.aliases]) {
    const linkTarget = wikiLinkTargetForTitle(richText)
    const linkTargetKey = foldKey(linkTarget)
    if (
      linkTargetKey === foldKey(richText) ||
      claimed.has(linkTargetKey) ||
      serializeWikiSuggestionAddress(linkTarget, null) === null
    ) {
      continue
    }
    claimed.add(linkTargetKey)
    aliases.push({ alias: linkTarget, aliasKey: linkTargetKey })
  }
  for (const alias of subjectAliases(parsed.title)) {
    const aliasKey = foldKey(alias)
    if (claimed.has(aliasKey)) {
      continue
    }
    claimed.add(aliasKey)
    aliases.push({ alias, aliasKey })
  }
  return aliases
}

/**
 * Every folded spelling this note answers to, with the tier that settles a
 * contest against another note. Templates claim nothing: they are reachable
 * only through an explicit `templates/…` path.
 *
 * A note with no authored title already carries its filename as its title
 * (`deriveTitle`), so the filename tier only adds an address for a note
 * whose H1 or frontmatter title differs from its filename. A key a stronger
 * tier already claims is skipped, so `claim_count` counts notes, not
 * spellings.
 */
export function projectNoteClaims(
  parsed: ParsedNote,
  aliases: readonly IndexedAlias[],
): IndexedClaim[] {
  if (isTemplatePath(parsed.path)) {
    return []
  }
  const claims: IndexedClaim[] = []
  const seen = new Set<string>()
  const claim = (key: string, tier: number): void => {
    if (key !== '' && !seen.has(key)) {
      seen.add(key)
      claims.push({ key, tier })
    }
  }
  const date = isDaily(parsed.path) ? dateFromDailyPath(parsed.path) : null
  if (date !== null && isIsoDate(date)) {
    claim(date, CLAIM_TIER.dailyDate)
  }
  claim(foldKey(parsed.title), CLAIM_TIER.title)
  for (const alias of aliases) {
    claim(alias.aliasKey, CLAIM_TIER.alias)
  }
  claim(noteBasenameKey(parsed.path), CLAIM_TIER.basename)
  return claims
}

/**
 * The note's links as the index stores them: each `[[wiki]]` and Markdown
 * link with the name key and path key the backlinks view joins on. Shared by
 * the indexer and the suggested backlinks, so both read a note's links the
 * same way; each resolves them against its own data.
 */
export function projectNoteLinks(parsed: ParsedNote): IndexedLink[] {
  const wikiLinks: IndexedLink[] = parsed.wikiLinks.map((link) => {
    const reference = wikiNoteReference(link.target)
    const hasNameReading = reference?.kind === 'key' || reference?.kind === 'pathOrKey'
    return {
      kind: 'wiki' as const,
      targetRaw: link.target,
      // The classifier's own name key (fragment and `.md` stripped), so the
      // backlinks view joins exactly what navigation resolves. Empty when the
      // target has no name reading (a rooted path, `#self`, a refused URI):
      // no claim is ever '', so those rows can never name-join.
      targetKey: hasNameReading ? reference.key : '',
      targetPathKey:
        reference?.kind === 'path' || reference?.kind === 'pathOrKey'
          ? foldGraphPath(reference.path)
          : null,
      alias: link.alias ?? null,
      posFrom: link.from,
      posTo: link.to,
    }
  })
  const mdLinks: IndexedLink[] = parsed.links.map((link) => {
    const reference = markdownNoteReference(parsed.path, link.href)
    return {
      kind: 'md' as const,
      targetRaw: link.href,
      targetKey: link.href.toLowerCase(),
      targetPathKey: reference?.kind === 'path' ? foldGraphPath(reference.path) : null,
      alias: null,
      posFrom: link.from,
      posTo: link.to,
    }
  })
  return [...wikiLinks, ...mdLinks]
}

/**
 * Flatten a parsed note into the index payload. `meta.source` is the raw
 * markdown the note was parsed from.
 */
export function buildIndexedNote(
  parsed: ParsedNote,
  meta: { fileHash: string; mtime: number; source: string; assetText?: string },
): IndexedNote {
  const links = projectNoteLinks(parsed)
  const aliases = projectNoteAliases(parsed)
  const body = splitFrontmatter(meta.source).body

  return {
    path: parsed.path,
    id: parsed.id ?? null,
    title: parsed.title,
    titleKey: foldKey(parsed.title),
    pathKey: foldGraphPath(parsed.path),
    kind: isDaily(parsed.path) ? 'daily' : isTemplatePath(parsed.path) ? 'template' : 'note',
    dailyDate: isDaily(parsed.path) ? dateFromDailyPath(parsed.path) : null,
    isPrivate: parsed.frontmatter.private,
    isPinned: isPinned(parsed.frontmatter),
    pinnedOrder: pinnedOrder(parsed.frontmatter),
    gistUrl: parsed.frontmatter.gist?.url ?? null,
    // Staleness is a body-hash comparison (frontmatter excluded): publishing
    // writes the `gist` block itself, and a pin/private toggle is not an edit
    // worth a "republish" nudge.
    gistStale:
      parsed.frontmatter.gist !== undefined && gistBodyHash(body) !== parsed.frontmatter.gist.hash,
    fileHash: meta.fileHash,
    mtime: meta.mtime,
    text: body,
    assetText: meta.assetText ?? '',
    preview: previewSnippet(parsed.displayText, parsed.title),
    hasContent: parsed.displayText !== '' || hasSearchableChar(body),
    links,
    tags: parsed.tags.map((tag) => ({ tag, tagKey: foldTag(tag) })),
    aliases,
    claims: projectNoteClaims(parsed, aliases),
    emails: extractEmailFields(body).map((email) => ({ email, emailKey: canonicalEmail(email) })),
    // One reference can contribute several candidate spellings; the
    // projection stores each path once.
    assets: [...new Set(parsed.assets.map((asset) => asset.path))],
    tasks: parsed.tasks.map((task) => ({
      astPath: encodeTaskPath(task.astPath),
      markdown: task.markdown,
      breadcrumbs: [...task.breadcrumbs],
      checked: task.checked,
      dueDate: task.dueDate,
    })),
  }
}
