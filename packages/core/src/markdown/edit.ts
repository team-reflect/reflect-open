import { normalizeWikiTarget } from './resolve.ts'
import { scanInlineWikiLinks } from './scan.ts'

/**
 * Source-level edit helpers. They splice the original string instead of
 * re-serializing the document, so untouched bytes and sync diffs stay minimal.
 */

/**
 * Set a task's due date on the task's **content** (the markdown after the
 * marker). The due date is the first calendar-valid `[[YYYY-MM-DD]]` link, the
 * same rule the projection reads. This replaces that link when one exists,
 * else appends `[[isoDate]]`. The caller supplies a valid ISO date.
 */
export function setTaskDueDate(content: string, isoDate: string): string {
  const existing = scanInlineWikiLinks(content).find(
    (link) => normalizeWikiTarget(link.target).date !== undefined,
  )
  if (existing !== undefined) {
    return content.slice(0, existing.from) + `[[${isoDate}]]` + content.slice(existing.to)
  }
  const trimmed = content.replace(/\s+$/, '')
  return trimmed.length > 0 ? `${trimmed} [[${isoDate}]]` : `[[${isoDate}]]`
}

/**
 * The inverse of {@link setTaskDueDate}: drop the due-date link and collapse
 * the surrounding whitespace.
 */
export function clearTaskDueDate(content: string): string {
  const existing = scanInlineWikiLinks(content).find(
    (link) => normalizeWikiTarget(link.target).date !== undefined,
  )
  if (existing === undefined) {
    return content
  }
  const removed = content.slice(0, existing.from) + content.slice(existing.to)
  return removed.replaceAll(/[ \t]{2,}/g, ' ').trim()
}

/**
 * `[[…]]` has no escaping, so this strips the characters that would corrupt a
 * link before untrusted text goes into one.
 */
export function wikiLinkSafe(text: string): string {
  return text
    .replaceAll(/[[\]|\r\n]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
}
