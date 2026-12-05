// Fails when OpenSSL or libssh2 is in the dependency tree of a platform that
// has its own transports.
//
//   node scripts/check-no-openssl.ts

import { exec } from 'tinyexec'

const TARGETS = [
  'aarch64-apple-darwin',
  'x86_64-unknown-linux-gnu',
  'aarch64-apple-ios',
  'aarch64-linux-android',
]
const FORBIDDEN_CRATES = new Set(['openssl-sys', 'openssl-src', 'libssh2-sys'])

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
    { throwOnError: true, nodeOptions: { stdio: ['ignore', 'pipe', 'inherit'] } },
  )
  const found = new Set(
    stdout
      .split('\n')
      .map((line) => line.split(' ')[0] ?? '')
      .filter((name) => FORBIDDEN_CRATES.has(name)),
  )
  if (found.size > 0) {
    console.log(`::error::${target} depends on: ${[...found].sort().join(' ')}`)
    process.exitCode = 1
  }
}
