import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Turns `s` into a lowercase name of letters, digits and dashes.
 */
export function slug(s: string): string {
  return s
    .replaceAll(/[^a-z0-9]+/gi, '-')
    .replaceAll(/^-+|-+$/g, '')
    .toLowerCase()
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Formats a Markdown table with aligned columns, as lines.
 */
export function formatTable(header: string[], rows: string[][]): string[] {
  const widths = header.map((cell, i) => {
    return Math.max(3, cell.length, ...rows.map((row) => row[i]?.length ?? 0))
  })
  const line = (cells: string[]) => {
    return `| ${widths.map((width, i) => (cells[i] ?? '').padEnd(width)).join(' | ')} |`
  }
  return [line(header), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)]
}

/**
 * Formats a size in bytes as megabytes, for example `12.3 MB`.
 */
export function formatBytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`
}

/**
 * Formats a duration in milliseconds as seconds, for example `42 s`.
 */
export function formatDuration(ms: number): string {
  return `${(ms / 1000).toFixed(0)} s`
}

/**
 * Resolves like `promise`, or rejects with `message` after `ms` milliseconds.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Calls `action` with a temporary directory and removes the directory afterwards.
 */
export async function runWithTempDir<Result>(
  action: (dir: string) => Promise<Result>,
): Promise<Result> {
  const dir = mkdtempSync(join(tmpdir(), 'reflect-'))
  try {
    return await action(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
