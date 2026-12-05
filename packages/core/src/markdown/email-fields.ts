/**
 * Contact-field emails — the canonical `- Email: ada@example.com` Reflect Open shape,
 * plus Reflect Classic's `- Email:` / nested-value shape. The indexer projects these into
 * `note_emails` so an invite email can find the person note that owns it
 * (attendee resolution in the calendar flow).
 *
 * Ownership is deliberately narrow: only an explicit `Email:` field bullet
 * counts. A bare address in prose — a daily note quoting an email, a meeting
 * note pasting a thread — is a mention, not ownership, and must not capture
 * the address.
 */

/**
 * An `Email:` field bullet (or pre-2023 Reflect Classic `Emails`), capturing indentation
 * and an optional inline value (group 3, or group 4 when the colon sits inside
 * the emphasis). The label may be wrapped in one emphasis marker (`**`, `__`,
 * `*`, `_`), with the colon inside or outside it. A missing colon is accepted
 * only when the label occupies the whole list item.
 */
const EMAIL_FIELD_PATTERN =
  /^([ \t]*)[-+*][ \t]+((?:\*\*|__|\*|_)?)emails?(?:\2[ \t]*(?::(.*))?|[ \t]*:\2(.*))$/i

/** A nested unordered-list item, capturing indentation and value. */
const LIST_ITEM_PATTERN = /^([ \t]*)[-+*][ \t](.*)$/
const LEADING_WHITESPACE_PATTERN = /^[ \t]*/
const MARKDOWN_TAB_WIDTH = 4

/**
 * An address inside a field value, captured in group 1. The local part is a
 * practical subset (letters, digits, `._%+'-`). Leading `._%+'-` are skipped,
 * so `'ada@example.com'` and `_ada@example.com_` yield the bare address.
 * Each domain label starts and ends with a letter or digit, so trailing
 * punctuation, `?query`, `/path`, and Markdown or CJK marks end the match.
 * The leading non-capturing group starts a match only at a token boundary,
 * which keeps the scan linear.
 */
const EMAIL_PATTERN =
  /(?:^|[^\p{L}\p{N}._%+'-])[._%+'-]*([\p{L}\p{N}][\p{L}\p{N}._%+'-]*@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)/gu

/**
 * Normalize an email identity for matching. Provider-specific transformations
 * such as removing dots or `+tags` are deliberately not applied.
 */
export function canonicalEmail(email: string): string {
  const trimmed = email.trim()
  const wrapped = trimmed.match(/^[^<>]*<([^<>]+)>$/)
  const unwrapped = wrapped?.[1]?.trimStart() ?? trimmed
  const mailto = unwrapped.match(/^mailto:([^?#]*)/i)
  return (mailto?.[1] ?? unwrapped).trim().toLowerCase()
}

/** Canonicalize, remove blanks, and deduplicate email identities in order. */
export function canonicalEmails(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const emails: string[] = []
  for (const value of values) {
    const email = canonicalEmail(value)
    if (email === '' || seen.has(email)) {
      continue
    }
    seen.add(email)
    emails.push(email)
  }
  return emails
}

function indentationWidth(whitespace: string): number {
  let width = 0
  for (const character of whitespace) {
    if (character === '\t') {
      width += MARKDOWN_TAB_WIDTH - (width % MARKDOWN_TAB_WIDTH)
    } else {
      width += 1
    }
  }
  return width
}

function appendEmails(value: string, seen: Set<string>, emails: string[]): void {
  for (const match of value.matchAll(EMAIL_PATTERN)) {
    const email = match[1] ?? ''
    const key = canonicalEmail(email)
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    emails.push(email)
  }
}

/**
 * Every email a note body owns via a contact field, in document order and
 * case-insensitively deduplicated (first casing kept). Reflect Open writes the value on
 * the `- Email:` line. Reflect Classic wrote an empty parent followed by nested address
 * bullets. Run this on the body, frontmatter split off.
 */
export function extractEmailFields(body: string): string[] {
  const seen = new Set<string>()
  const emails: string[] = []
  let legacyParentIndent: number | null = null

  for (const line of body.split(/\r\n?|\n/)) {
    const field = line.match(EMAIL_FIELD_PATTERN)
    if (field !== null) {
      const inlineValue = field[3] ?? field[4] ?? ''
      appendEmails(inlineValue, seen, emails)
      legacyParentIndent = inlineValue.trim() === '' ? indentationWidth(field[1] ?? '') : null
      continue
    }

    if (legacyParentIndent === null || line.trim() === '') {
      continue
    }

    const item = line.match(LIST_ITEM_PATTERN)
    const whitespace = item?.[1] ?? line.match(LEADING_WHITESPACE_PATTERN)?.[0] ?? ''
    if (indentationWidth(whitespace) <= legacyParentIndent) {
      legacyParentIndent = null
      continue
    }
    if (item !== null) {
      appendEmails(item[2] ?? '', seen, emails)
    }
  }
  return emails
}
