import type { Judge } from '~/ai';
import type {
  Chunk,
  ChunkId,
  ClaimId,
  CodeCheckFailure,
  CourseVerificationInput,
  DraftCourse,
  Lesson,
  LessonSlug,
  LessonVerification,
  OptionId,
  QuizItemId,
} from '~/domain';

/** Part of every lesson's input hash, so changing a code-check rule makes every stored report stale. */
export const VERIFIER_VERSION = 'verify-v1';

export interface SchemaError {
  path: string;
  message: string;
}

export type ParsedDraft = { ok: true; course: DraftCourse } | { ok: false; errors: SchemaError[] };

/** The "schema parses" check, run where course JSON enters: import, and later MCP and compile. */
export function parseDraftCourse(_raw: unknown): ParsedDraft {
  throw new Error('not implemented');
}

/**
 * Everything one lesson's check reads, so a check's CPU is bounded by one lesson.
 * `chunks` holds the chunks of this course version that the lesson names. A cite missing from it is
 * not a chunk of this course.
 */
export interface LessonCheckInput {
  lesson: Lesson;
  chunks: ReadonlyMap<ChunkId, Chunk>;
  macros: Readonly<Record<string, string>>;
}

export interface JudgeStamp {
  model: string;
  promptVersion: string;
}

export type LessonCheck =
  | { kind: 'checked'; verification: LessonVerification; judge: JudgeStamp | null }
  | {
      kind: 'judge-unavailable';
      reason: 'offline' | 'rate-limited' | 'invalid';
      message: string;
      codeChecks: readonly CodeCheckFailure[];
    };

/** Code checks, then at most one judge request. `accepted` is null on every verdict it returns. */
export async function checkLesson(_input: LessonCheckInput, _judge: Judge): Promise<LessonCheck> {
  throw new Error('not implemented');
}

export function lessonCheckInput(_course: DraftCourse, _slug: LessonSlug): LessonCheckInput {
  throw new Error('not implemented');
}

/** Lessons in order, one judge request each, never in parallel (Decision 2's per-minute token limit). */
export async function checkCourse(_course: DraftCourse, _judge: Judge): Promise<readonly LessonCheck[]> {
  throw new Error('not implemented');
}

export interface Acceptance {
  claimId: ClaimId;
  text: string;
  reason: string;
}

/** Sets `accepted` on an unsupported sentence or judged-unsupported equation whose id and text both still match. */
export function mergeAcceptances(_verification: LessonVerification, _accepted: readonly Acceptance[]): LessonVerification {
  throw new Error('not implemented');
}

export type LessonState =
  | { kind: 'unchecked' }
  | { kind: 'stale' }
  | { kind: 'fresh'; verification: LessonVerification; judge: JudgeStamp | null; checkedAt: number };

export type Blocker =
  | { kind: 'unchecked'; lesson: LessonSlug }
  | { kind: 'stale'; lesson: LessonSlug }
  | { kind: 'code-check'; lesson: LessonSlug; failure: CodeCheckFailure }
  | { kind: 'contradicted'; lesson: LessonSlug; claimId: ClaimId }
  | { kind: 'quiz-disagrees'; lesson: LessonSlug; quizItemId: QuizItemId; key: OptionId; blind: OptionId | null }
  | { kind: 'unsupported'; lesson: LessonSlug; claimId: ClaimId };

export type GateResult = { open: true; report: CourseVerificationInput } | { open: false; blockers: Blocker[] };

/** The only list of publish rules. `verification` in each fresh state already has acceptances merged. */
export function publishGate(_lessons: readonly { slug: LessonSlug; state: LessonState }[]): GateResult {
  throw new Error('not implemented');
}
