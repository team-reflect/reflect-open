// Uploads what `pnpm build:ipa` made: the IPA to TestFlight, then the dSYMs to
// Sentry. See docs/distribution.md.
//
//   pnpm upload:testflight

import { join } from 'node:path'
import { exec } from 'tinyexec'
import { INHERIT, resolveApiKey } from '../../../scripts/release.ts'
import { runWithTempDir } from '../../../scripts/utils.ts'
import { ARCHIVE_PATH, IOS_DIR, IPA_PATH } from './helpers.ts'

async function main(): Promise<void> {
  await runWithTempDir(async (tempDir) => {
    const apiKey = resolveApiKey(tempDir)
    if (!apiKey) {
      throw new Error('the App Store Connect API key is not set')
    }

    const { keyId, issuer, keyPath } = apiKey
    const credentials = ['--api-key', keyId, '--api-issuer', issuer, '--p8-file-path', keyPath]
    // --wait blocks until App Store Connect has processed the build.
    const upload = ['--upload-package', IPA_PATH, '--show-progress', '--wait']
    await exec('xcrun', ['altool', ...upload, ...credentials, '--output-format', 'json'], {
      throwOnError: true,
      nodeOptions: { env: { APPLE_API_KEY_PATH: keyPath }, stdio: 'inherit' },
    })

    // The build is on TestFlight. Symbols are a nice-to-have on top: Sentry's
    // processing queue can stall past the wait, and the dSYMs stay in the
    // workflow's xcarchive artifact either way.
    const sentryCli = join(IOS_DIR, 'node_modules', '.bin', 'sentry-cli')
    const project = ['--org', 'reflect-64', '--project', 'reflect-open']
    const dsyms = ['--type', 'dsym', '--no-sources', '--wait-for', '60', ARCHIVE_PATH]
    try {
      await exec(sentryCli, ['debug-files', 'upload', ...project, ...dsyms], INHERIT)
    } catch (error) {
      console.warn(`::warning::Sentry dSYM upload failed; the build is on TestFlight: ${error}`)
    }
  })
}

await main()
