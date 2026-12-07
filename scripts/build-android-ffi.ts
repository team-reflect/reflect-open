// Builds or lints `reflect-ffi` for Android arm64 via `cargo ndk`.
//
//   pnpm build:android:ffi [build|lint]

import { join } from 'node:path'
import process from 'node:process'
import { exec } from './exec.ts'
import { ensureRustTargets } from './rust-targets.ts'

const ROOT_DIR = join(import.meta.dirname, '..')
const CRATE_DIR = join(ROOT_DIR, 'crates', 'ffi')
const STAGE_DIR = join(ROOT_DIR, 'apps', 'android', 'build', 'rust', 'stage')

const ANDROID_TARGET = 'aarch64-linux-android'
const ANDROID_ABI = 'arm64-v8a'
const ANDROID_PLATFORM = '36'

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'build'
  if (mode !== 'build' && mode !== 'lint') {
    throw new Error(`expected "build" or "lint", got ${JSON.stringify(mode)}`)
  }

  await ensureRustTargets([ANDROID_TARGET])

  const args =
    mode === 'build'
      ? [
          'ndk',
          '-t',
          ANDROID_ABI,
          '-P',
          ANDROID_PLATFORM,
          '-o',
          STAGE_DIR,
          'rustc',
          '--package',
          'reflect-ffi',
          '--lib',
          '--crate-type',
          'cdylib',
          '--release',
          '--locked',
        ]
      : ['ndk', '-t', ANDROID_ABI, 'clippy', '--release', '--locked', '--lib']

  await exec('cargo', args, { cwd: CRATE_DIR })
}

await main()
