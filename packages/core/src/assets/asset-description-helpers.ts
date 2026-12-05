import { z } from 'zod'
import type { AssetKind } from '../ai/asset-describer-service.ts'
import { ASSETS_DIR, DESCRIPTION_SUFFIX } from '../graph/paths.ts'
import { parseFrontmatter, splitFrontmatter, upsertFrontmatter } from '../markdown/frontmatter.ts'

/**
 * The eligible asset type and how it enters a provider request.
 */
export interface AssetType {
  kind: AssetKind
  mediaType: string
}

const ASSET_TYPES: Readonly<Record<string, AssetType>> = {
  png: { kind: 'image', mediaType: 'image/png' },
  jpg: { kind: 'image', mediaType: 'image/jpeg' },
  jpeg: { kind: 'image', mediaType: 'image/jpeg' },
  gif: { kind: 'image', mediaType: 'image/gif' },
  webp: { kind: 'image', mediaType: 'image/webp' },
  svg: { kind: 'svg', mediaType: 'image/svg+xml' },
  pdf: { kind: 'pdf', mediaType: 'application/pdf' },
}

/**
 * `null` when the path is not an eligible asset: outside `assets/`, a
 * description itself, or an unsupported extension. Keep in sync with the
 * watcher's Rust filter.
 */
export function assetTypeFor(path: string): AssetType | null {
  if (!path.startsWith(`${ASSETS_DIR}/`) || path.endsWith(DESCRIPTION_SUFFIX)) {
    return null
  }
  const dot = path.lastIndexOf('.')
  if (dot < 0) {
    return null
  }
  return ASSET_TYPES[path.slice(dot + 1).toLowerCase()] ?? null
}

export function isEligibleAssetPath(path: string): boolean {
  return assetTypeFor(path) !== null
}

/**
 * Provenance recorded in a managed description's frontmatter.
 */
export interface AssetDescriptionMeta {
  source: string
  /**
   * sha256 of the base64-encoded source bytes: the change-detection key.
   */
  sourceHash: string
  /**
   * Source size in bytes.
   */
  sourceSize: number
  provider: string
  model: string
  /**
   * ISO-8601 timestamp.
   */
  generatedAt: string
}

/**
 * The managed marker. Its presence means Reflect owns the file.
 */
const managedDescriptionSchema = z.object({
  reflectAsset: z.literal(true),
  sourceHash: z.string().optional(),
  sourceSize: z.number().optional(),
  generatedAt: z.string().optional(),
})

/**
 * A managed description's identity, as read back from disk.
 */
export interface ManagedDescription {
  /**
   * `null` when absent, which forces a rewrite.
   */
  sourceHash: string | null
  /**
   * Bytes, or `null` when absent.
   */
  sourceSize: number | null
  /**
   * `generatedAt` as epoch ms, or `null` when absent or unparseable.
   */
  generatedAtMs: number | null
}

/**
 * `null` means the file is user-authored (no `reflectAsset: true`) and must
 * never be overwritten or trusted.
 */
export function readManagedDescription(source: string): ManagedDescription | null {
  const parsed = managedDescriptionSchema.safeParse(
    parseFrontmatter(splitFrontmatter(source).raw).data,
  )
  if (!parsed.success) {
    return null
  }
  const generatedAtMs = parsed.data.generatedAt ? Date.parse(parsed.data.generatedAt) : NaN
  return {
    sourceHash: parsed.data.sourceHash ?? null,
    sourceSize: parsed.data.sourceSize ?? null,
    generatedAtMs: Number.isNaN(generatedAtMs) ? null : generatedAtMs,
  }
}

export function buildDescriptionSource(meta: AssetDescriptionMeta, body: string): string {
  return upsertFrontmatter(`${body.trimEnd()}\n`, {
    reflectAsset: true,
    source: meta.source,
    sourceHash: meta.sourceHash,
    sourceSize: meta.sourceSize,
    provider: meta.provider,
    model: meta.model,
    generatedAt: meta.generatedAt,
  })
}
