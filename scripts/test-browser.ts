// Runs the browser projects of vitest.config.ts. The `//#vitest:browser` turbo
// task runs it, so the options come from the environment, not from arguments:
// turbo passes arguments to every task of the graph, and they change the
// hashes.
//
//   REFLECT_TEST_BROWSER  `chromium` (the default) or `webkit`
//   VITEST_SHARD          one shard, for example `2/3`
//
// WebKit keeps the memory of every finished test file, so without a shard it
// runs three shards one after another, each in its own Vitest process. Other
// arguments go to Vitest.

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'

const ROOT_DIR = join(import.meta.dirname, '..')
const VITEST = join(ROOT_DIR, 'node_modules', '.bin', 'vitest')
const WEBKIT_SHARDS = 3

const browser = process.env.REFLECT_TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium'
const env: NodeJS.ProcessEnv = { ...process.env, REFLECT_TEST_BROWSER: browser }

if (process.env.CI) {
  if (browser === 'chromium') {
    // Chromium on Linux does not promptly free the iframe of a finished test
    // file (https://issues.chromium.org/issues/530892387), so one browser
    // process grows by 10 to 30 MB per file and dies near 2.5 GB, which Vitest
    // reports as "Browser connection was closed". Vitest collects garbage after
    // each file only when the temp disk has less free space than this
    // threshold, so an unreachable threshold makes it collect every time.
    // https://github.com/vitest-dev/vitest/blob/v5.0.4/packages/vitest/src/node/pools/browser.ts#L773
    env.VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB = '100000'
  } else {
    // Suspected workaround, root cause unknown: WebContent sometimes segfaults
    // in JavaScriptCore JIT code ("The webkit page crashed") in Playwright
    // WebKit builds 2359, 2370 and 2378. The `__XPC_` prefix passes the
    // variable to the WebContent XPC service.
    env.__XPC_JSC_useJIT = '0'
  }
}

const shard = process.env.VITEST_SHARD
const shards =
  shard !== undefined
    ? [shard]
    : browser === 'webkit'
      ? Array.from({ length: WEBKIT_SHARDS }, (_, i) => `${i + 1}/${WEBKIT_SHARDS}`)
      : [undefined]

for (const current of shards) {
  const args = ['run', '--project', '*browser*', ...process.argv.slice(2)]
  if (current !== undefined) {
    args.push(`--shard=${current}`)
  }
  const { status } = spawnSync(VITEST, args, { cwd: ROOT_DIR, env, stdio: 'inherit' })
  if (status !== 0) {
    process.exit(status ?? 1)
  }
}
