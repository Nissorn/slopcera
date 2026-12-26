import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { createAiClient } from '~/ai';
import { appEnv } from '~/env';
import { failCompileJob, loadCompileJob } from '~/store';
import { STEP_RETRIES } from './model-step';
import { runCourse, runLesson } from './runs';

export class CompileWorkflow extends WorkflowEntrypoint<Env, { jobId: string }> {
  async run(event: WorkflowEvent<{ jobId: string }>, step: WorkflowStep): Promise<void> {
    const app = appEnv(this.env);
    const { jobId } = event.payload;
    const job = await loadCompileJob(app.db, jobId);
    if (!job) return;
    const ctx = { step, app, ai: createAiClient(app) };
    try {
      if (job.kind === 'course') await runCourse(ctx, job);
      else await runLesson(ctx, job);
    } catch (e) {
      console.error(`compile ${jobId} failed`, e);
      await step.do('fail', STEP_RETRIES, () => failCompileJob(app.db, jobId, readable(e), Date.now()));
    }
  }
}

function readable(e: unknown): string {
  // A step error that crosses the Workflow boundary carries its class name in the message.
  const message = (e instanceof Error ? e.message : String(e)).replace(/^NonRetryableError: /, '');
  return message.trim() === '' ? 'The compile stopped with an unknown error.' : `The compile stopped. ${message}`;
}
