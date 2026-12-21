// Cancels pull request CI runs that use a macOS runner while a master job
// waits for one, so that the macOS runners go to master. GitHub cancels a whole
// run, so re-run the pull request when master is done.
//
//   pnpm free-ci-mac-runners [--dry-run]

import { parseArgs } from 'node:util'
import { exec } from './exec.ts'

// Matches the `runs-on` labels of macOS runners, such as `macos-15` or `xcode-27`.
const MAC_LABEL = /^(?:macos|xcode)-/

interface Run {
  id: number
  event: string
  head_branch: string
  html_url: string
}

interface Job {
  status: string
  labels: string[]
}

function isRun(value: unknown): value is Run {
  return (
    !!value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof value.id === 'number' &&
    'event' in value &&
    typeof value.event === 'string' &&
    'head_branch' in value &&
    typeof value.head_branch === 'string' &&
    'html_url' in value &&
    typeof value.html_url === 'string'
  )
}

function isJob(value: unknown): value is Job {
  return (
    !!value &&
    typeof value === 'object' &&
    'status' in value &&
    typeof value.status === 'string' &&
    'labels' in value &&
    Array.isArray(value.labels) &&
    value.labels.every((label) => typeof label === 'string')
  )
}

/**
 * Returns the `key` list of every page of a paginated GitHub API response.
 */
async function listAll<Item>(
  path: string,
  key: string,
  isItem: (value: unknown) => value is Item,
): Promise<Item[]> {
  const { stdout } = await exec('gh', ['api', '--paginate', '--slurp', path], { stdout: 'pipe' })
  const pages: unknown = JSON.parse(stdout)
  if (!Array.isArray(pages)) {
    throw new TypeError(`Invalid response from ${path}`)
  }
  return pages.flatMap((page: unknown) => {
    const items: unknown = !!page && typeof page === 'object' ? Reflect.get(page, key) : undefined
    if (!Array.isArray(items) || !items.every(isItem)) {
      throw new TypeError(`Invalid response from ${path}`)
    }
    return items
  })
}

async function listMacJobStatuses(run: Run): Promise<string[]> {
  const path = `repos/{owner}/{repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`
  const jobs = await listAll(path, 'jobs', isJob)
  return jobs
    .filter((job) => job.labels.some((label) => MAC_LABEL.test(label)))
    .map((job) => job.status)
}

const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean', default: false } } })

const runs = new Map<number, Run>()
for (const status of ['queued', 'in_progress']) {
  const path = `repos/{owner}/{repo}/actions/runs?status=${status}&per_page=100`
  for (const run of await listAll(path, 'workflow_runs', isRun)) runs.set(run.id, run)
}

let masterWaits = false
for (const run of runs.values()) {
  if (run.event === 'pull_request' || run.head_branch !== 'master') continue
  if ((await listMacJobStatuses(run)).includes('queued')) {
    console.log(`master waits for a macOS runner: ${run.html_url}`)
    masterWaits = true
  }
}

if (!masterWaits) {
  console.log('No master job waits for a macOS runner.')
  process.exit(0)
}

for (const run of runs.values()) {
  if (run.event !== 'pull_request') continue
  if ((await listMacJobStatuses(run)).some((status) => status !== 'completed')) {
    console.log(
      `${values['dry-run'] ? 'Would cancel' : 'Cancel'} (${run.head_branch}): ${run.html_url}`,
    )
    if (!values['dry-run']) {
      await exec(
        'gh',
        ['api', '--silent', '-X', 'POST', `repos/{owner}/{repo}/actions/runs/${run.id}/cancel`],
        { throwOnError: false },
      )
    }
  }
}
