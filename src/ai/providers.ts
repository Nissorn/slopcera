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

export interface IngestInput {
  title: string;
  url: string | null;
  license: string;
  sha256: string;
  pdfKey: string;
  browserPages: readonly { page: number; text: string; flags: readonly string[] }[];
}
export interface SourceIngestor {
  ingest(input: IngestInput): Promise<AiOutcome<SourceDoc>>;
}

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
  /** Already normalized with `normalizeSelection`. */
  text: string;
  background: Background;
  lesson: Pick<Lesson, 'title' | 'blocks'>;
  /** Every chunk the lesson may cite: the page's Sources list. */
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
