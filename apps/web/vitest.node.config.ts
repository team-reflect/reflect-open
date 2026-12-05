import { defineDesktopProject } from './vitest.shared.ts'

export default defineDesktopProject({
  test: {
    environment: 'node',
    fsModuleCache: true,
    isolate: false,
    include: ['src/**/*.test.ts'],
  },
})
