/**
 * Failure reporting for one settled rename. The three phases fail
 * independently, and the report says what held: a failed rewrite with a
 * placed alias still resolves every old link, and a failed alias after a
 * clean rewrite breaks none. Only both failing leaves links dangling. A
 * failed move only leaves the old filename, because resolution never reads
 * filenames.
 */

/** Per-phase failure messages from one rename; `null` means the phase held. */
export interface RenamePhaseFailures {
  rewrite: string | null
  alias: string | null
  move: string | null
}

/**
 * The operation-status message for a settled rename of `from`, or `null`
 * when every phase succeeded. It says what failed and what that means for
 * links; the operation label already names the rename.
 */
export function composeRenameFailure(from: string, failures: RenamePhaseFailures): string | null {
  const parts: string[] = []
  if (failures.rewrite !== null && failures.alias !== null) {
    parts.push(
      `${failures.rewrite}; the old-title alias also failed (${failures.alias}) — links to "${from}" may no longer resolve`,
    )
  } else if (failures.rewrite !== null) {
    parts.push(
      `${failures.rewrite} — links were not rewritten, but "${from}" was kept as an alias so they still resolve`,
    )
  } else if (failures.alias !== null) {
    parts.push(
      `links were rewritten, but recording "${from}" as an alias failed: ${failures.alias}`,
    )
  }
  if (failures.move !== null) {
    parts.push(`the file keeps its old name (${failures.move})`)
  }
  return parts.length > 0 ? parts.join('; ') : null
}
