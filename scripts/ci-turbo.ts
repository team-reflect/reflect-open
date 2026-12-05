// The jobs of .github/workflows/ci.yml and the turbo tasks of each job. A job
// sets up its machine, calls `run`, and keeps only the caches and artifacts
// that live outside turbo.
//
//   node scripts/ci-turbo.ts plan
//   node scripts/ci-turbo.ts run <job>
//
// `plan` picks the jobs that run. On a pull request, a job runs when `turbo
// query affected` lists one of its tasks. Every other event runs every job. It
// writes the jobs to GITHUB_OUTPUT, for example:
//
//   jobs=["test-node","test-rust-linux"]
//
// and a table to the job summary, with one row per job:
//
//   | Job       | Result                                 |
//   | --------- | -------------------------------------- |
//   | test-node | runs: `//#lint:eslint`, `//#typecheck` |
//   | test-ios  | skipped: no affected task              |
//
// `run` runs the turbo tasks of one job, for example
// `node scripts/ci-turbo.ts run test-chromium`, and writes a table to the job
// summary:
//
//   | Task                   | Hash               | Cache      | Archive | Time |
//   | ---------------------- | ------------------ | ---------- | ------- | ---- |
//   | `@reflect/web#build`   | `b583dc770b9dd142` | HIT REMOTE | 5.0 MB  | 0 s  |
//   | `@reflect/core#test`   | `26b4657c9a2e9a43` | MISS       | 0.4 MB  | 61 s |
//
//   Remote cache: 5.0 MB downloaded, 0.4 MB written by misses.
//
// Both commands keep the turbo JSON in `.turbo/ci/`, which the workflow
// uploads: `plan` the affected tasks and why, `run` the run summary with the
// inputs and the cache result of each task.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { exec } from './exec.ts'
import { formatBytes, formatDuration, formatTable, isRecord } from './utils.ts'

const REPORT_DIR = '.turbo/ci'
const CACHE_DIR = '.turbo/cache'
const RUNS_DIR = '.turbo/runs'

interface Job {
  tasks: string[]
  env?: Record<string, string>
  // A draft pull request skips the job.
  slow?: boolean
}

// Clippy and the tests never run the desktop sidecars, so drop them from the
// Tauri config instead of building them (tauri-build and tauri-codegen merge
// this JSON into the config). `pnpm sidecar` still stages them for dev and
// release builds.
const RUST_ENV = { TAURI_CONFIG: '{"bundle":{"externalBin":null}}' }
const RUST_TASKS = ['reflect-workspace#test', 'reflect-workspace#lint']

const JOBS = {
  'test-node': {
    tasks: [
      '//#typecheck',
      '//#lint:oxfmt',
      '//#lint:oxlint',
      '//#lint:eslint',
      '//#lint:knip',
      '@reflect/app#test',
      '@reflect/core#test',
      '@reflect/extension#test',
      '@reflect/index-wasm#test',
      '@reflect/utils#test',
      '@reflect/web#test',
      '@reflect/web#build',
      '@reflect/extension#build',
    ],
  },
  'test-chromium': {
    tasks: ['@reflect/web#test:browser'],
    env: {
      // Chromium on Linux does not promptly free the iframe of a finished test
      // file (https://issues.chromium.org/issues/530892387), so one browser
      // process grows by 10 to 30 MB per file and dies near 2.5 GB, which
      // Vitest reports as "Browser connection was closed". Vitest collects
      // garbage after each file only when the temp disk has less free space
      // than this threshold, so an unreachable threshold makes it collect
      // every time.
      // https://github.com/vitest-dev/vitest/blob/v5.0.4/packages/vitest/src/node/pools/browser.ts#L773
      VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB: '100000',
    },
  },
  'test-webkit': {
    tasks: ['@reflect/web#test:browser'],
    env: {
      REFLECT_TEST_BROWSER: 'webkit',
      // Suspected workaround, root cause unknown: WebContent sometimes
      // segfaults in JavaScriptCore JIT code ("The webkit page crashed") in
      // Playwright WebKit builds 2359, 2370 and 2378. The `__XPC_` prefix
      // passes the variable to the WebContent XPC service.
      __XPC_JSC_useJIT: '0',
    },
    slow: true,
  },
  'test-swift': {
    tasks: [
      '//#lint:swift',
      '@reflect/apple#test:swift',
      '@reflect/apple#build:ios-simulator',
      '@reflect/apple#build:ios-device',
    ],
  },
  'test-ios': {
    tasks: ['@reflect/ios#test'],
    slow: true,
  },
  'test-rust-linux': {
    tasks: [
      ...RUST_TASKS,
      'reflect-workspace#check:lockfile',
      'reflect-workspace#format:check',
      'reflect-workspace#lint:wasm',
      'reflect-workspace#check:unused-deps',
      'reflect-workspace#check:openssl',
    ],
    env: RUST_ENV,
  },
  'test-rust-macos': {
    tasks: [...RUST_TASKS, 'reflect-workspace#lint:ios'],
    env: RUST_ENV,
  },
  'test-android': {
    tasks: ['@reflect/android#build', '@reflect/android#check', 'reflect-ffi#lint:android'],
  },
} satisfies Record<string, Job>

type JobName = keyof typeof JOBS

function isJobName(jobName: unknown): jobName is JobName {
  return typeof jobName === 'string' && Object.hasOwn(JOBS, jobName)
}

/**
 * Returns the tasks that the pull request changes. The workflow checks out the
 * merge commit of the pull request, whose first parent is the base branch.
 */
async function queryAffectedTasks(): Promise<Set<string>> {
  const { stdout, stderr } = await exec(
    'pnpm',
    ['turbo', 'query', 'affected', '--base', 'HEAD^1'],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  console.error(stderr)
  // Without the base commit, turbo warns and lists every task.
  if (stderr.includes('unable to detect git range')) {
    throw new Error('turbo cannot compare HEAD with HEAD^1')
  }
  writeFileSync(`${REPORT_DIR}/affected.json`, stdout)
  const json: unknown = JSON.parse(stdout)
  const data = isRecord(json) ? json['data'] : undefined
  const affectedTasks = isRecord(data) ? data['affectedTasks'] : undefined
  const items = isRecord(affectedTasks) ? affectedTasks['items'] : undefined
  const names = Array.isArray(items)
    ? items.map((item: unknown) => (isRecord(item) ? item['fullName'] : undefined))
    : []
  if (!Array.isArray(items) || !names.every((name) => typeof name === 'string')) {
    throw new Error('Invalid `turbo query affected` JSON')
  }
  return new Set(names)
}

/**
 * Prints a section, and appends it to the job summary in CI. The comments
 * start and end it on their own lines, so it never joins the Markdown that
 * another step wrote.
 */
function report(title: string, lines: string[]): void {
  const markdown = [`## ${title}`, '', ...lines].join('\n')
  console.log(markdown)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) {
    appendFileSync(summary, `\n<!-- ${title} -->\n\n${markdown}\n\n<!-- /${title} -->\n\n`)
  }
}

async function plan(): Promise<void> {
  const output = process.env.GITHUB_OUTPUT
  if (!output) {
    throw new Error('GITHUB_OUTPUT is not set')
  }
  const onlyJobs = (process.env.ONLY_JOBS ?? '').split(/\s+/).filter(Boolean)
  const event = process.env.GITHUB_EVENT_NAME
  const isReleasePlease = (process.env.GITHUB_HEAD_REF ?? '').startsWith('release-please--')
  const isPullRequest = event === 'pull_request' && !isReleasePlease
  const isDraft = process.env.PR_IS_DRAFT === 'true'
  // In a stack, but neither the lowest unmerged PR nor the top PR
  const isStackMiddle = process.env.PR_IS_STACK_MIDDLE === 'true'

  mkdirSync(REPORT_DIR, { recursive: true })
  const affected: Set<string> =
    isPullRequest && onlyJobs.length === 0 ? await queryAffectedTasks() : new Set()
  const jobs: string[] = []
  const rows: string[][] = []
  for (const [jobName, job] of Object.entries<Job>(JOBS)) {
    let runs = false
    let reason: string
    if (onlyJobs.length > 0) {
      runs = onlyJobs.includes(jobName)
      reason = runs ? 'named in `jobs`' : 'not named in `jobs`'
    } else if (!isPullRequest) {
      runs = true
      reason = `every job runs on ${isReleasePlease ? 'a release-please branch' : `\`${event}\``}`
    } else if (isStackMiddle) {
      reason = 'in the middle of a stack'
    } else if (isDraft && job.slow) {
      reason = 'slow, and the pull request is a draft'
    } else {
      const tasks = job.tasks.filter((task) => affected.has(task))
      runs = tasks.length > 0
      reason = runs ? tasks.map((task) => `\`${task}\``).join(', ') : 'no affected task'
    }
    rows.push([jobName, `${runs ? 'runs' : 'skipped'}: ${reason}`])
    if (runs) {
      jobs.push(jobName)
    }
  }
  report('turbo plan', formatTable(['Job', 'Result'], rows))
  const line = `jobs=${JSON.stringify(jobs)}`
  console.log(line)
  appendFileSync(output, `${line}\n`)
}

async function run(jobName: JobName): Promise<void> {
  const job: Job = JOBS[jobName]
  // pnpm puts node_modules/.bin on PATH for the tasks that run a binary.
  // `--continue` runs every task whose dependencies succeeded, so one failure
  // does not hide the others.
  const args = ['turbo', 'run', ...job.tasks, '--continue=dependencies-successful', '--summarize']
  const startMs = Date.now()
  const { ok } = await exec('pnpm', args, { env: { ...job.env }, throwOnError: false })
  process.exitCode = ok ? 0 : 1
  mkdirSync(REPORT_DIR, { recursive: true })
  reportRun(`${REPORT_DIR}/run-${jobName}.json`, startMs)
}

interface RunTask {
  taskId: string
  hash: string
  cache: { status: 'HIT' | 'MISS'; source?: string }
  execution?: { startTime: number; endTime: number }
}

function isRunTask(value: unknown): value is RunTask {
  return (
    !!value &&
    typeof value === 'object' &&
    'taskId' in value &&
    typeof value.taskId === 'string' &&
    'hash' in value &&
    typeof value.hash === 'string' &&
    'cache' in value &&
    !!value.cache &&
    typeof value.cache === 'object' &&
    'status' in value.cache &&
    (value.cache.status === 'HIT' || value.cache.status === 'MISS') &&
    (!('source' in value.cache) || typeof value.cache.source === 'string') &&
    (!('execution' in value) ||
      (!!value.execution &&
        typeof value.execution === 'object' &&
        'startTime' in value.execution &&
        typeof value.execution.startTime === 'number' &&
        'endTime' in value.execution &&
        typeof value.execution.endTime === 'number'))
  )
}

function assertRunSummary(value: unknown): asserts value is { tasks: RunTask[] } {
  if (!!value && typeof value === 'object' && 'tasks' in value) {
    const tasks: unknown = value['tasks']
    if (Array.isArray(tasks) && tasks.every(isRunTask)) {
      return
    }
  }
  throw new Error('Invalid run summary JSON')
}

/**
 * Copies the turbo run summary written after `startMs` to `path`, and reports
 * the cache result of each task. A runner starts with an empty local cache, so
 * each archive in it came from the remote cache (a hit) or goes to it (a miss).
 */
function reportRun(path: string, startMs: number): void {
  const runs = existsSync(RUNS_DIR) ? readdirSync(RUNS_DIR).map((name) => join(RUNS_DIR, name)) : []
  const newest = runs
    .filter((run) => statSync(run).mtimeMs >= startMs)
    .toSorted((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]
  if (!newest) {
    report('turbo run', ['turbo wrote no run summary.'])
    return
  }
  const text = readFileSync(newest, 'utf8')
  writeFileSync(path, text)
  const summary: unknown = JSON.parse(text)
  assertRunSummary(summary)
  const rows: string[][] = []
  let downloaded = 0
  let uploaded = 0
  for (const task of summary.tasks) {
    const archive = `${CACHE_DIR}/${task.hash}.tar.zst`
    const bytes = existsSync(archive) ? statSync(archive).size : 0
    if (task.cache.source === 'REMOTE') {
      downloaded += bytes
    } else if (task.cache.status === 'MISS') {
      uploaded += bytes
    }
    const { execution } = task
    const time = execution ? formatDuration(execution.endTime - execution.startTime) : ''
    const cache = task.cache.source
      ? `${task.cache.status} ${task.cache.source}`
      : task.cache.status
    rows.push([`\`${task.taskId}\``, `\`${task.hash}\``, cache, formatBytes(bytes), time])
  }
  report('turbo run', [
    ...formatTable(['Task', 'Hash', 'Cache', 'Archive', 'Time'], rows),
    '',
    process.env.TURBO_TOKEN
      ? `Remote cache: ${formatBytes(downloaded)} downloaded, ${formatBytes(uploaded)} written by misses.`
      : 'Remote cache: not set up, so turbo used only the local cache.',
  ])
}

async function main() {
  const [command, jobName] = process.argv.slice(2)
  if (command === 'plan') {
    await plan()
  } else if (command === 'run' && isJobName(jobName)) {
    await run(jobName)
  } else {
    throw new Error('Usage: node scripts/ci-turbo.ts plan | run <job>')
  }
}
void main()
