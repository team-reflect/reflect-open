// The jobs of .github/workflows/ci.yml and the turbo tasks of each job. A job
// sets up its machine, calls `run`, and keeps only the caches and artifacts
// that live outside turbo.
//
//   node scripts/ci.ts plan
//   node scripts/ci.ts run <job> <variant>
//
// `plan` writes two outputs to GITHUB_OUTPUT: `jobs`, the JSON list of the jobs
// that run, and `matrix`, the variants of each job as a JSON object. On a pull
// request, a variant runs when one of its tasks misses the turbo cache. Every
// other event runs every job.

import { appendFileSync } from 'node:fs'
import process from 'node:process'
import { exec } from './exec.ts'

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
const RUST_TASKS = [
  'reflect-workspace#check:lockfile',
  'reflect-workspace#test',
  'reflect-workspace#lint',
  'reflect-workspace#format:check',
]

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

/**
 * Whether a task of the variant misses the turbo cache, so the variant has
 * work to do.
 */
async function hasMisses(jobName: string, variant: Variant): Promise<boolean> {
  const { tasks } = variant
  const { stdout } = await exec('pnpm', ['turbo', 'run', ...tasks, '--dry=json'], {
    env: { ...variant.env, RUNNER_OS: variant.os },
    stdout: 'pipe',
  })
  const result: unknown = JSON.parse(stdout)
  assertDryRunJson(result)
  let misses = false
  for (const task of result.tasks) {
    if (tasks.includes(task.taskId)) {
      console.log(`${jobName} ${variant.name} ${task.taskId} ${task.hash} ${task.cache.status}`)
      misses ||= task.cache.status === 'MISS'
    }
  }
  return misses
}

async function plan(): Promise<void> {
  const output = process.env.GITHUB_OUTPUT
  if (!output) {
    throw new Error('GITHUB_OUTPUT is not set')
  }
  const onlyJobs = (process.env.ONLY_JOBS ?? '').split(/\s+/).filter(Boolean)
  const isPullRequest =
    process.env.GITHUB_EVENT_NAME === 'pull_request' &&
    !(process.env.GITHUB_HEAD_REF ?? '').startsWith('release-please--')
  const isDraft = process.env.PR_IS_DRAFT === 'true'
  // In a stack, but neither the lowest unmerged PR nor the top PR
  const isStackMiddle = process.env.PR_IS_STACK_MIDDLE === 'true'

  const jobs: string[] = []
  const matrix: Record<string, { name: string; runner: string }[]> = {}
  for (const [jobName, job] of Object.entries<Job>(JOBS)) {
    let variants: Variant[] = []
    if (onlyJobs.length > 0) {
      variants = onlyJobs.includes(jobName) ? job.variants : []
    } else if (!isPullRequest) {
      variants = job.variants
    } else if (!isStackMiddle && !(isDraft && job.slow)) {
      for (const variant of job.variants) {
        if (await hasMisses(jobName, variant)) {
          variants.push(variant)
        }
      }
    }
    if (variants.length > 0) {
      jobs.push(jobName)
    }
    matrix[jobName] = variants.map(({ name, os }) => ({ name, runner: RUNNERS[os] }))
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
  const args = ['turbo', 'run', ...variant.tasks, '--continue=dependencies-successful']
  const { ok } = await exec('pnpm', args, { env: { ...variant.env }, throwOnError: false })
  process.exitCode = ok ? 0 : 1
}

async function main() {
  const [command, jobName, variantName] = process.argv.slice(2)
  if (command === 'plan') {
    await plan()
  } else if (command === 'run' && jobName && isJobName(jobName) && variantName) {
    await run(jobName, variantName)
  } else {
    throw new Error('Usage: node scripts/ci.ts plan | run <job> <variant>')
  }
}
void main()
