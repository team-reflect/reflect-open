import { appendBlock } from '../markdown/append-section.ts'
import { canonicalEmails } from '../markdown/email-fields.ts'
import { splitFrontmatter } from '../markdown/frontmatter.ts'
import type { ContactMatch } from './commands.ts'

/**
 * What the suggested-contact card's **Add** writes: the contact's details as
 * plain markdown bullets, owned by the graph from that moment on. Nothing
 * links back to the address book.
 *
 * The block follows Reflect Classic's person template: a `- Type: #person`
 * line typing the note for the All Notes person filter, then every email and
 * phone. Suppression after Add is content-based, like Reflect Classic:
 * {@link noteHasContactDetails} hides the card once details exist, so Add is a
 * single write with no frontmatter mark.
 */

/**
 * Case-insensitive dedup that keeps first occurrence and original casing.
 */
function uniqueValues(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const unique: string[] = []
  for (const value of values) {
    const trimmed = value.trim()
    const key = trimmed.toLowerCase()
    if (trimmed === '' || seen.has(key)) {
      continue
    }
    seen.add(key)
    unique.push(trimmed)
  }
  return unique
}

const TYPE_LINE_PATTERN = /^[ \t]*[-+*][ \t]+type:/im

/**
 * The details block for `contact`: the `- Type: #person` typing line, then
 * every email and phone as bullets, deduped, in address-book order. A contact
 * with no email and no phone yields the empty string, and the card then offers
 * no Add.
 *
 * Pass the target note's `existingBody` to omit the typing line when the note
 * already carries a `Type:` bullet, so Add never stacks a second line.
 */
export function contactDetailsMarkdown(contact: ContactMatch, existingBody = ''): string {
  const emails = canonicalEmails(contact.emails)
  const phones = uniqueValues(contact.phones)
  if (emails.length === 0 && phones.length === 0) {
    return ''
  }
  const alreadyTyped = TYPE_LINE_PATTERN.test(existingBody)
  return [
    ...(alreadyTyped ? [] : ['- Type: #person']),
    ...emails.map((email) => `- Email: ${email}`),
    ...phones.map((phone) => `- Phone: ${phone}`),
  ].join('\n')
}

/**
 * Append `contact`'s details block to a note's source via {@link appendBlock},
 * as its own blank-line separated paragraph (the form the meowdown serializer
 * normalizes to). A contact with no details returns the source unchanged.
 */
export function appendContactDetails(source: string, contact: ContactMatch): string {
  const details = contactDetailsMarkdown(contact, splitFrontmatter(source).body)
  if (details === '') {
    return source
  }
  return appendBlock(source, details)
}

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/
const FIELD_LINE_PATTERN = /^[ \t]*[-+*][ \t]+(?:email|phone):/im

/**
 * Whether the note body carries contact details: an email address, or an
 * `Email:`/`Phone:` field bullet. Reflect Classic's suppression rule: such a
 * note gets no suggested-contact card, whether the details came from Add or
 * were typed by hand. Run this on the body (frontmatter split off), not the
 * full source.
 */
export function noteHasContactDetails(body: string): boolean {
  return EMAIL_PATTERN.test(body) || FIELD_LINE_PATTERN.test(body)
}
