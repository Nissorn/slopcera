import type { WorkflowStep, WorkflowStepConfig } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import type { AiClient } from '~/ai';
import type { CallRecord } from '~/domain';
import { pauseCompileJob, recordCompileCall, resumeCompileJob } from '~/store';

/** What one model attempt can end in. `AiOutcome<T>` fits it. */
export type Attempt<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'rate-limited' }
  | { kind: 'invalid'; issues: readonly string[] }
  | { kind: 'offline'; message: string };

export const STEP_RETRIES: WorkflowStepConfig = { retries: { limit: 2, delay: '10 seconds', backoff: 'exponential' } };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A rate limit never fails a compile before about a day of waiting. */
const MAX_WAIT_MS = 24 * HOUR_MS;

export const backoffMs = (attempt: number) => Math.min(MINUTE_MS * 2 ** attempt, HOUR_MS);

/** Wraps a client so the step can record the call that answered: model, prompt version, usage, and whether it came from the cache. */
function recording(ai: AiClient): { ai: AiClient; last: () => CallRecord | null } {
  let last: CallRecord | null = null;
  const note = <O extends { kind: string }>(promptVersion: string, out: O): O => {
    if (out.kind === 'ok') {
      const ok = out as O & { modelRef: string; usage: CallRecord['usage']; cached: boolean };
      last = { model: ok.modelRef, promptVersion, usage: ok.usage, cached: ok.cached };
    }
    return out;
  };
  return {
    ai: {
      run: async (req) => note(req.promptVersion, await ai.run(req)),
      decide: async (req) => note(req.promptVersion, await ai.decide(req)),
      upload: (step, file) => ai.upload(step, file),
    },
    last: () => last,
  };
}

// Branded domain types do not satisfy Rpc.Serializable, so a step returns its value as JSON.
type StepResult = { kind: 'ok'; json: string } | { kind: 'rate-limited' };

export interface ModelStepContext {
  step: WorkflowStep;
  db: D1Database;
  jobId: string;
  ai: AiClient;
  /** Runs at the start of every attempt, before the model call. */
  beforeAttempt?: () => Promise<void>;
}

/**
 * One model call as a Workflow step, retried on thrown errors. When every model for the step is rate limited, the job
 * pauses, sleeps with exponential backoff, and tries again under `{name}#{n}`. `invalid` and `offline` end the compile.
 */
export async function modelStep<T>(ctx: ModelStepContext, name: string, call: (ai: AiClient) => Promise<Attempt<T>>): Promise<T> {
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    const stepName = attempt === 0 ? name : `${name}#${attempt}`;
    const result = await ctx.step.do<StepResult>(stepName, STEP_RETRIES, async () => {
      await ctx.beforeAttempt?.();
      const rec = recording(ctx.ai);
      const out = await call(rec.ai);
      const now = Date.now();
      if (out.kind === 'rate-limited') {
        await pauseCompileJob(ctx.db, ctx.jobId, now);
        return { kind: 'rate-limited' };
      }
      const record = rec.last();
      if (record) await recordCompileCall(ctx.db, ctx.jobId, stepName, record, now);
      else if (attempt > 0) await resumeCompileJob(ctx.db, ctx.jobId, now);
      if (out.kind === 'invalid') {
        throw new NonRetryableError(`${name}: the model's answer was still invalid after two repairs: ${out.issues.slice(0, 3).join('; ')}`);
      }
      if (out.kind === 'offline') throw new NonRetryableError(`${name}: ${out.message}`);
      return { kind: 'ok', json: JSON.stringify(out.value) };
    });
    if (result.kind === 'ok') return JSON.parse(result.json) as T;
    if (waited >= MAX_WAIT_MS) throw new NonRetryableError(`${name}: every model stayed rate limited for a day`);
    const wait = backoffMs(attempt);
    await ctx.step.sleep(`${stepName}:backoff`, wait);
    waited += wait;
  }
}
