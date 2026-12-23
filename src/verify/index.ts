import { JUDGE_PROMPT_VERSION, type Judge } from '~/ai';
import {
  type Chunk,
  type ChunkId,
  type ClaimId,
  type CodeCheckFailure,
  type CourseVerificationInput,
  DraftCourse,
  type Lesson,
  type LessonSlug,
  type LessonVerification,
  type OptionId,
  type QuizItemId,
  chunkIndex,
} from '~/domain';
import { proseSentences, runCodeChecks } from './code-checks';
import { planJudging } from './judging';

/** Part of every lesson's input hash, so changing a code-check rule makes every stored report stale. */
export const VERIFIER_VERSION = 'verify-v1';

export interface SchemaError {
  path: string;
  message: string;
}

export type ParsedDraft = { ok: true; course: DraftCourse } | { ok: false; errors: SchemaError[] };

/** The "schema parses" check, run where course JSON enters: import, and later MCP and compile. */
export function parseDraftCourse(raw: unknown): ParsedDraft {
  const parsed = DraftCourse.safeParse(raw);
  return parsed.success
    ? { ok: true, course: parsed.data }
    : { ok: false, errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) };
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
export async function checkLesson(input: LessonCheckInput, judge: Judge): Promise<LessonCheck> {
  const prose = proseSentences(input.lesson);
  const { failures, equations } = runCodeChecks(input, prose);
  const plan = planJudging(input, prose, equations);
  if (!plan.request) return { kind: 'checked', verification: plan.finish(null, failures), judge: null };

  const out = await judge.judgeLesson(plan.request);
  switch (out.kind) {
    case 'ok':
      return {
        kind: 'checked',
        verification: plan.finish(out.value, failures),
        judge: { model: out.modelRef, promptVersion: JUDGE_PROMPT_VERSION },
      };
    case 'offline':
      return { kind: 'judge-unavailable', reason: 'offline', message: out.message, codeChecks: failures };
    case 'rate-limited':
      return { kind: 'judge-unavailable', reason: 'rate-limited', message: 'The judge is rate limited. Try again in a minute.', codeChecks: failures };
    case 'invalid':
      return { kind: 'judge-unavailable', reason: 'invalid', message: `The judge returned an answer that does not fit the questions: ${out.issues.join('; ')}`, codeChecks: failures };
  }
}

export function lessonCheckInput(course: DraftCourse, slug: LessonSlug): LessonCheckInput {
  const lesson = course.lessons.find((l) => l.slug === slug);
  if (!lesson) throw new Error(`course ${course.meta.slug} has no lesson ${slug}`);
  const index = chunkIndex(course);
  const named = [...lesson.allowedCites, ...lesson.blocks.flatMap((b) => b.cites), ...lesson.quiz.flatMap((q) => q.cites)];
  const chunks = new Map(named.flatMap((id) => (index.has(id) ? [[id, index.get(id)!.chunk] as const] : [])));
  const macros = Object.assign({}, ...course.sources.map((d) => d.macros)) as Record<string, string>;
  return { lesson, chunks, macros };
}

/** Lessons in order, one judge request each, never in parallel (Decision 2's per-minute token limit). */
export async function checkCourse(course: DraftCourse, judge: Judge): Promise<readonly LessonCheck[]> {
  const checks: LessonCheck[] = [];
  for (const lesson of course.lessons) checks.push(await checkLesson(lessonCheckInput(course, lesson.slug), judge));
  return checks;
}

export interface Acceptance {
  claimId: ClaimId;
  text: string;
  reason: string;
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
  | { kind: 'quiz-disagrees'; lesson: LessonSlug; quizItemId: QuizItemId; blind: OptionId | null }
  | { kind: 'unsupported'; lesson: LessonSlug; claimId: ClaimId };

export type GateResult = { open: true; report: CourseVerificationInput } | { open: false; blockers: Blocker[] };

export { mergeAcceptances, publishGate } from './gate';
