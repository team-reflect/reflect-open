// Generates the Content-Security-Policy of the Android shell from the one in
// apps/tauri/tauri.conf.json: the same policy, without the Tauri IPC sources
// (the shell's message port needs none) and with only the
// `https://reflect-asset.localhost` form of the asset source.
//
//   pnpm gen:android-csp

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT_DIR = join(import.meta.dirname, '..')
const TAURI_CONFIG_PATH = join(ROOT_DIR, 'apps', 'tauri', 'tauri.conf.json')
const OUTPUT_PATH = join(
  ROOT_DIR,
  'apps',
  'android',
  'src',
  'main',
  'assets',
  'content-security-policy.txt',
)
const REMOVED_SOURCES = new Set([
  'ipc:',
  'http://ipc.localhost',
  'reflect-asset:',
  'http://reflect-asset.localhost',
])

const config = JSON.parse(readFileSync(TAURI_CONFIG_PATH, 'utf8')) as {
  app: { security: { csp: string } }
}

const policy = config.app.security.csp
  .split(';')
  .map((directive) => {
    return directive
      .trim()
      .split(/\s+/)
      .filter((token) => !REMOVED_SOURCES.has(token))
      .join(' ')
  })
  .join('; ')

writeFileSync(OUTPUT_PATH, `${policy}\n`)
