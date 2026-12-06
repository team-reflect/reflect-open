import tailwindcss from '@tailwindcss/vite'
import { playwright } from '@vitest/browser-playwright'
import { playwrightCommands } from 'vitest-browser-commands'
import { defineDesktopProject } from './vitest.shared.ts'

const browserName = process.env.REFLECT_TEST_BROWSER === 'webkit' ? 'webkit' : 'chromium'

if (process.env.CI) {
  console.log('Running in CI mode with browser:', browserName)
}

export default defineDesktopProject({
  plugins: [tailwindcss(), playwrightCommands()],
  test: {
    name: { label: 'web-browser', color: 'cyan' },
    include: ['src/**/*.test.tsx'],
    sequence: { groupOrder: browserName === 'chromium' ? 300 : 100 },
    setupFiles: ['./src/test-utils/setup-console.ts', './src/test-utils/setup-browser.ts'],
    maxConcurrency: 1,
    browser: {
      enabled: true,
      // Vitest 5 defaults locators.exact to true; keep v4 substring matching.
      locators: { exact: false },
      viewport: { width: 900, height: 600 },
      trace: { mode: 'on-all-retries', tracesDir: '.vitest/playwright-traces' },
      provider: playwright({
        contextOptions: {
          reducedMotion: 'reduce',
          hasTouch: true,
          ...(browserName === 'chromium'
            ? { permissions: ['clipboard-read', 'clipboard-write'] }
            : {}),
        },
      }),
      headless: !process.env.DEBUG,
      instances: [{ browser: browserName }],
    },
  },
})
