import { defineConfig } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;

export default defineConfig({
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    headless: true,
    // Entrance animations fade content in; axe measuring mid-fade reports false contrast
    // failures. The app's prefers-reduced-motion rules make content render at full opacity.
    reducedMotion: 'reduce',
    trace: 'on-first-retry',
    launchOptions: {
      executablePath,
      args: ['--no-sandbox'],
    },
  },
  projects: [
    {
      name: 'a11y',
      testDir: './tests/a11y',
    },
    {
      name: 'e2e',
      testDir: './e2e',
    },
  ],
  webServer: {
    command: 'PORT=4173 DATABASE_PATH=:memory: npx tsx server.ts',
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
