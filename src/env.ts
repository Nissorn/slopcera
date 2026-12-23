import { z } from 'zod';
import { ModelRegistry } from '~/ai';

/**
 * Boundary: the raw Worker env is parsed once per isolate. Inside the app, code receives AppEnv
 * and never reads `env.*` strings. A bad MODEL_REGISTRY fails with a Zod error naming the path.
 *
 * Pages that need only D1 read `env.DB` from 'cloudflare:workers' directly. This file is for
 * code that needs the registry, DEMO_MODE, or provider secrets.
 */
const RawEnv = z.object({
  DB: z.custom<D1Database>((v) => typeof v === 'object' && v !== null, 'DB binding is missing'),
  DEMO_MODE: z.enum(['true', 'false']).default('false'),
  /** A JSON var from cloudflare.config.ts arrives as an object; from `.dev.vars` or a dashboard text var, as a string. */
  MODEL_REGISTRY: z
    .union([z.string().transform((s) => JSON.parse(s) as unknown), z.record(z.string(), z.unknown())])
    .pipe(ModelRegistry),
});

export interface AppEnv {
  db: D1Database;
  demoMode: boolean;
  registry: ModelRegistry;
  /** Reads a provider key by the secret NAME the registry gives. Throws if unset. */
  secret(name: string): string;
}

const parsed = new WeakMap<object, AppEnv>();

export function appEnv(raw: unknown): AppEnv {
  if (typeof raw !== 'object' || raw === null) throw new Error('Worker env is missing');
  const hit = parsed.get(raw);
  if (hit) return hit;
  const vars = RawEnv.parse(raw);
  const secrets = raw as Record<string, unknown>;
  const app: AppEnv = {
    db: vars.DB,
    demoMode: vars.DEMO_MODE === 'true',
    registry: vars.MODEL_REGISTRY,
    secret(name) {
      const value = secrets[name];
      if (typeof value !== 'string' || value === '') throw new Error(`secret ${name} is not set`);
      return value;
    },
  };
  parsed.set(raw, app);
  return app;
}
