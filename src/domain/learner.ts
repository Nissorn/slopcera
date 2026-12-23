import { z } from 'zod';
import { Background, BlockId, type CourseId, type CourseSlug, type LessonRowId, type LessonSlug, OptionId, QuizItemId } from './ids';

export const UserId = z.string().min(1).brand<'UserId'>();
export type UserId = z.infer<typeof UserId>;

/** Epoch milliseconds, the unit of every `*_at` column. */
export const Millis = z.int().brand<'Millis'>();
export type Millis = z.infer<typeof Millis>;

export function millis(n: number): Millis {
  return Millis.parse(n);
}

const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);

export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const t = Date.parse(`${s}T00:00:00Z`);
    return !Number.isNaN(t) && utcDay(t) === s;
  }, 'not a calendar day')
  .brand<'IsoDate'>();
export type IsoDate = z.infer<typeof IsoDate>;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

export function isoDay(at: number): IsoDate {
  return utcDay(at) as IsoDate;
}

/**
 * Stored verbatim in `enrollment.pace_json`. `setAt` is when this pace took effect and anchors pace status,
 * so changing the pace starts over at the learner's current count instead of carrying a backlog.
 */
export const Pace = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('per-week'), lessons: z.int().min(1).max(21), setAt: Millis }),
  z.object({ kind: z.literal('target'), date: IsoDate, setAt: Millis }),
]);
export type Pace = z.infer<typeof Pace>;

/** What a learner submits. The server adds `setAt` and refuses a target date before today. */
export const PaceChoice = z.discriminatedUnion('pace', [
  z.object({ pace: z.literal('per-week'), lessons: z.coerce.number().int().min(1).max(21) }),
  z.object({ pace: z.literal('target'), date: IsoDate }),
]);
export type PaceChoice = z.infer<typeof PaceChoice>;

export function paceFromChoice(choice: PaceChoice, now: Millis): Pace | null {
  if (choice.pace === 'per-week') return { kind: 'per-week', lessons: choice.lessons, setAt: now };
  return choice.date < isoDay(now) ? null : { kind: 'target', date: choice.date, setAt: now };
}

export type PaceStatus =
  | { kind: 'ahead' | 'on_track' | 'behind'; finishBy: IsoDate }
  | { kind: 'finished'; on: IsoDate };

/** The one body `POST /api/progress` accepts. `correct` is absent on purpose: the server derives it. */
export const ProgressWrite = z.object({
  lesson: z
    .string()
    .regex(/^[^/]+\/v\d+\/[a-z0-9-]+$/)
    .transform((s) => s as LessonRowId),
  event: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('read'), block: BlockId }),
    z.object({ kind: z.literal('complete') }),
    z.object({ kind: z.literal('attempt'), attemptId: z.uuid(), item: QuizItemId, chosen: OptionId }),
  ]),
});
export type ProgressWrite = z.infer<typeof ProgressWrite>;

export interface User {
  id: UserId;
  displayName: string;
  email: string;
  background: Background | null;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

export type LessonState = 'not_started' | 'in_progress' | 'complete';

export interface LessonProgress {
  slug: LessonSlug;
  title: string;
  position: number;
  state: LessonState;
}

export interface CourseProgress {
  course: { id: CourseId; slug: CourseSlug; title: string };
  pace: Pace;
  status: PaceStatus;
  /** Lessons of the course's current version, in position order. */
  lessons: readonly LessonProgress[];
  completed: number;
  /** Every attempt on every version of the course, from the web and from MCP. */
  quiz: { attempts: number; correct: number };
  resume: { slug: LessonSlug; title: string; position: number; block: BlockId | null };
  /** The latest of enrollment and any progress write. Picks the course the dashboard resumes first. */
  activeAt: Millis;
}

/**
 * Pace status. Nothing else computes it and nothing stores it.
 *
 * `completedAt` has one entry per counted lesson. `baseline` is how many of them happened before `pace.setAt`.
 * Per week: expected = baseline + lessons * weeks elapsed, capped at the course length.
 * Target: expected moves in a straight line from baseline to the course length between `setAt` and the end of the target day.
 * One lesson ahead or more is ahead, one lesson short or more is behind, and anything between is on track.
 */
export function paceStatus(input: {
  pace: Pace;
  completedAt: readonly Millis[];
  total: number;
  now: Millis;
}): PaceStatus {
  const { pace, completedAt, total, now } = input;
  const done = completedAt.length;
  if (done >= total) return { kind: 'finished', on: isoDay(completedAt.length > 0 ? Math.max(...completedAt) : now) };

  const baseline = completedAt.filter((t) => t < pace.setAt).length;
  const diff = done - expectedLessons(pace, baseline, total, now);
  return { kind: diff >= PACE_MARGIN ? 'ahead' : diff <= -PACE_MARGIN ? 'behind' : 'on_track', finishBy: finishBy(pace, baseline, total) };
}

const PACE_MARGIN = 1;

function expectedLessons(pace: Pace, baseline: number, total: number, now: Millis): number {
  const elapsed = Math.max(0, now - pace.setAt);
  if (pace.kind === 'per-week') return Math.min(total, baseline + (pace.lessons * elapsed) / WEEK_MS);
  const span = Date.parse(`${pace.date}T00:00:00Z`) + DAY_MS - pace.setAt;
  return baseline + (total - baseline) * (span <= 0 ? 1 : Math.min(1, elapsed / span));
}

function finishBy(pace: Pace, baseline: number, total: number): IsoDate {
  return pace.kind === 'per-week' ? isoDay(pace.setAt + Math.ceil((total - baseline) / pace.lessons) * WEEK_MS) : pace.date;
}

export interface ProgressRow {
  slug: LessonSlug;
  status: 'in_progress' | 'complete';
  lastBlock: BlockId | null;
  completedAt: Millis | null;
  updatedAt: Millis;
}

/**
 * Folds per-version progress rows onto the current version's lessons by slug. A lesson is complete if any
 * version's row is complete, dated by the earliest completion. Rows for lessons the current version dropped count for nothing.
 * Resume is the most recently updated row among current lessons, at its last block, or lesson 1 with no block when there are none.
 * Once that lesson is complete, resume moves to the first unfinished lesson after it, else the first unfinished lesson in the course, with no block.
 * A finished course keeps the last-touched lesson and its block, which the dashboard shows as "Review".
 */
export function courseProgress(input: {
  enrollment: { course: CourseProgress['course']; pace: Pace; startedAt: Millis };
  current: readonly { slug: LessonSlug; title: string; position: number }[];
  rows: readonly ProgressRow[];
  quiz: CourseProgress['quiz'];
  now: Millis;
}): CourseProgress {
  const { enrollment, current, rows, quiz, now } = input;
  const bySlug = new Map<LessonSlug, ProgressRow[]>();
  for (const r of rows) bySlug.set(r.slug, [...(bySlug.get(r.slug) ?? []), r]);

  const completedAt: Millis[] = [];
  const lessons = current.map((l): LessonProgress => {
    const mine = bySlug.get(l.slug) ?? [];
    const dates = mine.flatMap((r) => (r.status === 'complete' && r.completedAt !== null ? [r.completedAt] : []));
    if (dates.length > 0) completedAt.push(millis(Math.min(...dates)));
    return { ...l, state: dates.length > 0 ? 'complete' : mine.length > 0 ? 'in_progress' : 'not_started' };
  });

  const latest = latestRow(rows, new Set(current.map((l) => l.slug)));
  const resume = resumePoint(lessons, latest);

  return {
    course: enrollment.course,
    pace: enrollment.pace,
    status: paceStatus({ pace: enrollment.pace, completedAt, total: lessons.length, now }),
    lessons,
    completed: completedAt.length,
    quiz,
    resume,
    activeAt: millis(Math.max(enrollment.startedAt, latest?.updatedAt ?? 0)),
  };
}

function latestRow(rows: readonly ProgressRow[], known: ReadonlySet<LessonSlug>): ProgressRow | null {
  return rows.filter((r) => known.has(r.slug)).reduce<ProgressRow | null>((a, r) => (a && a.updatedAt >= r.updatedAt ? a : r), null);
}

function resumePoint(lessons: readonly LessonProgress[], latest: ProgressRow | null): CourseProgress['resume'] {
  const touched = lessons.find((l) => l.slug === latest?.slug) ?? lessons[0];
  if (!touched) throw new Error('course has no lessons');
  const unfinished = (l: LessonProgress) => l.state !== 'complete';
  const next = touched.state === 'complete' ? (lessons.find((l) => l.position > touched.position && unfinished(l)) ?? lessons.find(unfinished)) : undefined;
  const lesson = next ?? touched;
  return { slug: lesson.slug, title: lesson.title, position: lesson.position, block: next ? null : (latest?.lastBlock ?? null) };
}
