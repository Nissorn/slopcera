import { z } from 'zod';
import { ModelRegistry } from '~/ai';

const RawEnv = z.object({
  DB: z.custom<D1Database>((v) => typeof v === 'object' && v !== null, 'DB binding is missing'),
  BUCKET: z.custom<R2Bucket>((v) => typeof v === 'object' && v !== null, 'BUCKET binding is missing'),
  DEMO_MODE: z.enum(['true', 'false']).default('false'),
  AI_GATEWAY_TOKEN: z.string().optional(),
  /** Cloudflare delivers JSON vars as objects and `.dev.vars` or dashboard text vars as strings. */
  MODEL_REGISTRY: z
    .union([z.string().transform((s) => JSON.parse(s) as unknown), z.record(z.string(), z.unknown())])
    .pipe(ModelRegistry),
});

export interface AppEnv {
  db: D1Database;
  bucket: R2Bucket;
  demoMode: boolean;
  /** Sent to AI Gateway only. New gateways always require one. */
  gatewayToken: string | null;
  registry: ModelRegistry;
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
    bucket: vars.BUCKET,
    demoMode: vars.DEMO_MODE === 'true',
    gatewayToken: vars.AI_GATEWAY_TOKEN || null,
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
