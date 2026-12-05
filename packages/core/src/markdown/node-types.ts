import { LEZER_NODE_IDS } from '@meowdown/markdown'

/**
 * Node-type predicates for trees produced by `parseBody` (meowdown's
 * `gfmParser`). Keyed by node id from `LEZER_NODE_IDS`, so a
 * `@lezer/markdown` node rename is a compile error here. Node ids hold per
 * parser configuration, and `gfmParser` is the only parser this package runs.
 */

/** Both heading spellings, mapped to the level they render at. */
const HEADING_LEVEL_BY_ID: ReadonlyMap<number, number> = new Map([
  [LEZER_NODE_IDS.ATXHeading1, 1],
  [LEZER_NODE_IDS.ATXHeading2, 2],
  [LEZER_NODE_IDS.ATXHeading3, 3],
  [LEZER_NODE_IDS.ATXHeading4, 4],
  [LEZER_NODE_IDS.ATXHeading5, 5],
  [LEZER_NODE_IDS.ATXHeading6, 6],
  // Setext has no level 3-6: `===` is an H1 and `---` an H2, nothing else.
  [LEZER_NODE_IDS.SetextHeading1, 1],
  [LEZER_NODE_IDS.SetextHeading2, 2],
])

/**
 * Structural minimum of a Lezer node, so these predicates accept both a
 * `SyntaxNode` and the `SyntaxNodeRef` a tree walk yields.
 */
interface TypedNode {
  type: { id: number }
}

/** The heading's level, or `null` when the node is not a heading. */
export function headingLevelOf(node: TypedNode): number | null {
  return HEADING_LEVEL_BY_ID.get(node.type.id) ?? null
}
