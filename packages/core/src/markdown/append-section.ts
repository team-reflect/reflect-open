/**
 * Append `block` as its own paragraph at the end of the note, one blank line
 * after the existing content (none for an empty note).
 */
export function appendBlock(source: string, block: string): string {
  const base = source.replace(/\s*$/, '')
  const prefix = base.length > 0 ? `${base}\n\n` : ''
  return `${prefix}${block.trim()}\n`
}
