import { z } from 'zod';
import {
  Background,
  CompileRequest,
  CompileStep,
  LessonSlug,
  type CallRecord,
  type CompileInput,
  type CompileJobView,
  type CompileKind,
  type CompileStatus,
} from '~/domain';

const InputSource = CompileRequest.shape.sources.element.omit({ pages: true }).extend({ pageCount: z.number().int().positive() });
const CourseInput = z.object({
  background: Background,
  prerequisitesNote: z.string().nullable(),
  sources: z.array(InputSource),
}) satisfies z.ZodType<CompileInput>;
const LessonInput = z.object({ lesson: LessonSlug });
const Calls = z.record(
  z.string(),
  z.object({
    model: z.string(),
    promptVersion: z.string(),
    usage: z.object({ input: z.number(), output: z.number() }).nullable(),
    cached: z.boolean(),
  }),
) satisfies z.ZodType<Record<string, CallRecord>>;

interface JobFields {
  id: string;
  owner: string;
  status: CompileStatus;
  step: CompileStep;
  error: string | null;
  calls: Record<string, CallRecord>;
  courseId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A course job writes its own draft, so it has no lesson. A lesson job rewrites one lesson of an existing draft. */
export type CompileJob = JobFields &
  ({ kind: 'course'; lessonSlug: null; input: CompileInput } | { kind: 'lesson'; lessonSlug: LessonSlug; input: { lesson: LessonSlug } });

interface JobRow {
  id: string;
  owner_user_id: string;
  kind: CompileKind;
  course_id: string | null;
  lesson_slug: string | null;
  input_json: string;
  status: CompileStatus;
  step_json: string;
  error: string | null;
  calls_json: string;
  created_at: number;
  updated_at: number;
}

function toJob(row: JobRow): CompileJob {
  const base: JobFields = {
    id: row.id,
    owner: row.owner_user_id,
    status: row.status,
    step: CompileStep.parse(JSON.parse(row.step_json)),
    error: row.error,
    calls: Calls.parse(JSON.parse(row.calls_json)),
    courseId: row.course_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  const input: unknown = JSON.parse(row.input_json);
  return row.kind === 'course'
    ? { ...base, kind: 'course', lessonSlug: null, input: CourseInput.parse(input) }
    : { ...base, kind: 'lesson', lessonSlug: LessonSlug.parse(row.lesson_slug), input: LessonInput.parse(input) };
}

const DAY_MS = 86_400_000;
const dayStart = (now: number) => Math.floor(now / DAY_MS) * DAY_MS;

export type StartCompileJob = { id: string; owner: string; cap: number; now: number } & (
  | { kind: 'course'; input: CompileInput }
  | { kind: 'lesson'; courseId: string; lessonSlug: LessonSlug }
);

const initialStep = (job: StartCompileJob): CompileStep =>
  job.kind === 'course' ? { phase: 'read', done: 0, total: job.input.sources.length } : { phase: 'lessons', done: 0, total: 1 };

/** One statement checks the cap and inserts, so two parallel requests cannot both pass it. The window is the UTC day. */
export async function startCompileJob(db: D1Database, job: StartCompileJob): Promise<{ kind: 'started' } | { kind: 'capped' }> {
  const lesson = job.kind === 'lesson';
  const start = dayStart(job.now);
  const res = await db
    .prepare(
      `INSERT INTO compile_job (id, owner_user_id, kind, course_id, lesson_slug, input_json, status, step_json, error, calls_json, created_at, updated_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'running', ?7, NULL, '{}', ?8, ?8
        WHERE (SELECT count(*) FROM compile_job WHERE owner_user_id = ?2 AND kind = ?3 AND created_at >= ?9 AND created_at < ?10) < ?11`,
    )
    .bind(
      job.id,
      job.owner,
      job.kind,
      lesson ? job.courseId : null,
      lesson ? job.lessonSlug : null,
      JSON.stringify(lesson ? { lesson: job.lessonSlug } : job.input),
      JSON.stringify(initialStep(job)),
      job.now,
      start,
      start + DAY_MS,
      job.cap,
    )
    .run();
  return res.meta.changes === 1 ? { kind: 'started' } : { kind: 'capped' };
}

export async function remainingCompiles(db: D1Database, owner: string, kind: CompileKind, cap: number, now: number): Promise<number> {
  const start = dayStart(now);
  const row = await db
    .prepare(`SELECT count(*) AS n FROM compile_job WHERE owner_user_id = ?1 AND kind = ?2 AND created_at >= ?3 AND created_at < ?4`)
    .bind(owner, kind, start, start + DAY_MS)
    .first<{ n: number }>();
  return Math.max(0, cap - (row?.n ?? 0));
}

export async function readCompileJob(db: D1Database, owner: string, id: string): Promise<CompileJobView | null> {
  const row = await db
    .prepare(
      `SELECT j.*, c.title AS course_title FROM compile_job j LEFT JOIN course c ON c.id = j.course_id
        WHERE j.id = ?1 AND j.owner_user_id = ?2`,
    )
    .bind(id, owner)
    .first<JobRow & { course_title: string | null }>();
  if (!row) return null;
  const job = toJob(row);
  const course = job.courseId !== null && row.course_title !== null ? { slug: job.courseId, title: row.course_title } : null;
  const review =
    job.status === 'ready' && course ? (job.kind === 'lesson' ? `/create/${course.slug}/${job.lessonSlug}/` : `/create/${course.slug}/`) : null;
  return { id: job.id, kind: job.kind, status: job.status, step: job.step, error: job.error, course, lesson: job.lessonSlug, review, createdAt: job.createdAt };
}

/** For the Workflow, which runs for the job and needs no owner check. */
export async function loadCompileJob(db: D1Database, id: string): Promise<CompileJob | null> {
  const row = await db.prepare(`SELECT * FROM compile_job WHERE id = ?1`).bind(id).first<JobRow>();
  return row ? toJob(row) : null;
}

// Every write below leaves a finished job as it is, so a retried Workflow step cannot move a job out of `ready` or `failed`.
const LIVE = `status IN ('running','paused')`;

export async function setCompileStep(db: D1Database, id: string, step: CompileStep, now: number): Promise<void> {
  await db
    .prepare(`UPDATE compile_job SET step_json = ?2, updated_at = ?3 WHERE id = ?1 AND ${LIVE}`)
    .bind(id, JSON.stringify(CompileStep.parse(step)), now)
    .run();
}

/** A recorded call proves the model answered, so the job runs again. A retried step overwrites its own entry. */
export async function recordCompileCall(db: D1Database, id: string, stepName: string, call: CallRecord, now: number): Promise<void> {
  if (/["\\]/.test(stepName)) throw new Error(`step name ${stepName} cannot be a JSON path key`);
  await db
    .prepare(`UPDATE compile_job SET calls_json = json_set(calls_json, ?2, json(?3)), status = 'running', updated_at = ?4 WHERE id = ?1 AND ${LIVE}`)
    .bind(id, `$."${stepName}"`, JSON.stringify(call), now)
    .run();
}

export async function pauseCompileJob(db: D1Database, id: string, now: number): Promise<void> {
  await db.prepare(`UPDATE compile_job SET status = 'paused', updated_at = ?2 WHERE id = ?1 AND ${LIVE}`).bind(id, now).run();
}

/** For a step that ends a pause without a recorded call, such as a judge that came back unavailable for another reason. */
export async function resumeCompileJob(db: D1Database, id: string, now: number): Promise<void> {
  await db.prepare(`UPDATE compile_job SET status = 'running', updated_at = ?2 WHERE id = ?1 AND status = 'paused'`).bind(id, now).run();
}

export async function attachCompileCourse(db: D1Database, id: string, courseId: string, now: number): Promise<void> {
  await db
    .prepare(
      `UPDATE compile_job SET course_id = ?2, updated_at = ?3
        WHERE id = ?1 AND kind = 'course' AND ${LIVE}
          AND EXISTS (SELECT 1 FROM course WHERE id = ?2 AND owner_user_id = compile_job.owner_user_id)`,
    )
    .bind(id, courseId, now)
    .run();
}

export async function finishCompileJob(db: D1Database, id: string, now: number): Promise<void> {
  await db
    .prepare(`UPDATE compile_job SET status = 'ready', error = NULL, updated_at = ?2 WHERE id = ?1 AND status IN ('running','paused','ready')`)
    .bind(id, now)
    .run();
}

const MAX_ERROR = 1000;

export async function failCompileJob(db: D1Database, id: string, message: string, now: number): Promise<void> {
  await db
    .prepare(`UPDATE compile_job SET status = 'failed', error = ?2, updated_at = ?3 WHERE id = ?1 AND status IN ('running','paused','failed')`)
    .bind(id, message.slice(0, MAX_ERROR), now)
    .run();
}
