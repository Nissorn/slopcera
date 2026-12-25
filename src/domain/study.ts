import { z } from 'zod';
import { type Lesson, blockText } from './course';
import { Background, BlockId, ChunkId, QuizItemId } from './ids';
import type { ActivitySource } from './learner';
import { MAX_SELECTION } from './plain';

/** Lesson row id on the wire: `${course}/v${n}/${lesson}`. */
export const LessonRef = z
  .string()
  .regex(/^[a-z0-9-]+\/v\d+\/[a-z0-9-]+$/)
  .brand<'LessonRef'>();
export type LessonRef = z.infer<typeof LessonRef>;

export const SelectionAnchor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('block'), block: BlockId }),
  z.object({ kind: z.literal('quiz'), item: QuizItemId }),
]);
export type SelectionAnchor = z.infer<typeof SelectionAnchor>;

export { FLAG_KINDS, MAX_SELECTION, flagKindLabel, normalizeSelection, parseLessonRef, targetLabel, type NormalizedSelection } from './plain';

const TOKEN = /\\[a-z]+|[\p{L}\p{N}]+/gu;
const tokens = (s: string): string[] => s.toLowerCase().match(TOKEN) ?? [];

/**
 * True when every word of the selection occurs somewhere in the anchored content. Words are
 * lowercase letter or digit runs and LaTeX command names, so Markdown markers and KaTeX output do
 * not matter.
 */
export function selectionInContent(selection: string, content: readonly string[]): boolean {
  const wanted = tokens(selection);
  if (wanted.length === 0) return false;
  const have = new Set(content.flatMap(tokens));
  return wanted.every((w) => have.has(w));
}

export function anchorContent(lesson: Pick<Lesson, 'blocks' | 'quiz'>, anchor: SelectionAnchor): string[] | null {
  if (anchor.kind === 'quiz') {
    const q = lesson.quiz.find((i) => i.id === anchor.item);
    return q ? [q.stem, ...q.options.map((o) => o.text)] : null;
  }
  const b = lesson.blocks.find((x) => x.id === anchor.block);
  if (!b) return null;
  return [blockText(b)];
}

export const ExplainRequest = z.strictObject({
  lesson: LessonRef,
  anchor: SelectionAnchor,
  text: z.string().max(2000),
  /** The browser holds its own key: serve a cache hit, else return the prompt. The key itself is never sent. */
  byo: z.boolean().default(false),
});
export type ExplainRequest = z.infer<typeof ExplainRequest>;

export interface CiteView {
  chunkId: ChunkId;
  page: number;
}

export type Unavailable =
  | { reason: 'sign-in' }
  | { reason: 'minute'; retryAfterSec: number }
  | { reason: 'day' }
  | { reason: 'models-busy' }
  | { reason: 'offline' }
  | { reason: 'failed' };

export interface ByoPrompt {
  system: string;
  user: string;
  schema: unknown;
  allowedCites: CiteView[];
}

/** Body of every 200 from POST /api/explain. Domain outcomes are 200; transport errors are 4xx. */
export type ExplainResponse =
  | { kind: 'answer'; md: string; cites: CiteView[]; cached: boolean; background: Background }
  | { kind: 'prompt'; prompt: ByoPrompt; background: Background }
  | ({ kind: 'unavailable'; message: string; useWithMyAi: string; background: Background } & Unavailable);

export const NewPersonalItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), lesson: LessonRef, block: BlockId, md: z.string().min(1).max(4000) }),
  z.object({
    kind: z.literal('saved_explanation'),
    lesson: LessonRef,
    block: BlockId,
    md: z.string().min(1).max(4000),
    quote: z.string().min(1).max(MAX_SELECTION),
    cites: z.array(ChunkId).max(8),
  }),
]);
export type NewPersonalItem = z.infer<typeof NewPersonalItem>;

/** What an agent adds through MCP. Web routes parse `NewPersonalItem` only. */
export type PersonalWrite = NewPersonalItem | { kind: 'agent_addition'; lesson: LessonRef; block: BlockId; md: string };

export const SuggestRequest = z.strictObject({ suggest: z.boolean() });
export type SuggestRequest = z.infer<typeof SuggestRequest>;

/** Derived from `suggested_to_creator` and `suggestion_resolution`; never stored. */
export type SuggestionState = 'none' | 'open' | 'used' | 'dismissed';

export interface PersonalItem {
  id: string;
  kind: 'note' | 'saved_explanation' | 'agent_addition';
  source: ActivitySource;
  block: BlockId;
  /** The anchor block is missing from the lesson version being read. */
  orphan: boolean;
  /** Raw Markdown. */
  md: string;
  quote: string | null;
  cites: ChunkId[];
  suggestion: SuggestionState;
  version: number;
  createdAt: number;
}

export const FlagTarget = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sentence'), claim: z.string().regex(/^[a-z0-9-]{1,40}#s\d+$/) }),
  z.strictObject({ kind: z.literal('equation'), block: BlockId }),
  z.strictObject({ kind: z.literal('block'), block: BlockId }),
  z.strictObject({ kind: z.literal('quiz'), item: QuizItemId }),
]);
export type FlagTarget = z.infer<typeof FlagTarget>;

export function flagColumns(
  lessonRow: string,
  target: FlagTarget,
): { blockId: string | null; claimId: string | null; quizItemId: string | null } {
  switch (target.kind) {
    case 'sentence':
      return { blockId: target.claim.split('#')[0]!, claimId: target.claim, quizItemId: null };
    case 'equation':
      return { blockId: target.block, claimId: `${target.block}#eq`, quizItemId: null };
    case 'block':
      return { blockId: target.block, claimId: null, quizItemId: null };
    case 'quiz':
      return { blockId: null, claimId: null, quizItemId: `${lessonRow}#${target.item}` };
  }
}

export function flagTargetFrom(lessonRow: string, cols: { blockId: string | null; claimId: string | null; quizItemId: string | null }): FlagTarget | null {
  const parsed = (() => {
    if (cols.quizItemId !== null) return cols.quizItemId.startsWith(`${lessonRow}#`) ? { kind: 'quiz', item: cols.quizItemId.slice(lessonRow.length + 1) } : null;
    if (cols.claimId !== null) return cols.claimId.endsWith('#eq') ? { kind: 'equation', block: cols.blockId } : { kind: 'sentence', claim: cols.claimId };
    return cols.blockId !== null ? { kind: 'block', block: cols.blockId } : null;
  })();
  const target = FlagTarget.safeParse(parsed);
  return target.success ? target.data : null;
}

export const FlagKind = z.enum(['factual', 'citation', 'quiz', 'render', 'other']);
export type FlagKind = z.infer<typeof FlagKind>;

export const NewFlag = z.object({ lesson: LessonRef, target: FlagTarget, kind: FlagKind, note: z.string().min(1).max(1000) });
export type NewFlag = z.infer<typeof NewFlag>;

export type FlagStatus =
  | { status: 'open' }
  | { status: 'accepted'; resolvedAt: number; resolutionNote: string | null; reopened: boolean }
  | { status: 'rejected'; resolvedAt: number; resolutionNote: string | null };

/** Public view of a flag. It carries no reporter identity. */
export type FlagView = {
  id: string;
  lessonSlug: string;
  lessonTitle: string;
  version: number;
  target: FlagTarget;
  kind: FlagKind;
  note: string;
  /** The flagged text, read from the lesson when the flag was filed. */
  quote: string | null;
  createdAt: number;
} & FlagStatus;
