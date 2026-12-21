import { wikiNoteReference } from '../graph/note-reference.ts'
import { foldGraphPath } from '../graph/paths.ts'
import { parseNote } from './extract.ts'
import { foldKey } from './keys.ts'

/**
 * The source-level half of a retitle: rewrite the links in one note that
 * addressed a renamed subject. Pure and position-based. Deciding *which*
 * targets belong to the subject needs the index (`indexing/rename.ts`).
 */

interface Splice {
  from: number
  to: number
  text: string
}

/**
 * Apply non-overlapping splices, right-to-left so earlier offsets stay valid.
 */
function applySplices(source: string, splices: Splice[]): string {
  let result = source
  for (const splice of [...splices].sort((a, b) => b.from - a.from)) {
    result = result.slice(0, splice.from) + splice.text + result.slice(splice.to)
  }
  return result
}

/**
 * Which links one source's retitle touches, and how.
 */
export interface WikiLinkRetitleOptions {
  /**
   * Repoint every link whose folded target equals `fromKey`, or `null` to leave
   * every target where it is (the old title belongs to another note now, or the
   * new one is not an address the subject has been proven to own).
   */
  repoint: { fromKey: string; to: string } | null
  /**
   * Replace a pipe display that still *exactly* mirrors `from`, or `null` to
   * leave every display alone. A label the user wrote
   * (`[[stable-address|Mum]]`) is not derived text. The caller proves `to` is
   * writable (`isWikiLinkSafeText`).
   */
  display: { from: string; to: string } | null
  /**
   * Folded target keys already proven to address the subject. Only these links
   * sync their display, so a stable target another note has since claimed keeps
   * its label.
   */
  subjectTargetKeys: ReadonlySet<string>
}

/**
 * Rewrite one source's wiki links for a subject's retitle: repoint the links
 * that addressed it by its old title, and refresh the pipe displays that still
 * mirror that title. Byte-preserving: a link whose target and display both
 * survive is not re-serialized, and the surviving half of a rewritten link
 * keeps its original bytes, escapes and padding included.
 */
export function retitleWikiLinks(source: string, options: WikiLinkRetitleOptions): string {
  const { repoint, display, subjectTargetKeys } = options
  // `[[…]]` has no escaping, so a target cannot contain the bracket, pipe, or
  // newline characters that delimit the syntax.
  if (repoint !== null && /[[\]|\r\n]/.test(repoint.to)) {
    throw new Error(`invalid wiki-link target (cannot contain [ ] | or a newline): ${repoint.to}`)
  }
  const splices: Splice[] = []
  for (const link of parseNote({ path: '', source }).wikiLinks) {
    // The parser's own span math (`readWikiLink`): `[[` + inner + `]]`.
    const inner = source.slice(link.from + 2, link.to - 2)
    const pipe = inner.indexOf('|')
    const targetRaw = pipe === -1 ? inner : inner.slice(0, pipe)
    const displayRaw = pipe === -1 ? null : inner.slice(pipe + 1)

    const targetKey = foldKey(link.target)
    const nextTarget = repoint !== null && targetKey === repoint.fromKey ? repoint.to : targetRaw
    // A bare `[[target]]` has no display to mirror the old title, so it never
    // gains one: `link.alias` is undefined and can't equal `display.from`.
    const nextDisplay =
      display !== null && subjectTargetKeys.has(targetKey) && link.alias === display.from
        ? display.to
        : displayRaw
    if (nextTarget === targetRaw && nextDisplay === displayRaw) {
      continue
    }
    splices.push({
      from: link.from,
      to: link.to,
      text: nextDisplay === null ? `[[${nextTarget}]]` : `[[${nextTarget}|${nextDisplay}]]`,
    })
  }
  return applySplices(source, splices)
}

/**
 * How one source's path links move with a renamed file.
 */
export interface PathWikiLinkRepointOptions {
  /**
   * Folded vault path the moved file answered to (`foldGraphPath`).
   */
  fromPathKey: string
  /**
   * The destination path without `.md`.
   */
  to: string
}

/**
 * Repoint every wiki link that names the moved file by vault path
 * (`[[notes/plan-2]]`), keeping pipe displays and `#fragments` byte-for-byte.
 * Which link addresses the file is decided with the same reduction the index
 * projection uses ({@link wikiNoteReference}), so a same-stem link in another
 * folder is never touched. Markdown hrefs stay as written: Reflect never
 * emits them, and rewriting other tools' files is not this pipeline's job.
 */
export function repointPathWikiLinks(source: string, options: PathWikiLinkRepointOptions): string {
  const { fromPathKey, to } = options
  // The written target must survive the round trip through the reduction
  // every reader applies. A `#` would open fragment syntax, and a backslash
  // or loose slash segment would turn the path into a *name*.
  const reduced = wikiNoteReference(to)
  if ((reduced?.kind !== 'path' && reduced?.kind !== 'pathOrKey') || reduced.path !== `${to}.md`) {
    throw new Error(`invalid wiki-link path target: ${to}`)
  }
  const splices: Splice[] = []
  for (const link of parseNote({ path: '', source }).wikiLinks) {
    const inner = source.slice(link.from + 2, link.to - 2)
    const pipe = inner.indexOf('|')
    const targetRaw = pipe === -1 ? inner : inner.slice(0, pipe)
    const displayRaw = pipe === -1 ? null : inner.slice(pipe + 1)

    const reference = wikiNoteReference(targetRaw)
    if (
      (reference?.kind !== 'path' && reference?.kind !== 'pathOrKey') ||
      foldGraphPath(reference.path) !== fromPathKey
    ) {
      continue
    }
    const hash = targetRaw.indexOf('#')
    const fragment = hash === -1 ? '' : targetRaw.slice(hash)
    const nextTarget = `${to}${fragment}`
    if (nextTarget === targetRaw) {
      continue
    }
    splices.push({
      from: link.from,
      to: link.to,
      text: displayRaw === null ? `[[${nextTarget}]]` : `[[${nextTarget}|${displayRaw}]]`,
    })
  }
  return applySplices(source, splices)
}
