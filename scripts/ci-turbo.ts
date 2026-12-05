// The jobs of .github/workflows/ci.yml and the turbo tasks of each job. A job
// sets up its machine, calls `run`, and keeps only the caches and artifacts
// that live outside turbo.
//
//   node scripts/ci-turbo.ts plan
//   node scripts/ci-turbo.ts run <job> <variant>
//
// `plan` picks the jobs and the variants that run. On a pull request, a
// variant runs when `turbo query affected` lists one of its tasks. Every other
// event runs every job. It writes two outputs to GITHUB_OUTPUT, for example:
//
//   jobs=["test-node","test-rust"]
//   matrix={"test-node":[{"name":"default","suffix":"","runner":"ubuntu-24.04"}],
//           "test-rust":[{"name":"macOS","suffix":" (macOS)","runner":"xcode-27"}],
//           "test-ios":[], ...}
//
// and a table to the job summary, with one row per job:
//
//   | Job       | Result                                 |
//   | --------- | -------------------------------------- |
//   | test-node | runs: `//#lint:eslint`, `//#typecheck` |
//   | test-ios  | skipped: no affected task              |
//
// `run` runs the turbo tasks of one variant, for example
// `node scripts/ci-turbo.ts run test-chromium 2/3`, and writes a table to the
// job summary:
//
//   | Task                 | Hash               | Cache      | Archive | Time |
//   | -------------------- | ------------------ | ---------- | ------- | ---- |
//   | `@reflect/web#build` | `b583dc770b9dd142` | HIT REMOTE | 5.0 MB  | 0 s  |
//   | `//#vitest:node`     | `26b4657c9a2e9a43` | MISS       | 0.4 MB  | 61 s |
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
import { formatBytes, formatDuration, formatTable, isRecord, slug } from './utils.ts'

interface Variant {
  // Unique in the job.
  name: string
  // Picks the runner.
  os: 'Linux' | 'macOS'
  env?: Record<string, string>
  tasks: string[]
}

const RUNNERS: Record<Variant['os'], string> = { Linux: 'ubuntu-24.04', macOS: 'xcode-27' }

const REPORT_DIR = '.turbo/ci'
const CACHE_DIR = '.turbo/cache'
const RUNS_DIR = '.turbo/runs'

interface Job {
  variants: Variant[]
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
    variants: [
      {
        name: 'default',
        os: 'Linux',
        tasks: [
          '//#typecheck',
          '//#lint:oxfmt',
          '//#lint:oxlint',
          '//#lint:eslint',
          '//#lint:knip',
          '//#vitest:node',
          '@reflect/web#build',
          '@reflect/extension#build',
        ],
      },
    ],
  },
  'test-chromium': {
    variants: ['1/3', '2/3', '3/3'].map((shard) => ({
      name: shard,
      os: 'Linux',
      env: { REFLECT_TEST_BROWSER: 'chromium', VITEST_SHARD: shard },
      tasks: ['//#vitest:browser'],
    })),
  },
  'test-webkit': {
    variants: [
      {
        name: 'default',
        os: 'macOS',
        env: { REFLECT_TEST_BROWSER: 'webkit' },
        tasks: ['//#vitest:browser'],
      },
    ],
    slow: true,
  },
  'test-swift': {
    variants: [
      {
        name: 'default',
        os: 'macOS',
        tasks: [
          '//#lint:swift',
          '@reflect/apple#test:swift',
          '@reflect/apple#build:ios-simulator',
          '@reflect/apple#build:ios-device',
        ],
      },
    ],
  },
  'test-ios': {
    variants: [{ name: 'default', os: 'macOS', tasks: ['@reflect/ios#test'] }],
    slow: true,
  },
  'test-rust': {
    variants: [
      {
        name: 'Linux',
        os: 'Linux',
        env: RUST_ENV,
        tasks: [
          ...RUST_TASKS,
          'reflect-workspace#check:lockfile',
          'reflect-workspace#format:check',
          'reflect-workspace#lint:wasm',
          'reflect-workspace#check:unused-deps',
          'reflect-workspace#check:openssl',
        ],
      },
      {
        name: 'macOS',
        os: 'macOS',
        env: RUST_ENV,
        tasks: [...RUST_TASKS, 'reflect-workspace#lint:ios'],
      },
    ],
  },
  'test-android': {
    variants: [
      {
        name: 'default',
        os: 'Linux',
        tasks: ['@reflect/android#build', '@reflect/android#check', 'reflect-ffi#lint:android'],
      },
    ],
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
  const affected = isPullRequest && onlyJobs.length === 0 ? await queryAffectedTasks() : new Set()
  const jobs: string[] = []
  const matrix: Record<string, { name: string; suffix: string; runner: string }[]> = {}
  const rows: string[][] = []
  for (const [jobName, job] of Object.entries<Job>(JOBS)) {
    let variants: Variant[] = []
    let result: string
    if (onlyJobs.length > 0) {
      variants = onlyJobs.includes(jobName) ? job.variants : []
      result = variants.length > 0 ? 'runs: named in `jobs`' : 'skipped: not named in `jobs`'
    } else if (!isPullRequest) {
      variants = job.variants
      result = `runs: every job runs on ${isReleasePlease ? 'a release-please branch' : `\`${event}\``}`
    } else if (isStackMiddle) {
      result = 'skipped: in the middle of a stack'
    } else if (isDraft && job.slow) {
      result = 'skipped: slow, and the pull request is a draft'
    } else {
      variants = job.variants.filter((variant) => variant.tasks.some((task) => affected.has(task)))
      const tasks = [...new Set(job.variants.flatMap((variant) => variant.tasks))]
        .filter((task) => affected.has(task))
        .map((task) => `\`${task}\``)
      result = tasks.length > 0 ? `runs: ${tasks.join(', ')}` : 'skipped: no affected task'
    }
    rows.push([jobName, result])
    if (variants.length > 0) {
      jobs.push(jobName)
    }
    // A job is named `<job>${{ matrix.suffix }}`: GitHub appends the matrix
    // values to a job name that has no matrix expression.
    matrix[jobName] = variants.map(({ name, os }) => ({
      name,
      suffix: job.variants.length > 1 ? ` (${name})` : '',
      runner: RUNNERS[os],
    }))
  }
  report('turbo plan', formatTable(['Job', 'Result'], rows))
  const lines = [`jobs=${JSON.stringify(jobs)}`, `matrix=${JSON.stringify(matrix)}`]
  console.log(lines.join('\n'))
  appendFileSync(output, lines.map((line) => `${line}\n`).join(''))
}

async function run(jobName: JobName, variantName: string): Promise<void> {
  const variants: Variant[] = JOBS[jobName].variants
  const variant = variants.find((v) => v.name === variantName)
  if (!variant) {
    throw new Error(`Unknown variant of ${jobName}: ${variantName}`)
  }
  // pnpm puts node_modules/.bin on PATH for the tasks that run a binary.
  // `--continue` runs every task whose dependencies succeeded, so one failure
  // does not hide the others.
  const args = [
    'turbo',
    'run',
    ...variant.tasks,
    '--continue=dependencies-successful',
    '--summarize',
  ]
  const startMs = Date.now()
  const { ok } = await exec('pnpm', args, { env: { ...variant.env }, throwOnError: false })
  process.exitCode = ok ? 0 : 1
  mkdirSync(REPORT_DIR, { recursive: true })
  reportRun(`${REPORT_DIR}/run-${slug(`${jobName}-${variant.name}`)}.json`, startMs)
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
  const [command, jobName, variantName] = process.argv.slice(2)
  if (command === 'plan') {
    await plan()
  } else if (command === 'run' && jobName && isJobName(jobName) && variantName) {
    await run(jobName, variantName)
  } else {
    throw new Error('Usage: node scripts/ci-turbo.ts plan | run <job> <variant>')
  }
}
void main()
