import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const ROOT_DIR = join(import.meta.dirname, '../../..')

/**
 * A Vitest global setup that builds `packages/index-wasm/pkg` once per run.
 * Turborepo sets `TURBO_HASH` in its tasks, which already depend on the build.
 */
export function setup(): void {
  if (process.env.TURBO_HASH || process.env.REFLECT_INDEX_WASM_BUILT) {
    return
  }
  execFileSync(
    'pnpm',
    ['exec', 'turbo', 'run', '@reflect/index-wasm#build', '--output-logs=errors-only'],
    { cwd: ROOT_DIR, stdio: 'inherit' },
  )
  process.env.REFLECT_INDEX_WASM_BUILT = '1'
}
