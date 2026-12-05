/**
 * Wiki-link resolution model (Plan 03): the rules, not the data. This layer is
 * pure and does not depend on a database.
 */

import { isIsoDate } from '@reflect/utils'
import { foldKey } from './keys.ts'

/**
 * A wiki-link target normalized for matching.
 */
export interface NormalizedTarget {
  /**
   * The original target, trimmed.
   */
  raw: string
  /**
   * The case-folded key for title and alias matching.
   */
  key: string
  /**
   * Set when the target is a calendar-valid `YYYY-MM-DD` daily-note reference.
   */
  date?: string
}

/**
 * Trim, case-fold, and detect a `YYYY-MM-DD` daily-note target. Detection is
 * calendar-valid, not just shape-valid, to match the desktop's daily route: an
 * impossible date (`2026-02-31`) is never offered or resolved as a daily.
 */
export function normalizeWikiTarget(target: string): NormalizedTarget {
  const raw = target.trim()
  const normalized: NormalizedTarget = { raw, key: foldKey(raw) }
  if (isIsoDate(raw)) {
    normalized.date = raw
  }
  return normalized
}

/**
 * The outcome of resolving a `[[wiki link]]` against the graph.
 */
export type Resolution = { kind: 'resolved'; ref: string } | { kind: 'unresolved'; text: string }

export function resolved(ref: string): Resolution {
  return { kind: 'resolved', ref }
}

export function unresolved(text: string): Resolution {
  return { kind: 'unresolved', text }
}
