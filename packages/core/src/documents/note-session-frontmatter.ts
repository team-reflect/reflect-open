import type { GistFrontmatter } from '../markdown/model.ts'

export interface FrontmatterPatch {
  /**
   * The durable note identity (a ULID). Written once for a note without one,
   * never changed or removed: links and the index key on it.
   */
  id?: string
  /** Alternative wiki-link titles for this note. */
  aliases?: string[]
  /**
   * Sidebar pin. `true` pins; a number pins with an explicit order; `false`
   * deletes the key, so a note whose only metadata was the pin returns to
   * having no frontmatter.
   */
  pinned?: boolean | number
  /**
   * The hard privacy flag (`private: true`): the note's content must never be
   * sent to AI or any other external service. `false` deletes the key.
   */
  private?: boolean
  /**
   * The published GitHub Gist block, written whole after every publish.
   * `false` removes the block.
   */
  gist?: GistFrontmatter | false
  /**
   * Contact names whose suggested-contact card was dismissed on this note,
   * written whole. The empty list deletes the key.
   */
  ignoredContacts?: string[]
}

/**
 * Translate the typed patch into the YAML write (`undefined` deletes a key).
 * The live session and the disk write share it, so both encode a flag the
 * same way.
 */
export function frontmatterPatchToYaml(patch: FrontmatterPatch): Record<string, unknown> {
  const yaml: Record<string, unknown> = {}
  if (patch.id !== undefined) {
    yaml['id'] = patch.id
  }
  if (patch.aliases !== undefined) {
    yaml['aliases'] = patch.aliases
  }
  if (patch.pinned !== undefined) {
    yaml['pinned'] = patch.pinned === false ? undefined : patch.pinned
  }
  if (patch.private !== undefined) {
    yaml['private'] = patch.private === false ? undefined : true
  }
  if (patch.ignoredContacts !== undefined) {
    yaml['ignoredContacts'] = patch.ignoredContacts.length === 0 ? undefined : patch.ignoredContacts
  }
  if (patch.gist !== undefined) {
    if (patch.gist === false) {
      yaml['gist'] = undefined
    } else {
      // Spelled out key by key so this module owns the YAML block's shape and
      // key order.
      yaml['gist'] = {
        id: patch.gist.id,
        url: patch.gist.url,
        file: patch.gist.file,
        hash: patch.gist.hash,
      }
    }
  }
  return yaml
}
