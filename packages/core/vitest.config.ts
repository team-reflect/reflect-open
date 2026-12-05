import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    environment: 'node',
    fsModuleCache: true,
    isolate: false,
    include: ['src/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
  },
})
