/**
 * FTS5 query construction (Plan 04).
 *
 * FTS5 reads a raw `MATCH` argument as query syntax, so operators in user input
 * (`AND`, `OR`, `NOT`, `*`, `(`, `"`) change the search or raise a syntax error.
 * {@link buildFtsMatch} wraps every whitespace-split term in a double-quoted
 * string (doubling embedded quotes, FTS5's own escape) and adds the prefix
 * operator outside the literal.
 */

import { foldKey } from '../markdown/index.ts'

export function splitSearchTerms(query: string): string[] {
  return query.trim().split(/\s+/).filter(Boolean)
}

/**
 * A character `unicode61` keeps inside a token: its default `categories` is
 * `'L* N* Co'`, so letters, numbers and private-use codepoints of every script
 * count (Han, kana, Hangul and Thai included), while punctuation, symbols and
 * combining marks separate tokens. Keep in sync with `is_fts_token_char`
 * (`crates/index/src/text/fts.rs`).
 */
const FTS_TOKEN_CHAR_RE = /[\p{L}\p{N}\p{Co}]/u

function quoteFtsLiteral(term: string): string {
  return `"${term.replaceAll('"', '""')}"`
}

function isTokenizable(term: string): boolean {
  return FTS_TOKEN_CHAR_RE.test(term)
}

/**
 * The terms a search constrains on: those `unicode61` can tokenize. A term of
 * pure punctuation tokenizes to an empty phrase, which as an operand of the
 * explicit `AND` matches no rows and would take the whole query with it, so it
 * constrains neither the FTS expression nor title recall. When no term
 * survives, the originals are kept: the query is punctuation only, and title
 * recall can still match it literally (`.` finds `.hidden files`).
 */
export function searchTerms(query: string): string[] {
  const terms = splitSearchTerms(query)
  const tokenizable = terms.filter(isTokenizable)
  return tokenizable.length > 0 ? tokenizable : terms
}

/**
 * Build a word-prefix FTS5 `MATCH` expression over titles and bodies, or `null`
 * when there is nothing to search. FTS5 errors on an empty `MATCH`, so callers
 * should treat `null` as an empty result set rather than passing it to the
 * database.
 *
 * A punctuation-only query has no tokenizable term to constrain on, so it gets
 * the quoted join: a valid, matchless expression that still lets title recall
 * admit rows.
 */
export function buildFtsMatch(query: string): string | null {
  const terms = searchTerms(query)
  if (terms.length === 0) {
    return null
  }
  if (!terms.some(isTokenizable)) {
    return terms.map(quoteFtsLiteral).join(' ')
  }
  return terms
    .map((term) => {
      const literal = quoteFtsLiteral(term)
      return `(title : ${literal}* OR body : ${literal}*)`
    })
    .join(' AND ')
}

/**
 * Scripts written without spaces between words (Han, kana, Hangul, Thai, ...).
 * `unicode61` segments only at non-alphanumeric characters, so a title run in
 * these scripts indexes as one token, and terms in them need substring recall.
 * Space-delimited scripts match only at word starts: `car` finds `Car log`,
 * not `Oscar party`. Keep in sync with `crates/index/src/text/keys.rs`.
 */
const UNSEGMENTED_SCRIPT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0e00, 0x0eff], // Thai, Lao
  [0x1000, 0x109f], // Myanmar
  [0x1100, 0x11ff], // Hangul Jamo
  [0x1780, 0x17ff], // Khmer
  [0x3005, 0x3007], // Japanese iteration marks (々〆〇)
  [0x3040, 0x30ff], // Hiragana, Katakana
  [0x3130, 0x318f], // Hangul Compatibility Jamo
  [0x31f0, 0x31ff], // Katakana Phonetic Extensions
  [0x3400, 0x4dbf], // CJK Extension A
  [0x4e00, 0x9fff], // CJK Unified Ideographs
  [0xac00, 0xd7af], // Hangul Syllables
  [0xf900, 0xfaff], // CJK Compatibility Ideographs
  [0xff66, 0xff9f], // Halfwidth Katakana
  [0x20000, 0x2fa1f], // CJK Extensions B–F, Compatibility Supplement
]

export function containsUnsegmentedScript(value: string): boolean {
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0
    if (UNSEGMENTED_SCRIPT_RANGES.some(([start, end]) => codePoint >= start && codePoint <= end)) {
      return true
    }
  }
  return false
}

export interface TitleRecallTerm {
  /**
   * The query term, folded like the indexed title key.
   */
  readonly value: string
  /**
   * Whether the term matches anywhere rather than only at a title word start.
   */
  readonly anywhere: boolean
}

export function titleRecallTerms(query: string): TitleRecallTerm[] {
  return searchTerms(query)
    .map(foldKey)
    .map((value) => ({
      value,
      anywhere: containsUnsegmentedScript(value),
    }))
}

/**
 * The `instr` needles for title recall, one per query term, folded like
 * `notes.title_key`. Matched with `instr(' ' || title_key, needle)`: terms in
 * space-delimited scripts carry a leading space so they only match at word
 * starts (`car` finds `Car log`, not `Oscar party`), while unsegmented-script
 * terms match anywhere ({@link containsUnsegmentedScript}).
 */
export function titleRecallNeedles(query: string): string[] {
  return titleRecallTerms(query).map((term) => (term.anywhere ? term.value : ` ${term.value}`))
}
