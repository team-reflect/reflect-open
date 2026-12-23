import { defineVitestConfig } from '@reflect/vitest-config'

export default defineVitestConfig({
  test: {
    name: { label: 'index-wasm', color: 'magenta' },
    environment: 'node',
    globalSetup: ['@reflect/vitest-config/build-index-wasm'],
  },
})
