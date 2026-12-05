// The simulator of `pnpm test:ios`.
//
//   node scripts/ios-simulator.ts prepare <dir>
//   node scripts/ios-simulator.ts boot <dir>
//
// CI only. `prepare` creates a slim simulator, waits until the work of its
// first boot ends, shuts it down and moves it to <dir> for the cache. `boot`
// moves that simulator back, boots it, and puts its UDID in
// IOS_SIMULATOR_UDID for the later steps of the job.

import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'

const DEVICES_DIR = join(homedir(), 'Library', 'Developer', 'CoreSimulator', 'Devices')

/**
 * Runs a command and returns its trimmed stdout. With `inherit`, the command
 * prints to the terminal and the result is empty. Rejects when the command
 * exits with an error, unless `check` is false.
 */
export async function runCommand(
  command: string,
  args: string[],
  options: { inherit?: boolean; check?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<string> {
  const child = spawn(command, args, {
    env: options.env ?? process.env,
    stdio: ['ignore', options.inherit ? 'inherit' : 'pipe', 'inherit'],
  })
  let stdout = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    stdout += chunk
  })
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  if (code !== 0 && options.check !== false) {
    throw new Error(`${command} ${args.join(' ')} exited with ${code}`)
  }
  return stdout.trim()
}

export async function createSimulator(name: string): Promise<string> {
  return await runCommand('xcrun', ['simctl', 'create', name, 'iPhone 17'])
}

/**
 * Turns off the background services that the tests do not need, then boots the
 * simulator once. Returns the simulator that it booted, which is a new one when
 * the runtime of `udid` is gone.
 */
export async function slimSimulator(udid: string): Promise<string> {
  udid = await availableSimulator(udid)
  // The app listens to StoreKit transactions.
  await runCommand('simslim', ['on', udid, '--keep', 'com.apple.storekitd'], {
    inherit: true,
    env: { ...process.env, SIMSLIM_BOOT_TIMEOUT: '15m', SIMSLIM_SPAWN_TIMEOUT: '5m' },
  })
  await runCommand('xcrun', ['simctl', 'bootstatus', udid, '-b'])
  return udid
}

/**
 * Moves the simulator that `prepare` saved in `dir` back into the device set.
 */
async function restoreSimulator(dir: string): Promise<string> {
  const [udid] = readdirSync(dir)
  if (!udid) {
    throw new Error(`No simulator in ${dir}`)
  }
  renameSync(join(dir, udid), join(DEVICES_DIR, udid))
  await restartCoreSimulator()
  return await availableSimulator(udid)
}

/**
 * Makes CoreSimulator read the device folders again.
 */
async function restartCoreSimulator(): Promise<void> {
  await runCommand('killall', ['-9', 'com.apple.CoreSimulator.CoreSimulatorService'], {
    check: false,
  })
}

interface SimctlDevice {
  udid: string
  isAvailable: boolean
  availabilityError?: string
}

/**
 * Returns the entry of the simulator in `simctl list`, with its runtime.
 */
async function findSimulator(
  udid: string,
): Promise<{ runtime: string; device: SimctlDevice } | undefined> {
  const { devices } = JSON.parse(
    await runCommand('xcrun', ['simctl', 'list', 'devices', '--json']),
  ) as {
    devices: Record<string, SimctlDevice[]>
  }
  for (const [runtime, list] of Object.entries(devices)) {
    const device = list.find((entry) => entry.udid === udid)
    if (device) {
      return { runtime, device }
    }
  }
  return undefined
}

/**
 * Returns whether CoreSimulator lists the simulator as available before the
 * deadline. When it does not, prints what CoreSimulator lists.
 */
async function waitForSimulator(udid: string): Promise<boolean> {
  const started = Date.now()
  while (Date.now() - started < 60_000) {
    if ((await findSimulator(udid))?.device.isAvailable) {
      return true
    }
    await sleep(1000)
  }
  console.log(`[ios-simulator] simulator ${udid} is not available:`)
  console.log(JSON.stringify((await findSimulator(udid)) ?? 'not listed', null, 2))
  console.log(await runCommand('xcrun', ['simctl', 'list', 'runtimes']))
  return false
}

/**
 * Waits until the simulator is available, restarting CoreSimulator once.
 * Returns a new simulator when it stays unavailable: macOS can remove the
 * runtime of a simulator in the middle of a CI job.
 */
async function availableSimulator(udid: string): Promise<string> {
  if (await waitForSimulator(udid)) {
    return udid
  }
  console.log('[ios-simulator] restarting CoreSimulator')
  await restartCoreSimulator()
  if (await waitForSimulator(udid)) {
    return udid
  }
  console.log('[ios-simulator] creating a new simulator')
  return await createSimulator(`reflect-test-${Date.now()}`)
}

// The log daemon and the push daemon stay busy in every booted simulator.
const ALWAYS_BUSY = new Set(['diagnosticd', 'apsd'])

/**
 * Returns the CPU seconds that each simulator process has used, by PID.
 */
async function simulatorCpu(): Promise<Map<string, number>> {
  const cpu = new Map<string, number>()
  for (const line of (await runCommand('ps', ['-A', '-o', 'pid=,time=,comm='])).split('\n')) {
    const [pid = '', time = '', ...rest] = line.trim().split(/\s+/)
    const command = rest.join(' ')
    if (
      (command.includes('/CoreSimulator/') || command.includes('RuntimeRoot')) &&
      !ALWAYS_BUSY.has(basename(command))
    ) {
      // [[hours:]minutes:]seconds
      cpu.set(
        pid,
        time.split(':').reduce((total, part) => total * 60 + Number(part), 0),
      )
    }
  }
  return cpu
}

/**
 * Returns when the simulator's CPU use over the sample window drops below the
 * idle threshold, or at the deadline. Adapted from
 * https://github.com/apoorvdarshan/scowld/blob/3137e6ebbf61f35dfe34ba2330f653814d339619/scripts/ci/ios_simulator.py#L123-L162
 */
async function waitForIdle(): Promise<void> {
  const started = Date.now()
  const samples: { cpu: number; seconds: number }[] = []
  let previous = await simulatorCpu()
  let previousTime = started
  while (Date.now() - started < 600_000) {
    await sleep(15_000)
    const current = await simulatorCpu()
    const now = Date.now()
    let cpu = 0
    for (const [pid, seconds] of current) {
      cpu += seconds - (previous.get(pid) ?? 0)
    }
    samples.push({ cpu, seconds: (now - previousTime) / 1000 })
    if (samples.length > 12) {
      samples.shift()
    }
    previous = current
    previousTime = now
    const cores =
      samples.reduce((sum, sample) => sum + sample.cpu, 0) /
      samples.reduce((sum, sample) => sum + sample.seconds, 0)
    console.log(
      `[ios-simulator] ${Math.round((now - started) / 1000)} s: ${cores.toFixed(2)} cores`,
    )
    if (samples.length === 12 && cores < 0.5) {
      return
    }
  }
}

async function prepare(dir: string): Promise<void> {
  const udid = await slimSimulator(await createSimulator('reflect-test'))
  await waitForIdle()
  await runCommand('xcrun', ['simctl', 'shutdown', udid])
  mkdirSync(dir, { recursive: true })
  renameSync(join(DEVICES_DIR, udid), join(dir, udid))
}

async function boot(dir: string): Promise<void> {
  // simslim keeps its settings on the host, not in the device folder, so a
  // restored simulator needs it too.
  const udid = await slimSimulator(await restoreSimulator(dir))
  const envFile = process.env.GITHUB_ENV
  if (!envFile) {
    throw new Error('GITHUB_ENV is not set')
  }
  appendFileSync(envFile, `IOS_SIMULATOR_UDID=${udid}\n`)
}

if (import.meta.main) {
  const [command, dir] = process.argv.slice(2)
  if (command === 'prepare' && dir) {
    await prepare(dir)
  } else if (command === 'boot' && dir) {
    await boot(dir)
  } else {
    throw new Error('Usage: node scripts/ios-simulator.ts prepare|boot <dir>')
  }
}
