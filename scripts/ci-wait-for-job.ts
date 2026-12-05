// Waits until a job of this workflow run succeeds, and fails when it does not.
// It needs no node_modules, so a job can run it without `pnpm install`.
//
//   GH_TOKEN=... node scripts/ci-wait-for-job.ts <job name>

import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'

const POLL_INTERVAL_MS = 5_000
const TIMEOUT_MS = 30 * 60_000
const PAGE_SIZE = 100

interface Job {
  name: string
  status: string
  conclusion: string | null
}

function readEnv(name: string): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`${name} is not set`)
  }
  return value
}

/**
 * Returns the latest attempt of every job in this workflow run.
 */
async function listJobs(): Promise<Job[]> {
  const repository = readEnv('GITHUB_REPOSITORY')
  const runId = readEnv('GITHUB_RUN_ID')
  const token = readEnv('GH_TOKEN')
  const jobs: Job[] = []
  for (let page = 1; ; page++) {
    const url = `https://api.github.com/repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=${PAGE_SIZE}&page=${page}`
    const response = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    })
    if (!response.ok) {
      throw new Error(`GET ${url}: ${response.status} ${await response.text()}`)
    }
    const body = (await response.json()) as { jobs: Job[] }
    jobs.push(...body.jobs)
    if (body.jobs.length < PAGE_SIZE) {
      return jobs
    }
  }
}

async function main(): Promise<void> {
  const [jobName] = process.argv.slice(2)
  if (!jobName) {
    throw new Error('Usage: node scripts/ci-wait-for-job.ts <job name>')
  }
  const deadline = Date.now() + TIMEOUT_MS
  while (Date.now() < deadline) {
    const job = (await listJobs()).find((entry) => entry.name === jobName)
    if (job?.status === 'completed') {
      if (job.conclusion !== 'success') {
        throw new Error(`${jobName} finished with ${job.conclusion}`)
      }
      console.log(`${jobName} succeeded`)
      return
    }
    await sleep(POLL_INTERVAL_MS)
  }
  throw new Error(`Timed out waiting for ${jobName}`)
}

await main()
