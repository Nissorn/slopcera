import { bindings, defineConfig } from 'cf/config';
import models from './config/models.json' with { type: 'json' };

// `cf d1 migrations apply <id> --local` needs a UUID, and the local simulator keys state by it.
// Placeholder until the production database exists: replace it with the id from `cf d1 create`.
const D1_ID = '3f2b6c1e-8a4d-4e5f-9b7a-1c2d3e4f5a6b';

export default defineConfig({
  worker: {
    name: 'slopcera',
    compatibilityDate: '2026-12-01',
    env: {
      DEMO_MODE: bindings.text('false'),
      MODEL_REGISTRY: bindings.json(models),
      DB: bindings.d1({ name: 'slopcera', id: D1_ID }),
    },
  },
});
