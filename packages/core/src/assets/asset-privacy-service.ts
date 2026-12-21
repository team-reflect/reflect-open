import { isAppError } from '../errors.ts'
import type { NoteFileService } from '../graph/note-file-service.ts'
import { assetReferenceMatches, type AssetReferences } from '../indexing/asset-refs.ts'
import { parseNote } from '../markdown/extract.ts'
import type { XArchiveService } from '../embeds/x-archive-service.ts'

export type AssetVerdict = 'send' | 'skip-unreferenced' | 'skip-private'

/**
 * The privacy gate for sending an asset, or its stored description, to a
 * provider. A description sidecar can predate a note turning private, so a
 * read of the description re-runs the verdict live.
 */
export interface AssetPrivacyService {
  /**
   * Decides whether an asset may be sent: it must be referenced by at least one
   * non-private note and by no private note. Candidate notes come from the index,
   * but the verdict reads each candidate's live markdown for the private flag and
   * to confirm the body still references the asset. Fails closed: a candidate
   * read that fails with anything other than `notFound` blocks the asset.
   */
  classifyAsset(assetPath: string, generation: number): Promise<AssetVerdict>
  /**
   * The verdict core of {@link AssetPrivacyService.classifyAsset}, over an
   * explicit candidate list and note reader. `knownOwners` replaces the X
   * archive owner lookup.
   */
  classifyAssetFromNotes(
    assetPath: string,
    candidates: readonly string[],
    readSource: (notePath: string) => Promise<string>,
    knownOwners?: readonly string[],
  ): Promise<AssetVerdict>
}

export interface AssetPrivacyServiceDeps {
  readonly noteFile: NoteFileService
  readonly xArchive: XArchiveService
  readonly assetReferences: AssetReferences
}

class AssetPrivacyServiceImpl implements AssetPrivacyService {
  readonly #deps: AssetPrivacyServiceDeps

  constructor(deps: AssetPrivacyServiceDeps) {
    this.#deps = deps
  }

  async classifyAsset(assetPath: string, generation: number): Promise<AssetVerdict> {
    const { noteFile, xArchive, assetReferences } = this.#deps
    const owners = await xArchive.owners(assetPath, generation)
    const candidates = await assetReferences.notePaths(assetPath, owners)
    return await this.classifyAssetFromNotes(
      assetPath,
      candidates,
      (notePath) => noteFile.read(notePath, generation),
      owners,
    )
  }

  async classifyAssetFromNotes(
    assetPath: string,
    candidates: readonly string[],
    readSource: (notePath: string) => Promise<string>,
    knownOwners?: readonly string[],
  ): Promise<AssetVerdict> {
    if (candidates.length === 0) {
      return 'skip-unreferenced'
    }
    const owners = knownOwners ?? (await this.#deps.xArchive.owners(assetPath))
    const references = [assetPath, ...owners]
    let publicRefs = 0
    for (const notePath of candidates) {
      let source: string
      try {
        source = await readSource(notePath)
      } catch (cause) {
        if (isAppError(cause) && cause.kind === 'notFound') {
          continue
        }
        return 'skip-private'
      }
      const parsed = parseNote({ path: notePath, source })
      if (
        !parsed.assets.some((ref) => {
          return references.some((path) => assetReferenceMatches(ref.path, path))
        })
      ) {
        continue
      }
      if (parsed.frontmatter.private) {
        return 'skip-private'
      }
      publicRefs += 1
    }
    return publicRefs > 0 ? 'send' : 'skip-unreferenced'
  }
}

export function createAssetPrivacyService(deps: AssetPrivacyServiceDeps): AssetPrivacyService {
  return new AssetPrivacyServiceImpl(deps)
}
