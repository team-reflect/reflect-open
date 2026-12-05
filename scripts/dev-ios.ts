// Runs the iOS app in apps/ios in a simulator with the web app from the Vite
// dev server, so changes to the web app reload in place.
//
//   pnpm dev:ios
//   pnpm dev:ios --device "iPhone 17 Pro"
//
// The simulator is "iPhone 17" unless `--device` names another one.
//
// It starts the dev server, boots the simulator, builds the Debug-Dev app,
// installs it and launches it with `REFLECT_DEV_URL`. A change to Swift or
// Rust code needs a new run.
//
// The build goes to a directory in the system's temporary directory, which
// macOS removes after some days without access.

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { exec } from './exec.ts'

const ROOT_DIR = join(import.meta.dirname, '..')
const DERIVED_DATA_DIR = join(tmpdir(), 'reflect-dev-ios', 'DerivedData')
const APP_PATH = join(
  DERIVED_DATA_DIR,
  'Build',
  'Products',
  'Debug-Dev-iphonesimulator',
  'Reflect.app',
)
const BUNDLE_ID = 'app.reflect.ios.dev'
const DEV_URL = 'http://localhost:1420'

async function isServing(): Promise<boolean> {
  try {
    const response = await fetch(DEV_URL, { signal: AbortSignal.timeout(1_000) })
    return response.ok
  } catch {
    return false
  }
}

async function waitForServer(): Promise<void> {
  while (!(await isServing())) {
    await sleep(500)
  }
}

/**
 * Starts the iOS dev server. The returned promise rejects when the server
 * exits, for example when another server holds port 1420.
 */
function startDevServer(): Promise<never> {
  const server = spawn('pnpm', ['--filter', '@reflect/ios', 'dev:web'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  })
  process.on('exit', () => server.kill())
  return (async () => {
    await once(server, 'close')
    throw new Error(`the dev server exited; check that no other server uses ${DEV_URL}`)
  })()
}

interface SimctlDevice {
  udid: string
  name: string
  state: string
}

function isSimctlDevice(value: unknown): value is SimctlDevice {
  return (
    typeof value === 'object' &&
    value !== null &&
    'udid' in value &&
    typeof value.udid === 'string' &&
    'name' in value &&
    typeof value.name === 'string' &&
    'state' in value &&
    typeof value.state === 'string'
  )
}

function isSimctlDeviceRecord(value: unknown): value is Record<string, SimctlDevice[]> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((devices) => Array.isArray(devices) && devices.every(isSimctlDevice))
  )
}

/**
 * Returns the UDID of the simulator named `deviceName`: the booted one, else
 * the one on the newest runtime.
 */
async function findSimulator(deviceName: string): Promise<string> {
  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', 'available', '--json'], {
    stdout: 'pipe',
  })
  const list: unknown = JSON.parse(stdout)
  const devices =
    typeof list === 'object' && list !== null && 'devices' in list ? list.devices : null
  if (!isSimctlDeviceRecord(devices)) {
    throw new TypeError('`simctl list devices --json` printed an unknown device list')
  }
  const available = Object.entries(devices)
    .sort(([runtimeA], [runtimeB]) => runtimeB.localeCompare(runtimeA, 'en', { numeric: true }))
    .flatMap(([, runtimeDevices]) => runtimeDevices)
  if (available.length === 0) {
    throw new Error('this Mac has no available simulators; add a simulator runtime in Xcode')
  }
  const matches = available.filter((device) => device.name === deviceName)
  const device = matches.find((match) => match.state === 'Booted') ?? matches[0]
  if (!device) {
    const names = [...new Set(available.map((simulator) => simulator.name))].sort()
    throw new Error(
      `no available simulator named "${deviceName}"; the available simulators are:\n` +
        names.map((name) => `  ${name}`).join('\n'),
    )
  }
  return device.udid
}

/**
 * Shows the window of the simulator. The simulator runs without it.
 */
async function openSimulatorWindow(simulator: string): Promise<void> {
  // Device Hub replaces Simulator.app in Xcode 27. It opens the window of a
  // device for this URL; `open` fails where no app handles the scheme.
  const { ok: openedInDeviceHub } = await exec('open', [`devices://device/open?id=${simulator}`], {
    throwOnError: false,
  })
  if (openedInDeviceHub) {
    return
  }
  const { ok: openedInSimulatorApp } = await exec(
    'open',
    ['-b', 'com.apple.iphonesimulator', '--args', '-CurrentDeviceUDID', simulator],
    { throwOnError: false },
  )
  if (!openedInSimulatorApp) {
    console.log('[dev-ios] found no app that shows the simulator; it runs without a window')
  }
}

async function buildAndLaunch(simulator: string, deviceName: string): Promise<void> {
  console.log(`[dev-ios] booting ${deviceName} (${simulator})`)
  await exec('xcrun', ['simctl', 'bootstatus', simulator, '-b'])
  await openSimulatorWindow(simulator)

  // The app bundles apps/ios/Web (a link to apps/web/dist/ios). The build
  // needs the folder, but this run loads the dev server.
  mkdirSync(join(ROOT_DIR, 'apps', 'web', 'dist', 'ios'), { recursive: true })

  console.log('[dev-ios] building the app')
  await exec('xcodebuild', [
    '-project',
    'apps/ios/Reflect.xcodeproj',
    '-scheme',
    'Reflect',
    '-configuration',
    'Debug-Dev',
    '-destination',
    `platform=iOS Simulator,id=${simulator}`,
    '-derivedDataPath',
    DERIVED_DATA_DIR,
    'build',
  ])

  await exec('xcrun', ['simctl', 'install', simulator, APP_PATH])
  await waitForServer()
  // simctl passes each `SIMCTL_CHILD_*` variable to the app without the prefix.
  await exec('xcrun', ['simctl', 'launch', '--terminate-running-process', simulator, BUNDLE_ID], {
    env: { SIMCTL_CHILD_REFLECT_DEV_URL: DEV_URL },
  })
  console.log(`[dev-ios] the app loads ${DEV_URL}; press Ctrl-C to stop`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { device: { type: 'string', default: 'iPhone 17' } },
  })
  const simulator = await findSimulator(values.device)
  // Always a server of its own: a server on port 1420 that this script did not
  // start can serve the desktop build.
  console.log('[dev-ios] starting the dev server')
  const serverExit = startDevServer()
  await Promise.race([buildAndLaunch(simulator, values.device), serverExit])
  await serverExit
}

await main()
