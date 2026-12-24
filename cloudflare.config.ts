import { bindings, defineConfig } from 'cf/config';
import models from './config/models.json' with { type: 'json' };
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  worker: {
    name: 'slopcera',
    compatibilityDate: '2026-12-01',
    env: {
      DEMO_MODE: bindings.text('false'),
      MODEL_REGISTRY: bindings.json(models),
      DB: bindings.d1({ name: 'slopcera', id: pkg.config.d1 }),
      GOOGLE_CLIENT_ID: bindings.secret(),
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      GEMINI_API_KEY: bindings.secret(),
      OPENROUTER_API_KEY: bindings.secret(),
    },
  },
});
