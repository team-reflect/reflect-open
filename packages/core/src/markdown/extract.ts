import type { LezerNodeName, Tree } from '@meowdown/markdown'
import { parseXPostId } from '@post-embed/schema'
import { dateFromDailyPath, isAttachmentPath, isDaily } from '../graph/paths.ts'
import { parseFrontmatter, splitFrontmatter } from './frontmatter.ts'
import { parseBody } from './grammar.ts'
import { foldTag } from './keys.ts'
import { parseInlineLink } from './link-syntax.ts'
import { headingLevelOf } from './node-types.ts'
import {
  buildPlainText,
  stripAtxHeadingMarks,
  unescapeMarkdownText,
  type PlainTextCut,
} from './plain-text.ts'
import { projectTasks } from './task-project.ts'
import { isWikiNodeName, wikiBracketStart } from './wiki-nodes.ts'
import type {
  AssetRef,
  Frontmatter,
  Heading,
  MarkdownLink,
  ParsedNote,
  Span,
  WikiLink,
} from './model.ts'

/**
 * Extraction (Plan 03): one walk of the Lezer tree derives every indexed
 * entity. All positions are original-file offsets: body offsets plus the
 * frontmatter `bodyOffset`.
 *
 * `@lezer/markdown` emits no nodes for plain text, so plain text is the body
 * minus the syntax ranges, and tags are scanned from the body outside code and URLs.
 */

// A `#tag`: boundary, a leading letter, then tag chars. Excludes `##`, `#123`, `a#b`.
const TAG_RE = /(^|\s)#(\p{L}[\p{L}\p{N}/_-]*)/gu
// The tag name grammar alone (no `#`, anchored).
const TAG_NAME_RE = /^\p{L}[\p{L}\p{N}/_-]*$/u

/**
 * Whether `value` is a possible tag name (the `#tag` grammar without the `#`).
 * The indexer never produces a name this rejects.
 */
export function isTagName(value: string): boolean {
  return TAG_NAME_RE.test(value)
}

/**
 * Names whose source range is markup to drop from plain text.
 */
function isSyntaxNode(name: string): boolean {
  return name.endsWith('Mark') || name === 'URL' || name === 'CodeInfo' || name === 'TaskMarker'
}

/**
 * Names whose range should not yield tags (code keeps `#` literal; URLs have `#frag`).
 */
function isTagExcludedNode(name: string): boolean {
  return (
    name === 'InlineCode' ||
    name === 'FencedCode' ||
    name === 'CodeBlock' ||
    name === 'URL' ||
    isWikiNodeName(name)
  )
}

function isLiteralPlainTextNode(name: string): boolean {
  return name === 'InlineCode' || name === 'FencedCode' || name === 'CodeBlock'
}

function cleanHeadingText(raw: string): string {
  const newline = raw.indexOf('\n')
  if (newline !== -1) {
    return unescapeMarkdownText(raw.slice(0, newline).trim()) // setext: heading text is the first line
  }
  return unescapeMarkdownText(stripAtxHeadingMarks(raw))
}

/**
 * GitHub-style anchor slug.
 */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, '')
    .replaceAll(/\s+/g, '-')
}

function hostOf(href: string): string | undefined {
  try {
    const url = new URL(href)
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.hostname
    }
  } catch {
    // A relative or non-URL href has no domain.
  }
  return undefined
}

function isAssetHref(href: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('#')) {
    return false // external scheme, protocol-relative, or in-page anchor
  }
  return /(?:^|\/)assets\//.test(href)
}

/**
 * Every graph-relative path an authored attachment reference can mean, in
 * resolution order.
 *
 * Reflect writes `assets/x.png` vault-root relative, while CommonMark and
 * Obsidian read it as source-relative, so both are kept. The index stores both;
 * only a path that exists on disk is consulted.
 *
 * An explicit `/x`, `./x`, or `../x` has one meaning and gets one candidate.
 */
export function attachmentReferenceCandidates(sourcePath: string, reference: string): string[] {
  if (/^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.startsWith('//')) {
    return []
  }
  const authored = decodeReferencePath(reference)
  if (authored === '') {
    return []
  }
  if (authored.startsWith('/')) {
    return keepAttachments([resolveSegments([], authored.slice(1))])
  }
  if (authored.startsWith('./') || authored.startsWith('../')) {
    return keepAttachments([resolveSegments(parentSegments(sourcePath), authored)])
  }
  return keepAttachments([
    resolveSegments(parentSegments(sourcePath), authored),
    resolveSegments([], authored),
  ])
}

/**
 * Strip the fragment and query, then percent-decode.
 */
function decodeReferencePath(reference: string): string {
  const beforeQuery = (reference.split('#')[0] ?? '').split('?')[0] ?? ''
  try {
    return decodeURIComponent(beforeQuery)
  } catch {
    return beforeQuery // a malformed escape keeps the raw spelling
  }
}

function parentSegments(sourcePath: string): readonly string[] {
  const segments = sourcePath.split('/')
  segments.pop()
  return segments
}

function resolveSegments(base: readonly string[], authored: string): string | null {
  if (authored.includes('\\') || authored.includes('\0')) {
    return null
  }
  const segments = [...base]
  for (const segment of authored.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (segments.pop() === undefined) {
        return null
      }
      continue
    }
    if (segment.startsWith('.')) {
      return null
    }
    segments.push(segment)
  }
  return segments.length === 0 ? null : segments.join('/')
}

function keepAttachments(candidates: readonly (string | null)[]): string[] {
  return [
    ...new Set(
      candidates.filter((path): path is string => path !== null && isAttachmentPath(path)),
    ),
  ]
}

/**
 * Whether this wiki-embed target names a supported attachment rather than a
 * note. The index and the editor share it, so they classify `![[x]]` the same.
 */
export function isAttachmentEmbedTarget(target: string): boolean {
  return target !== '' && isAttachmentPath(target.split('/').at(-1) ?? target)
}

/**
 * Wiki embeds are vault-root relative and never URL-decoded (Obsidian's
 * rules). A bare filename stays bare: only a live catalog knows its folder, and
 * the privacy gate matches it by basename. A target with no safe attachment
 * path (traversal, hidden components) returns null.
 */
export function wikiEmbedAssetPath(target: string): string | null {
  const path = resolveSegments([], target.replace(/^\//, ''))
  return path !== null && isAttachmentPath(path) ? path : null
}

/**
 * Canonicalize an asset href to the on-disk `assets/...` path. Every spelling of
 * one file (percent-encoded, `./`-prefixed, `..` segments) collapses to one
 * key, so a private referer cannot hide behind an alternate spelling.
 *
 * Decodes percent-escapes (a malformed escape keeps the raw href), then resolves
 * `.`/`..`/empty segments. The `AssetRef` span still points at the raw body text.
 */
function decodeAssetPath(href: string): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(href)
  } catch {
    decoded = href
  }
  const segments: string[] = []
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments.join('/')
}

/**
 * The canonical on-disk path for an href copied from raw Markdown, or `null`
 * when it is not an asset link. It applies the index's {@link decodeAssetPath}
 * rule, so every spelling resolves to the indexed key.
 */
export function canonicalAssetPath(href: string): string | null {
  return isAssetHref(href) ? decodeAssetPath(href) : null
}

function stringField(frontmatter: Frontmatter, key: string): string | undefined {
  const value = (frontmatter as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

function basename(path: string): string {
  const file = path.split('/').pop() ?? path
  return file.replace(/\.md$/i, '')
}

function readWikiLink(body: string, from: number, to: number, offset: number): WikiLink {
  const inner = body.slice(from + 2, to - 2)
  const pipe = inner.indexOf('|')
  const target = unescapeMarkdownText((pipe === -1 ? inner : inner.slice(0, pipe)).trim())
  const alias =
    pipe === -1 ? undefined : unescapeMarkdownText(inner.slice(pipe + 1).trim()) || undefined
  return { target, alias, from: from + offset, to: to + offset }
}

function readLink(body: string, from: number, to: number, offset: number): MarkdownLink | null {
  const parsed = parseInlineLink(body.slice(from, to))
  if (!parsed) {
    return null // only inline links are indexed
  }
  const { href, text } = parsed
  return { href, text, from: from + offset, to: to + offset, domain: hostOf(href) }
}

function inAnyRange(index: number, ranges: Span[]): boolean {
  return ranges.some((range) => index >= range.from && index < range.to)
}

function collectTags(body: string, excluded: Span[], into: Map<string, string>): void {
  for (const match of body.matchAll(TAG_RE)) {
    // Both groups are mandatory in TAG_RE, so a match always populates them.
    const hashIndex = (match.index ?? 0) + match[1]!.length
    if (inAnyRange(hashIndex, excluded)) {
      continue
    }
    const tag = match[2]!
    const key = foldTag(tag)
    if (!into.has(key)) {
      into.set(key, tag) // dedupe case-insensitively, keep first-seen casing
    }
  }
}

/**
 * The title the note's content authors (frontmatter `title:`, else the first
 * non-empty H1), or `null` when {@link deriveTitle} falls back to the path.
 * {@link hasAuthoredTitle} shares it, so the two cannot drift.
 */
function authoredTitle(frontmatter: Frontmatter, headings: Heading[]): string | null {
  const fmTitle = stringField(frontmatter, 'title')
  if (fmTitle && fmTitle.trim()) {
    return fmTitle.trim()
  }
  const h1 = headings.find((heading) => heading.level === 1 && heading.text)
  return h1 ? h1.text : null
}

/**
 * Whether the note has an authored title (frontmatter `title:` or a non-empty
 * H1) rather than a filename fallback.
 */
export function hasAuthoredTitle(note: Pick<ParsedNote, 'frontmatter' | 'headings'>): boolean {
  return authoredTitle(note.frontmatter, note.headings) !== null
}

function deriveTitle(frontmatter: Frontmatter, headings: Heading[], path: string): string {
  const authored = authoredTitle(frontmatter, headings)
  if (authored !== null) {
    return authored
  }
  if (isDaily(path)) {
    const date = dateFromDailyPath(path)
    if (date) {
      return date
    }
  }
  return basename(path)
}

/**
 * Record the plain-text spans of one node: syntax to cut and literal regions.
 * The one rule set behind a note's `displayText` and {@link plainTextSpans}.
 */
function collectPlainTextSpans(
  name: string,
  span: Span,
  cuts: Span[],
  literalRanges: Span[],
): void {
  if (isSyntaxNode(name)) {
    cuts.push(span)
  }
  if (isLiteralPlainTextNode(name)) {
    literalRanges.push(span)
  }
}

/**
 * The spans {@link plainTextOfRange} needs to render any range of an already
 * parsed body as plain text, by the same rules as a note's `displayText`
 * (wiki links are left whole for `plainTextOfRange` to flatten), plus table
 * cell delimiters: a single table row is read as one line of text.
 */
export function plainTextSpans(tree: Tree): { cuts: PlainTextCut[]; literalRanges: Span[] } {
  const cuts: PlainTextCut[] = []
  const literalRanges: Span[] = []
  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node
      collectPlainTextSpans(name, { from, to }, cuts, literalRanges)
      if (name === ('TableDelimiter' satisfies LezerNodeName)) {
        cuts.push({ from, to, replaceWithSpace: true })
      }
      return !isWikiNodeName(name)
    },
  })
  return { cuts, literalRanges }
}

/**
 * Parse one note's full source into the stable {@link ParsedNote} contract.
 */
export function parseNote(input: { path: string; source: string }): ParsedNote {
  const { path, source } = input
  const { raw, body, bodyOffset } = splitFrontmatter(source)
  const { data: frontmatter, warning } = parseFrontmatter(raw)
  const tree = parseBody(body)

  const wikiLinks: WikiLink[] = []
  const links: MarkdownLink[] = []
  const headings: Heading[] = []
  const assets: AssetRef[] = []
  const cuts: Span[] = [] // body coords: syntax to drop from plain text
  const tagExcluded: Span[] = [] // body coords: regions that don't yield tags
  const literalPlainText: Span[] = [] // body coords: regions that render backslashes literally

  tree.iterate({
    enter: (node) => {
      const { name, from, to } = node

      collectPlainTextSpans(name, { from, to }, cuts, literalPlainText)
      if (isTagExcludedNode(name)) {
        tagExcluded.push({ from, to })
      }

      if (isWikiNodeName(name)) {
        const wiki = readWikiLink(body, wikiBracketStart(node), to, bodyOffset)
        // `![[photo.png]]` names a file, not a note: it must never become a
        // backlink row or resolve through the note-key tiers. An unsafe
        // target (traversal, hidden components) stays a visible wiki link
        // that resolves to nothing, never an asset row.
        const assetPath =
          name === 'WikiEmbed' && isAttachmentEmbedTarget(wiki.target)
            ? wikiEmbedAssetPath(wiki.target)
            : null
        if (assetPath !== null) {
          assets.push({ path: assetPath, from: wiki.from, to: wiki.to })
        } else {
          wikiLinks.push(wiki)
        }
        return false
      }

      const headingLevel = headingLevelOf(node)
      if (headingLevel !== null) {
        const text = cleanHeadingText(body.slice(from, to))
        // `isTop` is the `Document` node: a heading anywhere else is nested in a
        // blockquote or list item, so it never opens or ends a real section.
        const topLevel = node.node.parent?.type.isTop === true
        headings.push({
          level: headingLevel,
          text,
          slug: slugify(text),
          topLevel,
          from: from + bodyOffset,
          to: to + bodyOffset,
        })
        return true
      }

      if (name === 'Link' || name === 'Image') {
        const link = readLink(body, from, to, bodyOffset)
        if (link) {
          const postId = parseXPostId(link.href)
          if (postId)
            // Index the logical archive reference even before capture, just like an
            // attachment link can precede its file. This also tracks archives and
            // media synced from another device without local transfer state.
            assets.push({ path: 'assets/x/post-' + postId + '.json', from: link.from, to: link.to })
          const candidates = attachmentReferenceCandidates(path, link.href)
          if (candidates.length > 0) {
            // One authored reference, several spellings of the same file: the
            // span is shared, and consumers treat `assets` as a path set.
            for (const candidate of candidates) {
              assets.push({ path: candidate, from: link.from, to: link.to })
            }
          } else {
            links.push(link)
          }
        }
        return true
      }

      return true
    },
  })

  const tags = new Map<string, string>()
  collectTags(body, tagExcluded, tags)

  return {
    path,
    id: stringField(frontmatter, 'id'),
    title: deriveTitle(frontmatter, headings, path),
    frontmatter,
    frontmatterWarning: warning,
    wikiLinks,
    links,
    tags: [...tags.values()],
    headings,
    assets,
    tasks: projectTasks(body),
    displayText: buildPlainText(body, cuts, literalPlainText),
  }
}
