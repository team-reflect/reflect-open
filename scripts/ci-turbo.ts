// The jobs of .github/workflows/ci.yml and the turbo tasks of each job. A job
// sets up its machine, calls `run`, and keeps only the caches and artifacts
// that live outside turbo.
//
//   node scripts/ci-turbo.ts plan
//   node scripts/ci-turbo.ts run <job> <variant>
//
// `plan` picks the jobs and the variants that run. On a pull request, a
// variant runs when one of its tasks misses the turbo cache. Every other event
// runs every job. It writes two outputs to GITHUB_OUTPUT, for example:
//
//   jobs=["test-node","test-rust"]
//   matrix={"test-node":[{"name":"default","suffix":"","runner":"ubuntu-24.04"}],
//           "test-rust":[{"name":"macOS","suffix":" (macOS)","runner":"xcode-27"}],
//           "test-ios":[], ...}
//
// and a table to the job summary, with one row per task or skipped job:
//
//   | Job       | Variant | Task                     | Hash               | Cache                    |
//   | test-node | default | `//#lint:eslint`         | `7b9fa2208f8304f7` | HIT                      |
//   | test-rust | macOS   | `reflect-workspace#lint` |                    | hashes the macOS host    |
//   | test-ios  |         |                          |                    | slow, skipped on a draft |
//
// `run` runs the turbo tasks of one variant, for example
// `node scripts/ci-turbo.ts run test-chromium 2/3`, and writes a table to the
// job summary:
//
//   | Task                 | Hash               | Cache      | Archive | Time |
//   | `@reflect/web#build` | `b583dc770b9dd142` | HIT REMOTE | 5.0 MB  | 0 s  |
//   | `//#vitest:node`     | `26b4657c9a2e9a43` | MISS       | 0.4 MB  | 61 s |
//
//   Remote cache: 5.0 MB downloaded, 0.4 MB written by misses.
//
// Both commands keep the turbo JSON in `.turbo/ci/`, which the workflow
// uploads: `plan` the dry run of each variant, `run` the run summary. They
// hold the inputs and the cache result of each task.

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
import { formatBytes, formatDuration, slug } from './utils.ts'

interface Variant {
  // Unique in the job.
  name: string
  // Picks the runner. `plan` runs on Linux and passes it to the dry run as
  // `RUNNER_OS`, which some tasks hash.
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

interface DryRunTask {
  taskId: string
  hash: string
  package: string
  directory: string
  cache: { status: 'HIT' | 'MISS' }
}

function isJobName(jobName: unknown): jobName is JobName {
  return typeof jobName === 'string' && Object.hasOwn(JOBS, jobName)
}

function isDryRunTask(value: unknown): value is DryRunTask {
  return (
    !!value &&
    typeof value === 'object' &&
    'taskId' in value &&
    typeof value.taskId === 'string' &&
    'hash' in value &&
    typeof value.hash === 'string' &&
    'package' in value &&
    typeof value.package === 'string' &&
    'directory' in value &&
    typeof value.directory === 'string' &&
    'cache' in value &&
    !!value.cache &&
    typeof value.cache === 'object' &&
    'status' in value.cache &&
    (value.cache.status === 'HIT' || value.cache.status === 'MISS')
  )
}

function assertDryRunJson(value: unknown): asserts value is { tasks: DryRunTask[] } {
  if (!!value && typeof value === 'object' && 'tasks' in value) {
    const tasks: unknown = value['tasks']
    if (Array.isArray(tasks) && tasks.every(isDryRunTask)) {
      return
    }
  }
  throw new Error('Invalid dry run JSON')
}

// The OS that `plan` runs on.
const PLAN_OS: Variant['os'] = process.platform === 'darwin' ? 'macOS' : 'Linux'

/**
 * Whether the variant has work to do: a task misses the turbo cache, or `plan`
 * cannot compute the hashes that the runner of the variant gets.
 */
async function needsRun(jobName: string, variant: Variant): Promise<boolean> {
  const { tasks } = variant
  const { stdout } = await exec('pnpm', ['turbo', 'run', ...tasks, '--dry=json'], {
    env: { ...variant.env, RUNNER_OS: variant.os },
    stdout: 'pipe',
  })
  writeFileSync(`${REPORT_DIR}/plan-${fileName(jobName, variant)}.json`, stdout)
  const result: unknown = JSON.parse(stdout)
  assertDryRunJson(result)
  // turbo hashes the host target into every Cargo task, so a runner on another
  // OS gets other hashes for them and for the tasks that depend on them.
  if (variant.os !== PLAN_OS) {
    // turbo reports `""` as the directory of a root task, `//` or the Cargo
    // workspace root.
    const cargoTask = result.tasks.find(
      (task) => task.package !== '//' && existsSync(join(task.directory, 'Cargo.toml')),
    )
    if (cargoTask) {
      report(
        `| ${jobName} | ${variant.name} | \`${cargoTask.taskId}\` | | hashes the ${variant.os} host |`,
      )
      return true
    }
  }
  let misses = false
  for (const task of result.tasks) {
    if (tasks.includes(task.taskId)) {
      report(
        `| ${jobName} | ${variant.name} | \`${task.taskId}\` | \`${task.hash}\` | ${task.cache.status} |`,
      )
      misses ||= task.cache.status === 'MISS'
    }
  }
  return misses
}

function fileName(jobName: string, variant: Variant): string {
  return slug(`${jobName}-${variant.name}`)
}

/**
 * Prints a line, and appends it to the job summary in CI.
 */
function report(line: string): void {
  console.log(line)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) {
    appendFileSync(summary, `${line}\n`)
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

  const jobs: string[] = []
  const matrix: Record<string, { name: string; suffix: string; runner: string }[]> = {}
  mkdirSync(REPORT_DIR, { recursive: true })
  report('| Job | Variant | Task | Hash | Cache |')
  report('| --- | --- | --- | --- | --- |')
  for (const [jobName, job] of Object.entries<Job>(JOBS)) {
    let variants: Variant[] = []
    if (onlyJobs.length > 0) {
      variants = onlyJobs.includes(jobName) ? job.variants : []
      report(
        `| ${jobName} | | | | ${variants.length > 0 ? 'named in `jobs`' : 'not named in `jobs`'} |`,
      )
    } else if (!isPullRequest) {
      variants = job.variants
      const reason = isReleasePlease ? 'a release-please branch' : `\`${event}\``
      report(`| ${jobName} | | | | runs every job on ${reason} |`)
    } else if (isStackMiddle) {
      report(`| ${jobName} | | | | skipped in the middle of a stack |`)
    } else if (isDraft && job.slow) {
      report(`| ${jobName} | | | | slow, skipped on a draft |`)
    } else {
      for (const variant of job.variants) {
        if (await needsRun(jobName, variant)) {
          variants.push(variant)
        }
      }
    }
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
  reportRun(`${REPORT_DIR}/run-${fileName(jobName, variant)}.json`, startMs)
}

interface RunTask {
  taskId: string
  hash: string
  cache: { status: 'HIT' | 'MISS'; source?: string; timeSaved: number }
  execution?: { startTime: number; endTime: number }
}

function isRunTask(value: unknown): value is RunTask {
  return (
    isDryRunTask(value) &&
    'cache' in value &&
    !!value.cache &&
    typeof value.cache === 'object' &&
    'timeSaved' in value.cache &&
    typeof value.cache.timeSaved === 'number' &&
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
    report('turbo wrote no run summary.')
    return
  }
  const text = readFileSync(newest, 'utf8')
  writeFileSync(path, text)
  const summary: unknown = JSON.parse(text)
  assertRunSummary(summary)
  report('| Task | Hash | Cache | Archive | Time |')
  report('| --- | --- | --- | --- | --- |')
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
    report(`| \`${task.taskId}\` | \`${task.hash}\` | ${cache} | ${formatBytes(bytes)} | ${time} |`)
  }
  report('')
  if (!process.env.TURBO_TOKEN) {
    report('Remote cache: not set up, so turbo used only the local cache.')
    return
  }
  report(
    `Remote cache: ${formatBytes(downloaded)} downloaded, ${formatBytes(uploaded)} written by misses.`,
  )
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
