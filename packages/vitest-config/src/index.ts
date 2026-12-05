import { mergeConfig, type ViteUserConfig } from 'vitest/config'

/**
 * Returns the Vitest config of one package, with the options that every
 * package shares.
 */
export function defineVitestConfig(config: ViteUserConfig): ViteUserConfig {
  const shared: ViteUserConfig = {
    test: {
      retry: process.env.CI ? 3 : 0,
      slowTestThreshold: 10_000,
      // `pnpm test <filter>` passes the filter to every package.
      passWithNoTests: true,
    },
  }
  return mergeConfig(shared, config)
}
