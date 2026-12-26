import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ModelRegistry, resolveRoute } from '~/ai';
import { MODEL_STEPS } from '~/domain';
import { appEnv } from '~/env';

const registry = appEnv(env).registry;
const withSteps = (edit: (r: any) => void) => {
  const copy = structuredClone(registry);
  edit(copy);
  return ModelRegistry.safeParse(copy);
};

describe('model registry', () => {
  it('maps every step named in the spec to a route from configuration', () => {
    expect([...MODEL_STEPS]).toEqual(['ocr', 'outline', 'lesson', 'quiz', 'judge', 'explainer', 'fallback']);
    for (const step of MODEL_STEPS) {
      const route = resolveRoute(registry, step);
      expect(route.model, step).toBe(registry.steps[step].model);
      expect(route.modelRef, step).toContain(route.model);
    }
  });

  it('chains a rate-limited step to the fallback route, and the fallback to nothing', () => {
    expect(resolveRoute(registry, 'lesson').fallback?.step).toBe('fallback');
    expect(resolveRoute(registry, 'fallback').fallback).toBeNull();
  });

  it('falls the judge back to the fallbackModel on the same Decisions provider, and that model to nothing', () => {
    const judge = resolveRoute(registry, 'judge');
    const backup = registry.steps.judge.fallbackModel!;
    expect(backup).not.toBe(registry.steps.judge.model);
    expect(judge.fallback).toMatchObject({ step: 'judge', adapter: 'decisions', url: judge.url, model: backup, modelRef: `google-ai-studio/${backup}`, keySecret: judge.keySecret });
    expect(judge.fallback!.fallback).toBeNull();
  });

  it('is upgraded by editing one step in configuration', () => {
    const upgraded = structuredClone(registry);
    upgraded.steps.judge.model = 'paid-judge-model';
    upgraded.providers.paid = { gatewayProvider: 'anthropic', adapter: 'compat', keySecret: 'ANTHROPIC_API_KEY' };
    upgraded.steps.judge.provider = 'paid';
    expect(resolveRoute(ModelRegistry.parse(upgraded), 'judge')).toMatchObject({ modelRef: 'anthropic/paid-judge-model', keySecret: 'ANTHROPIC_API_KEY' });
  });

  it('rejects a registry missing a step, naming it', () => {
    const r = withSteps((c) => delete c.steps.judge);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.'))).toContain('steps.judge');
  });

  it('sends the judge to the Decisions endpoint with the model in the body, not the URL', () => {
    expect(registry.providers[registry.steps.judge.provider]!.adapter).toBe('decisions');
    const route = resolveRoute(registry, 'judge');
    expect(route.url).toBe(`${registry.gateway.baseUrl}/${registry.gateway.accountId}/${registry.gateway.gatewayId}/google-ai-studio/v1beta/decisions`);
    expect(route.adapter).toBe('decisions');
  });

  it('rejects a Decisions step that would fall back to the chat fallback step', () => {
    const r = withSteps((c) => delete c.steps.judge.fallbackModel);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.'))).toContain('steps.judge.onRateLimit');
  });

  it('rejects a fallbackModel on a step that does not fall back', () => {
    const r = withSteps((c) => (c.steps.judge.onRateLimit = 'fail'));
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join('.'))).toContain('steps.judge.fallbackModel');
  });

  it('rejects an unknown provider and a fallback that falls back', () => {
    expect(withSteps((c) => (c.steps.quiz.provider = 'nowhere')).success).toBe(false);
    expect(withSteps((c) => (c.steps.fallback.onRateLimit = 'fallback')).success).toBe(false);
  });
});

describe('appEnv', () => {
  it('reads DEMO_MODE and the registry from the Worker env', () => {
    expect(appEnv(env).demoMode).toBe(false);
    expect(appEnv({ ...env, DEMO_MODE: 'true' }).demoMode).toBe(true);
  });

  it('accepts the registry as a JSON string, as a dashboard text var arrives', () => {
    expect(appEnv({ ...env, MODEL_REGISTRY: JSON.stringify(registry) }).registry).toEqual(registry);
  });

  it('fails with the path of a bad registry value', () => {
    const bad = structuredClone(registry) as any;
    bad.limits.repairAttempts = 99;
    expect(() => appEnv({ ...env, MODEL_REGISTRY: bad })).toThrow(/repairAttempts/);
  });
});
