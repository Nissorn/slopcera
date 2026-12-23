import { z } from 'zod';
import { MODEL_STEPS, ModelStep } from '~/domain';

/**
 * The model registry. Its VALUE lives only in configuration: config/models.json, which
 * cloudflare.config.ts passes to the Worker as the JSON var MODEL_REGISTRY, so a dashboard edit or a
 * test binding can override it without a code change. No model ID, provider URL, or limit appears in src/.
 * scripts/check-model-ids.ts reads the IDs out of config/models.json and fails CI if any occurs in src/,
 * so the rule is derived from the config instead of a hand-kept deny list.
 *
 * Upgrading a step to a paid model = edit `steps.<step>`, maybe add a provider entry.
 * A provider with a non-OpenAI wire format = add one adapter in client.ts's ADAPTERS map.
 */

/** Adapters are code; which one a provider uses is config. */
export const AdapterName = z.enum(['compat', 'gemini-native']);
export type AdapterName = z.infer<typeof AdapterName>;

export const ProviderConfig = z.object({
  /** AI Gateway provider path segment, e.g. "google-ai-studio", "openrouter". */
  gatewayProvider: z.string().min(1),
  adapter: AdapterName,
  /** NAME of the Worker secret holding the key. The key itself is never config. */
  keySecret: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export const StepRoute = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  /** On HTTP 429: retry once on the `fallback` step's route, or give up. */
  onRateLimit: z.enum(['fallback', 'fail']),
  temperature: z.number().min(0).max(2).default(0),
});
export type StepRoute = z.infer<typeof StepRoute>;

export const ModelRegistry = z
  .object({
    gateway: z.object({
      /** https://gateway.ai.cloudflare.com/v1 in prod; the fake gateway's origin in tests. */
      baseUrl: z.url(),
      accountId: z.string().min(1),
      gatewayId: z.string().min(1),
    }),
    providers: z.record(z.string(), ProviderConfig),
    /** Exhaustive over MODEL_STEPS: a config missing a step fails to parse at startup. */
    steps: z.record(ModelStep, StepRoute),
    limits: z.object({
      repairAttempts: z.number().int().min(0).max(5),
      explainerDailyCap: z.number().int().positive(),
      explainerPerUserPerMinute: z.number().int().positive(),
      compilesPerCreatorPerDay: z.number().int().positive(),
    }),
  })
  .superRefine((r, ctx) => {
    for (const step of MODEL_STEPS) {
      if (!(r.steps[step].provider in r.providers)) {
        ctx.addIssue({ code: 'custom', path: ['steps', step, 'provider'], message: `unknown provider ${r.steps[step].provider}` });
      }
    }
    if (r.steps.fallback.onRateLimit !== 'fail') {
      ctx.addIssue({ code: 'custom', path: ['steps', 'fallback', 'onRateLimit'], message: 'the fallback step must not fall back again' });
    }
  });
export type ModelRegistry = z.infer<typeof ModelRegistry>;

/** Everything the client needs to send one request for a step. */
export interface ResolvedRoute {
  step: ModelStep;
  /** "gatewayProvider/model", the form AI Gateway's compat endpoint takes. Recorded in ai_cache.model and compile_job.models_json. */
  modelRef: string;
  /** The bare model ID from configuration. */
  model: string;
  url: string;
  adapter: AdapterName;
  keySecret: string;
  temperature: number;
  fallback: ResolvedRoute | null;
}

/** Pure. Total over ModelStep because the schema is exhaustive. */
export function resolveRoute(registry: ModelRegistry, step: ModelStep): ResolvedRoute {
  const route = registry.steps[step];
  const provider = registry.providers[route.provider]!;
  const { baseUrl, accountId, gatewayId } = registry.gateway;
  const gateway = `${baseUrl}/${accountId}/${gatewayId}`;
  const model = `${provider.gatewayProvider}/${route.model}`;
  return {
    step,
    modelRef: model,
    model: route.model,
    url:
      provider.adapter === 'compat'
        ? `${gateway}/compat/chat/completions`
        : `${gateway}/${provider.gatewayProvider}/v1beta/models/${route.model}:generateContent`,
    adapter: provider.adapter,
    keySecret: provider.keySecret,
    temperature: route.temperature,
    fallback: route.onRateLimit === 'fallback' && step !== 'fallback' ? resolveRoute(registry, 'fallback') : null,
  };
}
