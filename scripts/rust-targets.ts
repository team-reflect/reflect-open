// Ensures the requested Rust targets are installed via rustup.

import process from 'node:process'
import { exec } from './exec.ts'

export async function ensureRustTargets(targets: readonly string[]): Promise<void> {
  const { stdout } = await exec('rustup', ['target', 'list', '--installed'], { stdout: 'pipe' })
  const installed = new Set(stdout.split('\n').map((line) => line.trim()))
  const missing = targets.filter((target) => !installed.has(target))
  if (missing.length === 0) {
    return
  }
  if (process.env.CI) {
    throw new Error(`Missing Rust target(s) in CI: ${missing.join(', ')}`)
  }
  console.log(`[rust-targets] installing missing Rust target(s): ${missing.join(', ')}`)
  await exec('rustup', ['target', 'add', ...missing])
}
