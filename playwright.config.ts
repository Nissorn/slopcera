import { defineConfig } from '@playwright/test';
import { E2E } from './test/e2e/env';

// The demo script in a real browser against the built Worker. `npm run test:e2e` builds first. The Worker and its
// database are started by the global setup, which has to reset the database before the Worker opens it.
export default defineConfig({
  testDir: './test/e2e',
  testMatch: '*.spec.ts',
  globalSetup: './test/e2e/global-setup.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: '.generated/e2e/results',
  use: {
    baseURL: E2E.baseURL,
    viewport: { width: 1440, height: 900 },
    // docs/design.md: with reduced motion every animation shows its end state, so screenshots do not catch a check mid-tick.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
});
