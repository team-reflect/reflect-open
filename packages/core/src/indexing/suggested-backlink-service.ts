import type { MentionSource } from '@reflect/types'
import type { NoteDocumentService } from '../documents/note-document-service.ts'
import { AppError, errorMessage } from '../errors.ts'
import { requireGraphSession, type GraphSessionSource } from '../graph/graph-session.ts'
import { hasSearchableChar } from '../lib/searchable-char.ts'
import { wikiNoteReference } from '../graph/note-reference.ts'
import { foldGraphPath } from '../graph/paths.ts'
import { foldKey } from '../markdown/keys.ts'
import { displayNoteTitle } from '../markdown/note-title.ts'
import type { ProgressPort } from '../ports/progress-port.ts'
import { parseNote, plainTextSpans } from '../markdown/extract.ts'
import { plainTextOfRange } from '../markdown/plain-text.ts'
import { lineEndAt, lineStartAt, prepareBlockContext } from './block-context.ts'
import type { DatabaseService } from './database-service.ts'
import { projectNoteLinks } from './indexed-note.ts'
import { findNoteMentions, type NoteMention } from './note-mentions.ts'
import { winnerAddressesPath } from './queries-shared.ts'
import { containsUnsegmentedScript } from './search-query.ts'
import { serializeWikiSuggestionAddress } from './suggest.ts'

/**
 * Names shorter than this are too common to suggest: `AI` or `Go` would
 * flag half the graph. A name in an unsegmented script (Han, kana, …)
 * carries more per character, so two are enough there (`田中`).
 */
const MIN_NAME_LENGTH = 3
const MIN_UNSEGMENTED_NAME_LENGTH = 2

/**
 * How many mentioning notes one lookup returns, newest first.
 */
const MAX_SOURCES = 30

/**
 * How many mentioning lines one source contributes: a log that names the
 * note on every line must not fill the section on its own.
 */
const MAX_LINES_PER_SOURCE = 3

/**
 * One line of another note that names the target without linking to it.
 */
export interface SuggestedBacklink {
  readonly sourcePath: string
  readonly sourceTitle: string
  /**
   * The mentioning line as a reader sees it: Markdown syntax dropped.
   */
  readonly line: string
  /**
   * The line's first mention: what {@link SuggestedBacklinkService.linkMention} rewrites.
   */
  readonly mention: NoteMention
}

export interface SuggestedBacklinkServiceDeps {
  readonly database: DatabaseService
  readonly noteDocuments: NoteDocumentService
  readonly progress: ProgressPort
  readonly graphSession: GraphSessionSource
}

/**
 * Notes that name a note in plain text without linking to it, and the
 * one-click rewrite of such a mention into a `[[wiki link]]`.
 */
export interface SuggestedBacklinkService {
  /**
   * Lines of other notes that mention `path` by its title or an alias but
   * don't link to it: the newest {@link MAX_SOURCES} such notes, found among
   * at most 100 candidates. A source that already links to
   * `path` is left out entirely.
   * Daily notes and templates have no mentions, and neither does a name that
   * another note also claims, since linking it could resolve to that note
   * instead. Sources are ordered newest first; the lines of one source are in
   * document order, one entry per line, at most {@link MAX_LINES_PER_SOURCE}.
   */
  getSuggestedBacklinks(path: string): Promise<SuggestedBacklink[]>
  /**
   * Rewrite `mention` in `sourcePath` as a wiki link to `path`, keeping its
   * spelling. Goes through the open editor session when there is one.
   * Nothing is written when the note has changed so that the mention is no
   * longer at that position, or when `path` no longer wins that spelling (a
   * rename, or a name another note now claims); the failure is reported, then
   * rethrown.
   */
  linkMention(path: string, sourcePath: string, mention: NoteMention): Promise<void>
}

/**
 * Whether `[[name]]` reads as a plain name whose key is `key`, exactly as the
 * link parser will read it once written: not a heading (`C# Guide` is note
 * `C`, heading `Guide`), not a path (`a/b`), and safe inside the brackets.
 */
function readsAsPlainName(name: string, key: string): boolean {
  if (serializeWikiSuggestionAddress(name, null) === null) {
    return false
  }
  const reference = wikiNoteReference(name)
  return reference?.kind === 'key' && reference.key === key
}

/**
 * How the target is addressed: every key it wins in `note_keys` (title,
 * aliases, filename) and its folded path, the two things a backlink row joins
 * on.
 */
interface TargetAddress {
  readonly names: string[]
  readonly keys: ReadonlySet<string>
  readonly pathKey: string
}

/**
 * Whether `content` (the current text of `sourcePath`) links to the target,
 * by the indexer's own reading of each link: a wiki link naming one of the
 * target's keys, or any link addressing its path. Asked of the live text, so
 * a source that has just been linked drops out before the index catches up.
 */
function linksTo(sourcePath: string, content: string, target: TargetAddress): boolean {
  const { keys, pathKey } = target
  return projectNoteLinks(parseNote({ path: sourcePath, source: content })).some((link) => {
    // A name counts only for a link with no path reading: the index tries a
    // slashed target as a file first, and repeating that precedence here would
    // copy the resolver. A slashed name link is judged by its path alone, so at
    // worst its source stays suggested until the index catches up.
    return (
      (link.kind === 'wiki' && link.targetPathKey === null && keys.has(link.targetKey)) ||
      link.targetPathKey === pathKey
    )
  })
}

/**
 * Refusals a link reports to the user: the source changed under the list, or
 * the target lost the name the list showed.
 */
const MENTION_MOVED = 'The note has changed — try again in a moment.'
const NOT_LINKABLE = 'This note can no longer be linked by that name.'
const ALREADY_LINKED = 'That note already links here.'

class SuggestedBacklinkServiceImpl implements SuggestedBacklinkService {
  readonly #deps: SuggestedBacklinkServiceDeps

  constructor(deps: SuggestedBacklinkServiceDeps) {
    this.#deps = deps
  }

  async getSuggestedBacklinks(path: string): Promise<SuggestedBacklink[]> {
    const { generation } = requireGraphSession(this.#deps.graphSession)
    const target = await this.#targetAddress(path)
    if (!target || target.names.length === 0) {
      return []
    }
    const { names } = target
    const candidates = await this.#deps.database.read('index_mention_sources', { path, names })
    // Read in batches of the sources still wanted, so no note is read past the
    // last one returned, and keep going past candidates with no real mention.
    const mentions: SuggestedBacklink[] = []
    let sources = 0
    let next = 0
    while (sources < MAX_SOURCES && next < candidates.length) {
      const batch = candidates.slice(next, next + MAX_SOURCES - sources)
      next += batch.length
      const read = await Promise.all(
        batch.map(async (candidate) => {
          const content = await this.#deps.noteDocuments.readExisting(
            candidate.sourcePath,
            generation,
          )
          return { candidate, content }
        }),
      )
      for (const { candidate, content } of read) {
        const lines = this.#mentionLines(candidate, content, target)
        if (lines.length > 0) {
          mentions.push(...lines)
          sources += 1
        }
      }
    }
    return mentions
  }

  async linkMention(path: string, sourcePath: string, mention: NoteMention): Promise<void> {
    try {
      const { generation } = requireGraphSession(this.#deps.graphSession)
      const target = await this.#targetAddress(path)
      const names = target?.names ?? []
      // The target was renamed (or a name became ambiguous) since the list
      // loaded: the source is fine, the spelling no longer opens this note.
      if (!names.some((name) => foldKey(name) === foldKey(mention.text))) {
        throw new AppError('notFound', NOT_LINKABLE)
      }
      await this.#deps.noteDocuments.commitSourceEdit(
        sourcePath,
        (source) => {
          // Linked elsewhere since the list loaded: a fresh list drops the source.
          if (target !== null && linksTo(sourcePath, source, target)) {
            throw new AppError('notFound', ALREADY_LINKED)
          }
          const current = findNoteMentions(prepareBlockContext(source), names).find((found) => {
            return found.from === mention.from && found.text === mention.text
          })
          if (current === undefined) {
            throw new AppError('notFound', MENTION_MOVED)
          }
          return `${source.slice(0, current.from)}[[${current.text}]]${source.slice(current.to)}`
        },
        { generation },
      )
    } catch (cause) {
      this.#deps.progress.fail('Linking mention', errorMessage(cause))
      throw cause
    }
  }

  /**
   * The note's title and aliases that a plain `[[name]]` would resolve back to
   * this note alone. A shared or ambiguous spelling is dropped: linking it
   * could point somewhere else.
   */
  async #targetAddress(path: string): Promise<TargetAddress | null> {
    const note = await this.#deps.database.read('index_mention_target', { path })
    if (!note) {
      return null
    }
    const winners = new Map(note.winners.map((winner) => [winner.key, winner]))
    const byKey = new Map<string, string>()
    for (const name of [displayNoteTitle(note.title), note.title, ...note.aliases]) {
      const trimmed = name.trim()
      const key = foldKey(trimmed)
      if (
        !byKey.has(key) &&
        winnerAddressesPath(path, winners.get(key)) &&
        // Count the composed form, so a decomposed spelling isn't longer than it looks.
        [...trimmed.normalize('NFC')].length >=
          (containsUnsegmentedScript(trimmed) ? MIN_UNSEGMENTED_NAME_LENGTH : MIN_NAME_LENGTH) &&
        hasSearchableChar(trimmed) &&
        readsAsPlainName(trimmed, key)
      ) {
        byKey.set(key, trimmed)
      }
    }

    return {
      names: [...byKey.values()],
      keys: new Set(winners.keys()),
      pathKey: foldGraphPath(path),
    }
  }

  /**
   * One entry per line of `content` that mentions a name, in document order
   * and at most {@link MAX_LINES_PER_SOURCE}, each line as plain text by the
   * note's own parse (so a construct that opened on an earlier line still
   * reads cleanly). Nothing when the content already links to the target: the
   * index may not have caught up yet.
   */
  #mentionLines(
    candidate: MentionSource,
    content: string,
    target: TargetAddress,
  ): SuggestedBacklink[] {
    const prepared = prepareBlockContext(content)
    const mentions = findNoteMentions(prepared, target.names)
    if (mentions.length === 0 || linksTo(candidate.sourcePath, content, target)) {
      return []
    }
    const { body, bodyOffset } = prepared
    const { cuts, literalRanges } = plainTextSpans(prepared.tree)
    const lines = new Map<number, SuggestedBacklink>()
    for (const mention of mentions) {
      if (lines.size === MAX_LINES_PER_SOURCE) {
        break
      }
      const position = mention.from - bodyOffset
      const lineStart = lineStartAt(body, position)
      if (!lines.has(lineStart)) {
        lines.set(lineStart, {
          sourcePath: candidate.sourcePath,
          sourceTitle: candidate.sourceTitle,
          line: plainTextOfRange(body, lineStart, lineEndAt(body, position), cuts, literalRanges),
          mention,
        })
      }
    }
    return [...lines.values()]
  }
}

export function createSuggestedBacklinkService(
  deps: SuggestedBacklinkServiceDeps,
): SuggestedBacklinkService {
  return new SuggestedBacklinkServiceImpl(deps)
}
