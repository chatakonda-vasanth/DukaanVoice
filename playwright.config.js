import { defineConfig, devices } from '@playwright/test'

/**
 * End-to-end tests run in a real Chromium against the Vite dev server.
 *
 * The browser is launched with Android-like fake media devices so the
 * microphone path (beep → level meter → recognition) runs end to end;
 * `e2e/mocks.js` replaces SpeechRecognition, speechSynthesis and AudioContext
 * with deterministic fakes so no real audio is needed.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
    permissions: ['microphone'],
    launchOptions: {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Pixel 7'] },
    },
  ],
  // Use a dedicated port so a dev server already running on 3000 is untouched.
  webServer: {
    command: 'npm run dev -- --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
