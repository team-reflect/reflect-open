import { mergeConfig, type ViteUserConfig } from 'vitest/config'

export function defineVitestConfig(config: ViteUserConfig): ViteUserConfig {
  return mergeConfig(
    { test: { retry: process.env.CI ? 3 : 0, slowTestThreshold: 10_000 } } satisfies ViteUserConfig,
    config,
  )
}
