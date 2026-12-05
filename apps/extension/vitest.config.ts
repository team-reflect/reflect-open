import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
  },
})
