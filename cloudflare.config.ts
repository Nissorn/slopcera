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
      // A text binding is fixed when the Worker is built. `.dev.vars` and the process environment cannot change it, because
      // only secrets read them. Build with `DEMO_MODE=true` for the offline demo (`npm run demo:build`).
      DEMO_MODE: bindings.text(process.env.DEMO_MODE === 'true' ? 'true' : 'false'),
      MODEL_REGISTRY: bindings.json(models),
      DB: bindings.d1({ name: 'slopcera', id: pkg.config.d1 }),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      BUCKET: bindings.r2({ name: 'slopcera-sources' }),
      GEMINI_API_KEY: bindings.secret(),
      OPENROUTER_API_KEY: bindings.secret(),
      AI_GATEWAY_TOKEN: bindings.secret(),
    },
  },
});
