import { z } from 'zod';
import { MODEL_STEPS, ModelStep } from '~/domain';

export const AdapterName = z.enum(['compat', 'gemini-native', 'decisions']);
export type AdapterName = z.infer<typeof AdapterName>;

export const ProviderConfig = z.object({
  gatewayProvider: z.string().min(1),
  adapter: AdapterName,
  keySecret: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export const StepRoute = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  onRateLimit: z.enum(['fallback', 'fail']),
  /** Another model on the same provider to try on a rate limit, instead of the `fallback` step. */
  fallbackModel: z.string().min(1).optional(),
  temperature: z.number().min(0).max(2).default(0),
});
export type StepRoute = z.infer<typeof StepRoute>;

export const ModelRegistry = z
  .object({
    gateway: z.object({
      baseUrl: z.url(),
      accountId: z.string().min(1),
      gatewayId: z.string().min(1),
    }),
    providers: z.record(z.string(), ProviderConfig),
    steps: z.record(ModelStep, StepRoute),
    limits: z.object({
      repairAttempts: z.number().int().min(0).max(5),
      explainerDailyCap: z.number().int().positive(),
      explainerPerUserPerMinute: z.number().int().positive(),
      compilesPerCreatorPerDay: z.number().int().positive(),
      openFlagsPerLearner: z.number().int().positive(),
      recompilesPerCreatorPerDay: z.number().int().positive(),
      judgeRequestsPerCreatorPerDay: z.number().int().positive(),
    }),
  })
  .superRefine((r, ctx) => {
    for (const step of MODEL_STEPS) {
      if (!(r.steps[step].provider in r.providers)) {
        ctx.addIssue({ code: 'custom', path: ['steps', step, 'provider'], message: `unknown provider ${r.steps[step].provider}` });
      }
    }
    for (const step of MODEL_STEPS) {
      const route = r.steps[step];
      if (r.providers[route.provider]?.adapter === 'decisions' && route.onRateLimit === 'fallback' && !route.fallbackModel) {
        ctx.addIssue({ code: 'custom', path: ['steps', step, 'onRateLimit'], message: 'a Decisions step cannot fall back to the chat fallback step: set fallbackModel to another Decisions model' });
      }
      if (route.fallbackModel && route.onRateLimit !== 'fallback') {
        ctx.addIssue({ code: 'custom', path: ['steps', step, 'fallbackModel'], message: 'fallbackModel is used only when onRateLimit is "fallback"' });
      }
    }
    if (r.steps.fallback.onRateLimit !== 'fail') {
      ctx.addIssue({ code: 'custom', path: ['steps', 'fallback', 'onRateLimit'], message: 'the fallback step must not fall back again' });
    }
  });
export type ModelRegistry = z.infer<typeof ModelRegistry>;

export interface ResolvedRoute {
  step: ModelStep;
  modelRef: string;
  model: string;
  url: string;
  uploadUrl: string | null;
  adapter: AdapterName;
  keySecret: string;
  temperature: number;
  fallback: ResolvedRoute | null;
}

const ROUTE_URL: Record<AdapterName, (gateway: string, provider: string, model: string) => string> = {
  compat: (gateway) => `${gateway}/compat/chat/completions`,
  'gemini-native': (gateway, provider, model) => `${gateway}/${provider}/v1beta/models/${model}:generateContent`,
  decisions: (gateway, provider) => `${gateway}/${provider}/v1beta/decisions`,
};

const UPLOAD_URL: Partial<Record<AdapterName, (gateway: string, provider: string) => string>> = {
  'gemini-native': (gateway, provider) => `${gateway}/${provider}/upload/v1beta/files`,
};

export function resolveRoute(registry: ModelRegistry, step: ModelStep): ResolvedRoute {
  return resolveModel(registry, step, registry.steps[step]);
}

function resolveModel(registry: ModelRegistry, step: ModelStep, route: StepRoute): ResolvedRoute {
  const provider = registry.providers[route.provider]!;
  const { baseUrl, accountId, gatewayId } = registry.gateway;
  const gateway = `${baseUrl}/${accountId}/${gatewayId}`;
  const model = `${provider.gatewayProvider}/${route.model}`;
  return {
    step,
    modelRef: model,
    model: route.model,
    url: ROUTE_URL[provider.adapter](gateway, provider.gatewayProvider, route.model),
    uploadUrl: UPLOAD_URL[provider.adapter]?.(gateway, provider.gatewayProvider) ?? null,
    adapter: provider.adapter,
    keySecret: provider.keySecret,
    temperature: route.temperature,
    fallback:
      route.onRateLimit !== 'fallback' || step === 'fallback'
        ? null
        : route.fallbackModel
          ? resolveModel(registry, step, { ...route, model: route.fallbackModel, onRateLimit: 'fail', fallbackModel: undefined })
          : resolveRoute(registry, 'fallback'),
  };
}
