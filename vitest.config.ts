import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The Astro build writes the worker here. Run `astro build` before `vitest`.
const OUT = '.cloudflare/output/v1/workers/default';
const migrations = await readD1Migrations('./migrations');

export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    cloudflareTest({
      config: true,
      main: `./${OUT}/bundle/entry.mjs`,
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: migrations,
          GOOGLE_CLIENT_ID: 'test-google-client-id',
          GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
          GEMINI_API_KEY: 'test-gemini-key',
          OPENROUTER_API_KEY: 'test-openrouter-key',
        },
        workflows: { COMPILE_WF: { name: 'slopcera-compile', className: 'CompileWorkflow' } },
        // The adapter adds ASSETS at build time, so cloudflare.config.ts does not declare it.
        assets: { directory: `./${OUT}/assets`, binding: 'ASSETS' },
      },
    }),
  ],
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup/apply.ts'],
  },
});
