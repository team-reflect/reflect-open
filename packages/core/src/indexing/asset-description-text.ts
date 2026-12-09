import { isAppError } from '../errors.ts'
import type { LocalNoteRead, NoteFileService } from '../graph/note-file-service.ts'
import { descriptionPathFor } from '../graph/paths.ts'
import { splitFrontmatter } from '../markdown/frontmatter.ts'

/**
 * Folding asset descriptions into a note's search text. A note's referenced
 * assets each may have a description file (`<asset>.reflect.md`); their bodies
 * are appended to the note's FTS document and embedding chunks, so a query
 * matching a description surfaces the note as an ordinary hit. The text never
 * enters the All-Notes preview or the note *content* AI reads: chat reaches it
 * only through the read_assets tool, behind its own live privacy gate.
 */

/**
 * Cap on folded description text per note, in chars. Bounds the FTS document.
 */
export const MAX_ASSET_TEXT_CHARS = 8_000

/**
 * One asset's description body, attributed to the asset it describes.
 */
export interface AssetDescriptionBody {
  /**
   * Graph-relative asset path (`assets/x.png`), not the description path.
   */
  assetPath: string
  /**
   * The description file's body, frontmatter stripped and trimmed.
   */
  body: string
}

/**
 * What {@link gatherAssetDescriptionBodies} could (and could not) read.
 */
export interface AssetDescriptionGather {
  /**
   * The readable description bodies, in reference order.
   */
  bodies: readonly AssetDescriptionBody[]
  /**
   * Asset paths whose description file exists but is iCloud-evicted, so
   * unreadable without forcing an on-demand download. A consumer that
   * *replaces* stored derivations must skip the write while this is
   * non-empty, or the evicted sidecar's previously stored rows are dropped.
   */
  evicted: readonly string[]
}

export interface AssetDescriptionTextDeps {
  readonly noteFile: Pick<NoteFileService, 'readLocal'>
}

/**
 * Reads asset description files and folds them into a note's searchable text.
 */
export interface AssetDescriptionText {
  /**
   * The per-asset description bodies for a note's referenced assets. Reads
   * any `<asset>.reflect.md` that exists (managed or user-authored: it is
   * the user's content about the asset) and strips frontmatter. Missing
   * files and empty bodies are skipped; an iCloud-evicted sidecar is
   * reported in `evicted` instead of being read (a read would block on an
   * on-demand download mid-pass); a repeated asset contributes once.
   * Accumulation stops once the combined length reaches
   * {@link MAX_ASSET_TEXT_CHARS} (the body that crosses the cap is kept
   * whole; consumers apply their own final cap). Reads carry `fileGeneration`.
   */
  gatherBodies(
    assetPaths: readonly string[],
    fileGeneration: number,
  ): Promise<AssetDescriptionGather>
  /**
   * The combined body text of a note's assets' description files, for
   * folding into its search index: {@link gatherBodies} joined and capped at
   * {@link MAX_ASSET_TEXT_CHARS}. An evicted sidecar's body is absent here:
   * the FTS document is rebuilt whenever the note changes, so the fold
   * catches up once the sidecar is local again.
   */
  gatherText(assetPaths: readonly string[], fileGeneration: number): Promise<string>
}

class AssetDescriptionTextImpl implements AssetDescriptionText {
  readonly #deps: AssetDescriptionTextDeps

  constructor(deps: AssetDescriptionTextDeps) {
    this.#deps = deps
  }

  async gatherBodies(
    assetPaths: readonly string[],
    fileGeneration: number,
  ): Promise<AssetDescriptionGather> {
    const { noteFile } = this.#deps
    const bodies: AssetDescriptionBody[] = []
    const evicted: string[] = []
    if (assetPaths.length === 0) {
      return { bodies, evicted }
    }
    const seen = new Set<string>()
    let total = 0
    for (const assetPath of assetPaths) {
      if (seen.has(assetPath)) {
        continue
      }
      seen.add(assetPath)
      let read: LocalNoteRead
      try {
        read = await noteFile.readLocal(descriptionPathFor(assetPath), fileGeneration)
      } catch (cause) {
        if (isAppError(cause) && cause.kind === 'notFound') {
          continue
        }
        throw cause
      }
      if (read.kind === 'evicted') {
        evicted.push(assetPath)
        continue
      }
      const body = splitFrontmatter(read.content).body.trim()
      if (body === '') {
        continue
      }
      bodies.push({ assetPath, body })
      total += body.length
      if (total >= MAX_ASSET_TEXT_CHARS) {
        break
      }
    }
    return { bodies, evicted }
  }

  async gatherText(assetPaths: readonly string[], fileGeneration: number): Promise<string> {
    const { bodies } = await this.gatherBodies(assetPaths, fileGeneration)
    return bodies
      .map((entry) => entry.body)
      .join('\n\n')
      .slice(0, MAX_ASSET_TEXT_CHARS)
  }
}

export function createAssetDescriptionText(deps: AssetDescriptionTextDeps): AssetDescriptionText {
  return new AssetDescriptionTextImpl(deps)
}
