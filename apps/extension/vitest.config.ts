import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    name: { label: 'extension', color: 'magenta' },
    setupFiles: ['./vitest.setup.ts'],
  },
})
