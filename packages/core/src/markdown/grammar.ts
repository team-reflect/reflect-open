import { gfmParser, type Tree } from '@meowdown/markdown'

/**
 * The canonical grammar is meowdown's `gfmParser`, the editor's own parser,
 * so the indexer and the editor read markdown the same way.
 *
 * Frontmatter is stripped separately (`frontmatter.ts`), because Lezer does not
 * parse YAML, so this parser only sees the body.
 */

/**
 * Parse markdown **body** text, with frontmatter already removed.
 */
export function parseBody(body: string): Tree {
  return gfmParser.parse(body)
}
