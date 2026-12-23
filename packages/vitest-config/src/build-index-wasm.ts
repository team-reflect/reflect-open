import { execFileSync } from 'node:child_process'

/**
 * A Vitest global setup that builds `packages/index-wasm/pkg` once per run.
 */
export function setup(): void {
  if (process.env.REFLECT_INDEX_WASM_BUILT) {
    // Already built
    return
  }

  if (process.env.TURBO_HASH) {
    // Turborepo is running. We can assume that the build has already been done in a previous step.
    return
  }

  execFileSync('pnpm', ['-w', 'build:index-wasm'], { cwd: import.meta.dirname, stdio: 'inherit' })
  process.env.REFLECT_INDEX_WASM_BUILT = '1'
}
