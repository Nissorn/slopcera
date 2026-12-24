import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';

export class CompileWorkflow extends WorkflowEntrypoint<Env, { jobId: string }> {
  async run(_event: WorkflowEvent<{ jobId: string }>, _step: WorkflowStep): Promise<void> {
    throw new Error('not implemented');
  }
}
