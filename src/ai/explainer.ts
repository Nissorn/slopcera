import type { z } from 'zod';
import type { ChunkId } from '~/domain';
import type { AiClient } from './client';
import type { ExplainInput, Explainer, Explanation } from './providers';

export const EXPLAINER_PROMPT_VERSION = 'explain-v1';

/**
 * Output schema built per lesson: `cites` is an enum of the lesson's chunk ids, one to four of them.
 * Strict JSON-schema mode constrains the model, the client's repair loop fixes the rest, and a cached
 * answer is re-parsed with the same schema. The caller refuses a lesson with no chunks first.
 */
export function explanationOutput(allowed: readonly ChunkId[]): z.ZodType<Explanation> {
  throw new Error('not implemented');
}

/** The one prompt builder: server calls and the BYO prompt both come from here. */
export function explainPrompt(input: ExplainInput): { system: string; user: string } {
  throw new Error('not implemented');
}

export function createExplainer(ai: AiClient): Explainer {
  throw new Error('not implemented');
}
