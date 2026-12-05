// Fails when OpenSSL or libssh2 is in the dependency tree of a platform that
// has its own transports.
//
//   node scripts/check-no-openssl.ts

import { exec } from './exec.ts'

const TARGETS = [
  'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu',
  'aarch64-apple-ios',
  'aarch64-linux-android',
]
const FORBIDDEN_CRATES = ['openssl-sys', 'openssl-src', 'libssh2-sys']
// Crates that every target has. A missing one means that the `cargo tree`
// output is not what this script expects.
const REQUIRED_CRATES = ['reflect-core', 'libgit2-sys', 'rustls']

for (const target of TARGETS) {
  const { stdout } = await exec(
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
    { stdout: 'pipe' },
  )
  const allCrates = new Set(stdout.split('\n').map((line) => line.split(' ')[0] ?? ''))
  const forbidden = FORBIDDEN_CRATES.filter((name) => allCrates.has(name))
  if (forbidden.length > 0) {
    console.log(`::error::${target} depends on: ${forbidden.join(' ')}`)
    process.exitCode = 1
  }
  const missing = REQUIRED_CRATES.filter((name) => !allCrates.has(name))
  if (missing.length > 0) {
    console.log(`::error::${target} does not depend on: ${missing.join(' ')}`)
    process.exitCode = 1
  }
}
