import { randomBytes } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'

const PORT = 3311

export default defineConfig({
  testDir: 'tests/e2e',
  // panduan.spec.ts hanya membuat gambar layar untuk docs/panduan (PANDUAN=1).
  testIgnore: process.env.PANDUAN ? [] : ['**/panduan.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'retain-on-failure',
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
  },
  projects: [
    {
      name: 'hp-360',
      use: {
        ...devices['Pixel 5'],
        browserName: 'chromium',
        viewport: { width: 360, height: 740 },
      },
    },
  ],
  webServer: {
    command: 'node tests/e2e/serve.ts',
    url: `http://127.0.0.1:${PORT}/readyz`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'test',
      PORT: String(PORT),
      PUBLIC_ORIGIN: `http://127.0.0.1:${PORT}`,
      // Dibuat acak setiap kali tes jalan; tidak pernah ada secret tetap di repo.
      APP_SECRET: randomBytes(32).toString('hex'),
      E2E_DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://kos:kos@127.0.0.1:55432/kos_e2e',
    },
  },
})
