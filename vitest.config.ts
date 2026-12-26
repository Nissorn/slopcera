import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { configDefaults, defineConfig } from 'vitest/config';

// The Astro build writes the worker here. Run `astro build` before `vitest`.
const OUT = '.cloudflare/output/v1/workers/default';
const migrations = await readD1Migrations('./migrations');

const PROVIDER_KEYS = { GEMINI_API_KEY: 'test-gemini-key', OPENROUTER_API_KEY: 'test-openrouter-key' };

/** `demo` is the deployed demo: DEMO_MODE on and no provider key, so any model call would fail rather than leave the Worker. */
function worker(name: 'worker' | 'demo') {
  const demo = name === 'demo';
  return {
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
            // An empty value shadows the one in .dev.vars, and the Worker treats it as no key.
            ...(demo ? { DEMO_MODE: 'true', GEMINI_API_KEY: '', OPENROUTER_API_KEY: '' } : PROVIDER_KEYS),
          },
          workflows: { COMPILE_WF: { name: 'slopcera-compile', className: 'CompileWorkflow' } },
          // The adapter adds ASSETS at build time, so cloudflare.config.ts does not declare it.
          assets: { directory: `./${OUT}/assets`, binding: 'ASSETS' },
        },
      }),
    ],
    test: {
      name,
      include: demo ? ['test/demo/**/*.test.ts'] : ['test/**/*.test.ts'],
      exclude: demo ? configDefaults.exclude : [...configDefaults.exclude, 'test/demo/**'],
      setupFiles: ['./test/setup/apply.ts'],
    },
  };
}

export default defineConfig({ test: { projects: [worker('worker'), worker('demo')] } });
