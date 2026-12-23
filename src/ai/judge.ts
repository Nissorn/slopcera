import type { AiClient } from './client';
import type { Judge } from './providers';

export const JUDGE_PROMPT_VERSION = 'judge-v1';

/** Gemini Decision 2 through the registry's `judge` step: one Decisions request per lesson. */
export function createJudge(_ai: AiClient): Judge & { promptVersion: string } {
  throw new Error('not implemented');
}
