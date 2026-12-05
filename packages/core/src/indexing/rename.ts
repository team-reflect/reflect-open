import type { MaybePromise } from '@reflect/utils'
import { foldGraphPath } from '../graph/paths.ts'
import { wikiLinkSafe } from '../markdown/edit.ts'
import { foldKey } from '../markdown/keys.ts'
import { displayNoteTitle, wikiLinkTargetForTitle } from '../markdown/note-title.ts'
import type { Resolution } from '../markdown/resolve.ts'
import { repointPathWikiLinks, retitleWikiLinks } from '../markdown/retitle.ts'
import { subjectAliases } from '../markdown/subject-aliases.ts'
import { isWikiLinkSafeText, serializeWikiSuggestionAddress } from './suggest.ts'

/**
 * The rename-rewrite pipeline (Plan 07b): when a note's settled title changes,
 * rewrite the `[[old title]]` links that point at it and keep the old title as
 * an alias. Data access is injected, so the policy is testable without a database.
 */

export interface RenameIo {
  /**
   * Distinct source paths of links whose folded target key matches.
   */
  sources: (targetKey: string) => MaybePromise<string[]>
  /**
   * Links that currently resolve to the renamed note's subject path.
   */
  backlinks: (path: string) => MaybePromise<RenameBacklink[]>
  edit: (path: string, transform: (content: string) => string) => MaybePromise<void>
  resolve: (target: string) => MaybePromise<Resolution>
}

/**
 * Indexed fields needed to find title-mirroring displays for one subject.
 */
export interface RenameBacklink {
  sourcePath: string | null
  targetRaw: string | null
  /**
   * Only the *presence* of a pipe display is read; its text may lag the file.
   */
  alias: string | null
}

export interface TitleRenameRewriteOptions {
  /**
   * Path of the renamed note.
   */
  path: string
  from: string
  to: string
  io: RenameIo
  onProgress?: (done: number, total: number) => void
}

export interface TitleRenameRewriteResult {
  /**
   * Sources whose targets or title-mirroring displays were rewritten.
   */
  rewritten: string[]
  /**
   * Sources that failed to read or write. The alias keeps them resolving.
   */
  failed: string[]
  /**
   * True when `from` now belongs to a different note. Its links stay where they
   * point and the old title is not claimed as an alias. Links through a stable
   * target still sync their displays, so `rewritten` can be non-empty.
   */
  collision: boolean
  /**
   * True when the new title's target is unserializable or already resolves to
   * a different note, so no target is repointed. Displays still sync. Unlike a
   * `collision`, the old-title alias is still placed: the links resolve only
   * through it.
   */
  destinationBlocked: boolean
}

/**
 * Rewrite `[[from]]` → `[[to]]` across every source that links to the renamed
 * note's old title, and update pipe displays that still mirror the old title
 * on any link resolving to the same subject. Serialized (ordering stays
 * deterministic and progress means something); a failing source is skipped,
 * not fatal. The old-title alias keeps its links resolving.
 */
export async function rewriteLinksForTitleChange(
  options: TitleRenameRewriteOptions,
): Promise<TitleRenameRewriteResult> {
  const { path, from, to, io, onProgress } = options
  // Links carry the linkable form of a title. For a rich title
  // (`Meeting with [[Ada]]`) it differs from the raw title.
  const fromTarget = wikiLinkTargetForTitle(from)
  const toTarget = wikiLinkTargetForTitle(to)
  const fromDisplay = wikiLinkSafe(displayNoteTitle(from))
  const toDisplay = wikiLinkSafe(displayNoteTitle(to))

  // Collision guard: when the old title resolves to a different note, its
  // links point there on purpose. A stale index may resolve `from` to this
  // note itself, which is not a collision. A note created with the old title
  // inside the watcher debounce is missed; it wins future resolutions.
  const resolution = await io.resolve(fromTarget)
  const collision = resolution.kind === 'resolved' && resolution.ref !== path

  // Destination guard: write only an address this note owns. An unserializable
  // target (`[[C:\notes Ada]]`) parses to nothing. A target that resolves to a
  // different note stays there for good: its title tier outranks our derived
  // alias. A missing destination is fine: the watcher may not have projected it.
  let destinationBlocked = false
  if (!collision) {
    if (serializeWikiSuggestionAddress(toTarget, null) === null) {
      destinationBlocked = true
    } else {
      const destination = await io.resolve(toTarget)
      destinationBlocked = destination.kind === 'resolved' && destination.ref !== path
    }
  }

  // Two candidate sets, because neither is complete alone. The raw old-target
  // query finds `[[Old Title]]` links the freshly reprojected note may have
  // just stopped resolving; the backlink query finds links that address it
  // through a *stable* target (`[[capture-base|Old Title]]`) and so never
  // carried the old title as their target text at all.
  const [titleSources, backlinks] = await Promise.all([
    collision ? Promise.resolve([]) : io.sources(foldKey(fromTarget)),
    io.backlinks(path),
  ])
  // Read only whether a link has a pipe display, never its text: a second
  // retitle can arrive before the watcher reprojects the first one's writes.
  // Reflect never adds or removes a pipe, so its presence is reliable.
  // `retitleWikiLinks` checks the display text on the re-read file.
  const backlinkSources = new Set<string>()
  const candidateTargets = new Map<string, string>()
  for (const backlink of backlinks) {
    if (backlink.sourcePath === null || backlink.targetRaw === null || backlink.alias === null) {
      continue
    }
    backlinkSources.add(backlink.sourcePath)
    const key = foldKey(backlink.targetRaw)
    if (!candidateTargets.has(key)) {
      candidateTargets.set(key, backlink.targetRaw)
    }
  }

  // Whether a target addresses this note depends only on the target, so
  // resolve each distinct target once, not once per source.
  const subjectTargetKeys = new Set<string>()
  if (!collision) {
    subjectTargetKeys.add(foldKey(fromTarget))
  }
  const confirmed = await Promise.all(
    [...candidateTargets].map(async ([key, target]) => {
      if (subjectTargetKeys.has(key)) {
        return null
      }
      const candidate = await io.resolve(target)
      return candidate.kind === 'resolved' && candidate.ref === path ? key : null
    }),
  )
  for (const key of confirmed) {
    if (key !== null) {
      subjectTargetKeys.add(key)
    }
  }

  const sources = [...new Set([...titleSources, ...backlinkSources])]
    .filter((source) => source !== path)
    .sort()
  const repoint =
    collision || destinationBlocked ? null : { fromKey: foldKey(fromTarget), to: toTarget }
  const display =
    toDisplay !== '' && isWikiLinkSafeText(toDisplay) ? { from: fromDisplay, to: toDisplay } : null
  const rewritten: string[] = []
  const failed: string[] = []
  let done = 0
  for (const source of sources) {
    try {
      let changed = false
      await io.edit(source, (content) => {
        const next = retitleWikiLinks(content, { repoint, display, subjectTargetKeys })
        changed = next !== content
        return next
      })
      if (changed) {
        rewritten.push(source)
      }
    } catch {
      failed.push(source)
    }
    done += 1
    onProgress?.(done, sources.length)
  }
  return { rewritten, failed, collision, destinationBlocked }
}

/**
 * The renamed note's `aliases` after a rename, or `null` when nothing changes.
 * The aliases the previous rename in this session added are pruned, and the old
 * title joins so links Reflect could not rewrite still resolve. A `//` title
 * joins as its family (each segment, then the whole title) minus what the new
 * title still derives. Only exact `previousAutoAliases` are pruned, so a
 * user-authored alias stays.
 */
export function nextAliases(
  current: string[],
  rename: { from: string; to: string; previousAutoAliases: readonly string[] },
): string[] | null {
  const { from, to, previousAutoAliases } = rename
  const pruned = new Set(previousAutoAliases)
  const next = current.filter((alias) => !pruned.has(alias))
  const kept = new Set(next.map((alias) => foldKey(alias)))
  const derivable = new Set(aliasFamily(to).map((alias) => foldKey(alias)))
  for (const alias of aliasFamily(from)) {
    const key = foldKey(alias)
    if (derivable.has(key) || kept.has(key)) {
      continue
    }
    kept.add(key)
    next.push(alias)
  }
  const unchanged = next.length === current.length && next.every((alias, i) => alias === current[i])
  return unchanged ? null : next
}

/**
 * A title's `//` segments, then the whole title.
 */
function aliasFamily(title: string): string[] {
  return [...subjectAliases(title), title]
}

/**
 * Data access for {@link rewritePathLinksForMove}, injected like {@link RenameIo}.
 */
export interface PathLinkRewriteIo {
  /**
   * Distinct source paths of links whose folded target path key matches.
   */
  pathLinkSources: (targetPathKey: string) => MaybePromise<string[]>
  edit: (path: string, transform: (content: string) => string) => MaybePromise<void>
}

/**
 * What {@link rewritePathLinksForMove} touched, mirroring the title result.
 */
export interface PathLinkRewriteResult {
  rewritten: string[]
  /**
   * Sources that failed to read or write. Their links dangle until edited.
   */
  failed: string[]
}

/**
 * Retarget every inbound `[[vault/path]]` link when a managed file moves.
 * A path names exactly one file and has no alias safety net, so nothing else
 * answers to the old spelling after the move. A source that cannot be read or
 * written is skipped, and its link shows as missing until edited.
 */
export async function rewritePathLinksForMove(
  fromPath: string,
  toPath: string,
  io: PathLinkRewriteIo,
): Promise<PathLinkRewriteResult> {
  const to = toPath.replace(/\.md$/, '')
  // The destination is a `slugForTitle` product (lowercase word characters and
  // hyphens). An arbitrary path throws rather than splice a bad target into files.
  if (/[[\]|\r\n#]/.test(to) || !to.includes('/')) {
    throw new Error(`move destination has no wiki spelling: ${toPath}`)
  }
  const fromPathKey = foldGraphPath(fromPath)
  const sources = (await io.pathLinkSources(fromPathKey))
    .filter((source) => source !== fromPath)
    .sort()
  const rewritten: string[] = []
  const failed: string[] = []
  for (const source of sources) {
    try {
      let changed = false
      await io.edit(source, (content) => {
        const next = repointPathWikiLinks(content, { fromPathKey, to })
        changed = next !== content
        return next
      })
      if (changed) {
        rewritten.push(source)
      }
    } catch {
      failed.push(source)
    }
  }
  return { rewritten, failed }
}
