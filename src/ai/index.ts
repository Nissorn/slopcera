// Public surface of ai/. Adapters and cache-key hashing stay private.
export { ModelRegistry, type ResolvedRoute, resolveRoute } from './registry';
export { type AiClient, type AiOutcome, type AiRequest, type Prompt, type TokenUsage, OFFLINE_MESSAGE, createAiClient } from './client';
export {
  type Explainer,
  type Explanation,
  type Generator,
  type Judge,
  type ExplainInput,
  type IngestInput,
  type JudgeInput,
  type OutlineLesson,
  type JudgeOutput,
  type Providers,
  type SourceIngestor,
} from './providers';
export { fixtureIngestor, scriptedExplainer, scriptedGenerator, scriptedJudge } from './fakes';
