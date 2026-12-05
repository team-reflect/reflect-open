// The simulator of `pnpm test:ios`.
//
//   node scripts/ios-simulator.ts prepare <dir>
//
// CI only: creates a slim simulator, waits until the work of its first boot
// ends, shuts it down and moves it to <dir> for the cache.

import { mkdirSync, readdirSync, renameSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { exec } from './exec.ts'

const DEVICES_DIR = join(homedir(), 'Library', 'Developer', 'CoreSimulator', 'Devices')

export async function createSimulator(name: string): Promise<string> {
  const { stdout: udid } = await exec('xcrun', ['simctl', 'create', name, 'iPhone 17'], {
    stdout: 'pipe',
  })
  return udid
}

/**
 * Turns off the background services that the tests do not need, then boots the
 * simulator once. Returns the simulator that it booted, which is a new one when
 * the runtime of `udid` is gone.
 */
export async function slimSimulator(udid: string): Promise<string> {
  udid = await availableSimulator(udid)
  // The app listens to StoreKit transactions.
  await exec('simslim', ['on', udid, '--keep', 'com.apple.storekitd'], {
    env: { SIMSLIM_BOOT_TIMEOUT: '15m', SIMSLIM_SPAWN_TIMEOUT: '5m' },
  })
  await exec('xcrun', ['simctl', 'bootstatus', udid, '-b'], { stdout: 'pipe' })
  return udid
}

/**
 * Moves the simulator that `prepare` saved in `dir` back into the device set.
 */
export async function restoreSimulator(dir: string): Promise<string> {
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
  await exec('killall', ['-9', 'com.apple.CoreSimulator.CoreSimulatorService'], {
    throwOnError: false,
  })
}

interface SimctlDevice {
  udid: string
  name: string
  isAvailable: boolean
  availabilityError?: string
}

function isSimctlDevice(value: unknown): value is SimctlDevice {
  return (
    !!value &&
    typeof value === 'object' &&
    'udid' in value &&
    typeof value.udid === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'isAvailable' in value &&
    typeof value.isAvailable === 'boolean' &&
    (!('availabilityError' in value) || typeof value.availabilityError === 'string')
  )
}

/**
 * The output of `simctl list devices --json`: the devices of each runtime.
 */
export function assertSimctlList(
  value: unknown,
): asserts value is { devices: Record<string, SimctlDevice[]> } {
  if (!!value && typeof value === 'object' && 'devices' in value) {
    const devices: unknown = value['devices']
    if (
      !!devices &&
      typeof devices === 'object' &&
      Object.values(devices).every((list) => Array.isArray(list) && list.every(isSimctlDevice))
    ) {
      return
    }
  }
  throw new Error('Invalid `simctl list` JSON')
}

/**
 * Returns the entry of the simulator in `simctl list`, with its runtime.
 */
async function findSimulator(
  udid: string,
): Promise<{ runtime: string; device: SimctlDevice } | undefined> {
  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', '--json'], {
    stdout: 'pipe',
  })
  const list: unknown = JSON.parse(stdout)
  assertSimctlList(list)
  const { devices } = list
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
  await exec('xcrun', ['simctl', 'list', 'runtimes'])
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
  const { stdout } = await exec('ps', ['-A', '-o', 'pid=,time=,comm='], { stdout: 'pipe' })
  for (const line of stdout.split('\n')) {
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
  await exec('xcrun', ['simctl', 'shutdown', udid], { stdout: 'pipe' })
  mkdirSync(dir, { recursive: true })
  renameSync(join(DEVICES_DIR, udid), join(dir, udid))
}

if (import.meta.main) {
  const [command, dir] = process.argv.slice(2)
  if (command !== 'prepare' || !dir) {
    throw new Error('Usage: node scripts/ios-simulator.ts prepare <dir>')
  }
  await prepare(dir)
}
