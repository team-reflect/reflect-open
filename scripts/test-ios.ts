// Runs the tests of the iOS app in apps/ios in a new, slim simulator, so each
// run starts from an empty device. It prints the time of each step when the
// step ends. It reads the web app and the Rust core that `pnpm test:ios`
// builds first, and needs no node_modules.
//
//   pnpm test:ios
//
// In CI, IOS_SIMULATOR_SNAPSHOT is the folder of a simulator from
// `scripts/ios-simulator.ts prepare`, used instead of a new one.
//
// The result bundle and, after a failed test run, the log archive of the
// simulator go to apps/ios/build/test-ios.

import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createSimulator, restoreSimulator, runCommand, slimSimulator } from './ios-simulator.ts'

const ROOT_DIR = join(import.meta.dirname, '..')
const BUILD_DIR = join(ROOT_DIR, 'apps', 'ios', 'build')
const DERIVED_DATA_DIR = join(BUILD_DIR, 'DerivedData')
const OUTPUT_DIR = join(BUILD_DIR, 'test-ios')
const RESULT_BUNDLE = join(OUTPUT_DIR, 'Reflect.xcresult')
const LOG_ARCHIVE = join(OUTPUT_DIR, 'simulator.logarchive')

// How long the build runs alone before the simulator boots.
const BOOT_DELAY_MS = 15_000

const IN_GITHUB_ACTIONS = process.env.GITHUB_ACTIONS === 'true'
const SNAPSHOT_DIR = process.env.IOS_SIMULATOR_SNAPSHOT

async function run(command: string, args: string[]): Promise<void> {
  await runCommand(command, args, { inherit: true })
}

/**
 * Runs `body` and prints its time. A grouped step folds its output in the
 * GitHub Actions log; steps that run at the same time must not be grouped.
 */
async function step<T>(
  name: string,
  body: () => Promise<T>,
  { group = true }: { group?: boolean } = {},
): Promise<T> {
  const fold = group && IN_GITHUB_ACTIONS
  console.log(fold ? `::group::${name}` : `\n[test-ios] ${name}`)
  const start = Date.now()
  try {
    return await body()
  } finally {
    if (fold) {
      console.log('::endgroup::')
    }
    const seconds = (Date.now() - start) / 1000
    console.log(`[test-ios] ${name}: ${seconds.toFixed(1)}s`)
  }
}

async function main(): Promise<void> {
  process.chdir(ROOT_DIR)
  // xcodebuild and `log collect` refuse to write over an existing bundle.
  rmSync(OUTPUT_DIR, { recursive: true, force: true })
  mkdirSync(OUTPUT_DIR, { recursive: true })

  const projectArgs = [
    '-project',
    'apps/ios/Reflect.xcodeproj',
    '-scheme',
    'Reflect',
    '-derivedDataPath',
    DERIVED_DATA_DIR,
  ]

  let simulator = await step('Create the simulator', async () => {
    const udid = SNAPSHOT_DIR
      ? await restoreSimulator(SNAPSHOT_DIR)
      : await createSimulator(`reflect-test-${Date.now()}`)
    console.log(`[test-ios] simulator ${udid}`)
    return udid
  })

  const xcodebuildArgs = (udid: string) => [
    ...projectArgs,
    '-configuration',
    'Debug-Dev',
    '-destination',
    `platform=iOS Simulator,id=${udid}`,
  ]

  try {
    await step('Resolve the Swift packages', async () => {
      await run('xcodebuild', [
        '-resolvePackageDependencies',
        '-onlyUsePackageVersionsFromResolvedFile',
        ...projectArgs,
      ])
    })

    // xcodebuild waits for a booting simulator before it starts, so the boot
    // starts once the build runs. The Rust core is already built, so the build
    // is small enough to share the CPU with the boot. simslim keeps its
    // settings on the host, not in the device folder, so a restored simulator
    // needs it too.
    const buildDestination = xcodebuildArgs(simulator)
    const [booted] = await Promise.all([
      (async () => {
        await sleep(BOOT_DELAY_MS)
        return await step('Slim and boot the simulator', () => slimSimulator(simulator), {
          group: false,
        })
      })(),
      step('Build the app and the tests', async () => {
        await run('xcodebuild', [
          'build-for-testing',
          '-showBuildTimingSummary',
          ...buildDestination,
        ])
      }),
    ])
    simulator = booted

    await step('Launch Safari', async () => {
      await run('xcrun', ['simctl', 'launch', simulator, 'com.apple.mobilesafari'])
    })

    await step('Quit Safari', async () => {
      await run('xcrun', ['simctl', 'terminate', simulator, 'com.apple.mobilesafari'])
    })

    try {
      await step('Run the tests', async () => {
        await run('xcodebuild', [
          'test-without-building',
          ...xcodebuildArgs(simulator),
          '-resultBundlePath',
          RESULT_BUNDLE,
        ])
      })
    } catch (error) {
      // A failed collection leaves the test failure as the reported error.
      await step('Collect the log of the simulator', async () => {
        await runCommand(
          'xcrun',
          [
            'simctl',
            'spawn',
            simulator,
            'log',
            'collect',
            '--last',
            '30m',
            '--output',
            LOG_ARCHIVE,
          ],
          { inherit: true, check: false },
        )
      })
      throw error
    }
  } finally {
    // A CI runner is discarded after the job, with its simulators.
    if (!IN_GITHUB_ACTIONS) {
      // `shutdown` fails when the simulator never booted, which is fine.
      await step('Shut down the simulator', async () => {
        await runCommand('xcrun', ['simctl', 'shutdown', simulator], {
          inherit: true,
          check: false,
        })
      })

      await step('Delete the simulator', async () => {
        await run('xcrun', ['simctl', 'delete', simulator])
      })
    }

    console.log(`[test-ios] results: ${OUTPUT_DIR}`)
  }
}

await main()
