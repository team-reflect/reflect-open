import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    name: { label: 'core', color: 'magenta' },
    environment: 'node',
    fsModuleCache: true,
    isolate: false,
    include: ['src/**/*.test.ts'],
    setupFiles: ['./vitest.setup.ts'],
    restoreMocks: true,
    sequence: { groupOrder: 200 },
  },
})
