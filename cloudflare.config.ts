import { bindings, defineConfig, exports } from 'cf/config';
import * as entrypoint from './src/worker' with { type: 'cf-worker' };
import models from './config/models.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  worker: {
    name: 'slopcera',
    compatibilityDate: '2026-12-01',
    entrypoint,
    exports: { CompileWorkflow: exports.workflow({ name: 'slopcera-compile' }) },
    env: {
      DEMO_MODE: bindings.text('false'),
      MODEL_REGISTRY: bindings.json(models),
      DB: bindings.d1({ name: 'slopcera', id: pkg.config.d1 }),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      BUCKET: bindings.r2({ name: 'slopcera-sources' }),
      GEMINI_API_KEY: bindings.secret(),
      OPENROUTER_API_KEY: bindings.secret(),
    },
  },
});
