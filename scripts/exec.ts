// Runs commands for the scripts in this directory.

import { spawn } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { text } from 'node:stream/consumers'

const ROOT_DIR = join(import.meta.dirname, '..')

export interface ExecOptions {
  /**
   * Default: the repository root.
   */
  cwd?: string
  /**
   * Variables added to `process.env`.
   */
  env?: Record<string, string>
  /**
   * `pipe` collects the output into the result. Default: `inherit`.
   */
  stdout?: 'pipe' | 'inherit'
  /**
   * `pipe` collects the output into the result. Default: `inherit`.
   */
  stderr?: 'pipe' | 'inherit'
  /**
   * Default: true.
   */
  throwOnError?: boolean
}

export interface ExecResult {
  /**
   * The trimmed output when `stdout` is `pipe`, else an empty string.
   */
  stdout: string
  /**
   * The trimmed output when `stderr` is `pipe`, else an empty string.
   */
  stderr: string
  /**
   * Whether the command exited with code 0.
   */
  ok: boolean
}

export async function exec(
  command: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<ExecResult> {
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT_DIR,
    env: { ...process.env, ...options.env },
    stdio: ['inherit', options.stdout ?? 'inherit', options.stderr ?? 'inherit'],
  })
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => resolve({ code, signal }))
    },
  )
  const [stdout, stderr, { code, signal }] = await Promise.all([
    child.stdout ? text(child.stdout) : '',
    child.stderr ? text(child.stderr) : '',
    exit,
  ])
  const ok = code === 0
  if (!ok && (options.throwOnError ?? true)) {
    throw new Error(`\`${[command, ...args].join(' ')}\` exited with ${signal ?? `code ${code}`}`)
  }
  return { stdout: stdout.trim(), stderr: stderr.trim(), ok }
}
