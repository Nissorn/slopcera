import type {
  Background,
  Block,
  Chunk,
  ChunkId,
  ClaimId,
  ClaimLabel,
  Lesson,
  LessonSlug,
  OptionId,
  QuizItem,
  QuizItemId,
  SourceDoc,
} from '~/domain';
import type { AiOutcome } from './client';

/**
 * The four paid boundaries from spec "Ready to upgrade". Inputs and outputs are DOMAIN types,
 * never wire types. Each has a scripted fake in fakes.ts.
 *
 * Two fake layers, on purpose:
 *   - These provider fakes: for the slop check seam (#4), where the test scripts labels directly.
 *   - test/fakes/gateway.ts: a fake AI Gateway passed to createAiClient as its fetch, so tests run
 *     the real AiClient (cache, DEMO_MODE, fallback, repair) end to end.
 */

// ---------- Source ingestion (#5) ----------

export interface IngestInput {
  title: string;
  url: string | null;
  license: string;
  sha256: string;
  /** R2 key of the uploaded PDF; streamed to the Gemini Files API, never decoded in the Worker. */
  pdfKey: string;
  /** pdf.js output from the creator's browser: fallback text and pre-scan flags per page. */
  browserPages: readonly { page: number; text: string; flags: readonly string[] }[];
}
export interface SourceIngestor {
  /** Never 'offline'-fails into nothing: on model failure it returns the plain-text SourceDoc (ingest: 'plain-text'). */
  ingest(input: IngestInput): Promise<AiOutcome<SourceDoc>>;
}

// ---------- Generator (#5) ----------

export interface OutlineLesson {
  slug: LessonSlug;
  title: string;
  prerequisites: LessonSlug[];
  allowedCites: ChunkId[];
}
export interface Generator {
  outline(input: { sources: readonly SourceDoc[]; background: Background; prerequisitesNote: string | null }): Promise<AiOutcome<OutlineLesson[]>>;
  lesson(input: { outline: OutlineLesson; chunks: readonly Chunk[]; background: Background }): Promise<AiOutcome<Block[]>>;
  quiz(input: { lesson: Omit<Lesson, 'quiz'>; chunks: readonly Chunk[] }): Promise<AiOutcome<QuizItem[]>>;
}

// ---------- Judge (#4) ----------

/** Blind by construction: the quiz question type has no `correct` field and no misconception notes. */
export interface JudgeInput {
  lesson: LessonSlug;
  claims: readonly { claimId: ClaimId; text: string; chunks: readonly Chunk[] }[];
  quizzes: readonly { quizItemId: QuizItemId; stem: string; options: readonly { id: OptionId; text: string }[]; chunks: readonly Chunk[] }[];
}
export interface JudgeOutput {
  claims: { claimId: ClaimId; label: ClaimLabel; p: number; reason: string | null }[];
  quizzes: { quizItemId: QuizItemId; answer: OptionId | null }[];
}
export interface Judge {
  /** One request per lesson (spec): every sentence and blind quiz question as separate questions. */
  judgeLesson(input: JudgeInput): Promise<AiOutcome<JudgeOutput>>;
}

// ---------- Explainer (#6) ----------

export interface ExplainInput {
  lessonRowId: string;
  text: string;
  background: Background;
  chunks: readonly Chunk[];
}
export interface Explanation {
  md: string;
  cites: ChunkId[];
}
export interface Explainer {
  explain(input: ExplainInput): Promise<AiOutcome<Explanation>>;
}

/** What the pipeline receives. Real implementations (prompts + output schemas over AiClient.run) land with #4, #5, and #6. */
export interface Providers {
  ingestor: SourceIngestor;
  generator: Generator;
  judge: Judge;
  explainer: Explainer;
}
