import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The Astro build writes the worker here. Run `astro build` before `vitest`.
const OUT = '.cloudflare/output/v1/workers/default';
const migrations = await readD1Migrations('./migrations');

const project = (name: string, test: { include: string[]; exclude?: string[] }, bindings: Record<string, unknown>) => ({
  extends: true as const,
  plugins: [
    cloudflareTest({
      config: true,
      main: `./${OUT}/bundle/entry.mjs`,
      miniflare: {
        bindings: { TEST_MIGRATIONS: migrations, GOOGLE_CLIENT_ID: 'test-google-client-id', GOOGLE_CLIENT_SECRET: 'test-google-client-secret', ...bindings },
        workflows: { COMPILE_WF: { name: 'slopcera-compile', className: 'CompileWorkflow' } },
        // An empty database for testing a migration against rows written before it.
        d1Databases: { PRE_0005: 'pre-0005' },
        // The adapter adds ASSETS at build time, so cloudflare.config.ts does not declare it.
        assets: { directory: `./${OUT}/assets`, binding: 'ASSETS' },
      },
    }),
  ],
  test: { name, ...test, setupFiles: ['./test/setup/apply.ts'] },
});

export default defineConfig({
  resolve: { alias: { '~': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    projects: [
      project('worker', { include: ['test/**/*.test.ts'], exclude: ['test/demo/**', 'test/tool/**', '**/node_modules/**'] }, { GEMINI_API_KEY: 'test-gemini-key', OPENROUTER_API_KEY: 'test-openrouter-key' }),
      // The demo runs with the provider keys removed. An empty secret reads as unset, so a model call fails instead of reaching a fake.
      // Runs the built course tool with plain Node, the way a person who downloaded it does. Needs `npm run build:agent` first.
      { test: { name: 'tool', include: ['test/tool/**/*.test.ts'], environment: 'node', testTimeout: 60_000 } },
      project('demo', { include: ['test/demo/**/*.test.ts'] }, { DEMO_MODE: 'true', GEMINI_API_KEY: '', OPENROUTER_API_KEY: '' }),
    ],
  },
});
