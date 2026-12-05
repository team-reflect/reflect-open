// Runs commands for the scripts in this directory, in the repository root.
// stderr, and stdout for `run`, go straight to the terminal.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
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
}

interface Result {
  stdout: string
  ok: boolean
  status: string
}

async function start(
  command: string,
  args: readonly string[],
  options: ExecOptions,
  stdout: 'pipe' | 'inherit',
): Promise<Result> {
  const child = spawn(command, args, {
    cwd: options.cwd ?? ROOT_DIR,
    env: { ...process.env, ...options.env },
    stdio: [stdout === 'pipe' ? 'ignore' : 'inherit', stdout, 'inherit'],
  })
  const [output, [code, signal]] = await Promise.all([
    child.stdout ? text(child.stdout) : '',
    once(child, 'close') as Promise<[number | null, NodeJS.Signals | null]>,
  ])
  return { stdout: output, ok: code === 0, status: signal ?? `code ${code}` }
}

function fail(command: string, args: readonly string[], result: Result): never {
  throw new Error(`\`${[command, ...args].join(' ')}\` exited with ${result.status}`)
}

/**
 * Runs a command and throws when it fails.
 */
export async function run(
  command: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<void> {
  const result = await start(command, args, options, 'inherit')
  if (!result.ok) {
    fail(command, args, result)
  }
}

/**
 * Runs a command and returns whether it succeeded.
 */
export async function tryRun(
  command: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<boolean> {
  const result = await start(command, args, options, 'inherit')
  return result.ok
}

/**
 * Runs a command and returns its trimmed stdout. Throws when it fails.
 */
export async function read(
  command: string,
  args: readonly string[],
  options: ExecOptions = {},
): Promise<string> {
  const result = await start(command, args, options, 'pipe')
  if (!result.ok) {
    fail(command, args, result)
  }
  return result.stdout.trim()
}
