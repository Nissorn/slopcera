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
  PageFlag,
  QuizItem,
  QuizItemId,
  SourceDoc,
} from '~/domain';
import type { AiOutcome } from './client';

/** One source as the browser pre-scan saw it: its per-page plain text and flags. */
export interface IngestInput {
  sha256: string;
  title: string;
  url: string | null;
  license: string;
  pages: readonly { page: number; text: string; flags: PageFlag[] }[];
}
export interface SourceIngestor {
  /** Gemini reads the PDF in R2 (`pdf/{sha256}`). Throws when the upload or the request fails. */
  ocr(input: IngestInput): Promise<AiOutcome<SourceDoc>>;
  /** The fallback: chunk the browser's text. No model call. */
  plainText(input: IngestInput): SourceDoc;
}

export interface OutlineLesson {
  slug: LessonSlug;
  title: string;
  prerequisites: LessonSlug[];
  allowedCites: ChunkId[];
}
export interface Outline {
  title: string;
  summary: string;
  tags: string[];
  lessons: OutlineLesson[];
}
export interface Generator {
  outline(input: {
    sources: readonly SourceDoc[];
    background: Background;
    prerequisitesNote: string | null;
    /** The job id. A retried step gets the cached answer and a recompile gets a fresh one. */
    nonce: string;
  }): Promise<AiOutcome<Outline>>;
  /** `chunks` are the outline lesson's allowed chunks. */
  lesson(input: {
    outline: OutlineLesson;
    chunks: readonly Chunk[];
    macros: Readonly<Record<string, string>>;
    background: Background;
    nonce: string;
  }): Promise<AiOutcome<Block[]>>;
  /** `chunks` are the chunks the lesson cites. */
  quiz(input: { lesson: Omit<Lesson, 'quiz'>; chunks: readonly Chunk[]; nonce: string }): Promise<AiOutcome<QuizItem[]>>;
}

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
  promptVersion: string;
  judgeLesson(input: JudgeInput): Promise<AiOutcome<JudgeOutput>>;
}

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

export interface Providers {
  ingestor: SourceIngestor;
  generator: Generator;
  judge: Judge;
  explainer: Explainer;
}
