import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    projects: [
      './apps/web/vitest.*.config.ts',
      './apps/extension/vitest.config.ts',
      './packages/*/vitest.config.ts',
    ],
  },
})
