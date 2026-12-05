// Fails when OpenSSL or libssh2 is in the dependency tree of a platform that
// has its own transports.
//
//   node scripts/check-no-openssl.ts

import { execFileSync } from 'node:child_process'

const TARGETS = [
  'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu',
  'aarch64-apple-ios',
  'aarch64-linux-android',
]
const FORBIDDEN_CRATES = new Set(['openssl-sys', 'openssl-src', 'libssh2-sys'])
const TREE_MAX_BYTES = 64 * 1024 * 1024

for (const target of TARGETS) {
  const tree = execFileSync(
    'cargo',
    [
      'tree',
      '--locked',
      '--workspace',
      '--target',
      target,
      '--edges',
      'normal,build',
      '--prefix',
      'none',
      '--format',
      '{p}',
    ],
    { encoding: 'utf8', maxBuffer: TREE_MAX_BYTES, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const found = new Set(
    tree
      .split('\n')
      .map((line) => line.split(' ')[0] ?? '')
      .filter((name) => FORBIDDEN_CRATES.has(name)),
  )
  if (found.size > 0) {
    console.log(`::error::${target} depends on: ${[...found].sort().join(' ')}`)
    process.exitCode = 1
  }
}
