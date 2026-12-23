import type { CourseProgress, CourseSlug, LessonSlug, LessonState, PaceStatus, User } from '~/domain';
import { href } from './lesson-view';

/** A course the learner is enrolled in, as text and links. JSON-safe, so static pages can paint it without importing the domain. */
export interface CourseView {
  slug: CourseSlug;
  title: string;
  percent: number;
  progressLabel: string;
  resumeLesson: number;
  resumeLabel: string;
  resumeHref: string;
  paceLabel: string;
  finishLabel: string;
  statusKind: PaceStatus['kind'];
  statusLabel: string;
  quizLabel: string | null;
  lessons: readonly { slug: LessonSlug; state: LessonState }[];
}

/** What a static page fetches. Signed out is a normal answer, not an error. */
export type LearnerSnapshot =
  | { signedIn: false }
  | { signedIn: true; user: { displayName: string; initial: string }; course: CourseView | null };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-01-09` as "Jan 9", with the year when it is not the current UTC year. */
function dayLabel(iso: string, now: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const text = `${MONTHS[month! - 1]} ${day}`;
  return year === new Date(now).getUTCFullYear() ? text : `${text}, ${year}`;
}

const STATUS_LABELS: Record<PaceStatus['kind'], string> = {
  ahead: 'Ahead',
  on_track: 'On track',
  behind: 'Behind',
  finished: 'Finished',
};

function quizPercent(quiz: CourseProgress['quiz']): number | null {
  return quiz.attempts === 0 ? null : Math.round((100 * quiz.correct) / quiz.attempts);
}

function describeCourse(p: CourseProgress, now: number): CourseView {
  const total = p.lessons.length;
  const { status, pace, resume } = p;
  const accuracy = quizPercent(p.quiz);
  return {
    slug: p.course.slug,
    title: p.course.title,
    percent: Math.round((100 * p.completed) / total),
    progressLabel: `${p.completed} of ${total} ${total === 1 ? 'lesson' : 'lessons'}`,
    resumeLesson: resume.position,
    resumeLabel: `Lesson ${resume.position} of ${total} · ${resume.title}`,
    resumeHref: href(p.course.slug, resume.slug, resume.block ?? undefined),
    paceLabel: pace.kind === 'per-week' ? `${pace.lessons} ${pace.lessons === 1 ? 'lesson' : 'lessons'} / week` : `Target ${dayLabel(pace.date, now)}`,
    finishLabel: status.kind === 'finished' ? `Finished ${dayLabel(status.on, now)}` : `Finish by ${dayLabel(status.finishBy, now)}`,
    statusKind: status.kind,
    statusLabel: STATUS_LABELS[status.kind],
    quizLabel: accuracy === null ? null : `Quiz ${accuracy}%`,
    lessons: p.lessons.map((l) => ({ slug: l.slug, state: l.state })),
  };
}

export function initialOf(displayName: string): string {
  return Array.from(displayName.trim())[0]?.toUpperCase() ?? '?';
}

export function learnerSnapshot(user: User | null, course: CourseProgress | undefined, now: number): LearnerSnapshot {
  if (!user) return { signedIn: false };
  return {
    signedIn: true,
    user: { displayName: user.displayName, initial: initialOf(user.displayName) },
    course: course ? describeCourse(course, now) : null,
  };
}

export interface Dashboard {
  statusLine: string;
  /** The unfinished course touched most recently, or null when there is nothing left to resume. */
  resume: CourseView | null;
  lessonsDone: number;
  lessonsTotal: number;
  /** Quiz accuracy over every attempt in every enrolled course, or null with no attempts. */
  accuracy: { percent: number; attempts: number } | null;
  /** Most recently active first. */
  courses: readonly CourseView[];
}

export function dashboard(progress: readonly CourseProgress[], now: number): Dashboard {
  const recent = [...progress].sort((a, b) => b.activeAt - a.activeAt);
  const open = recent.filter((p) => p.status.kind !== 'finished');
  const target = open[0];
  const onTrack = open.filter((p) => p.status.kind !== 'behind').length;
  const quiz = progress.reduce((t, p) => ({ attempts: t.attempts + p.quiz.attempts, correct: t.correct + p.quiz.correct }), { attempts: 0, correct: 0 });
  const percent = quizPercent(quiz);

  const statusLine =
    progress.length === 0
      ? 'Enroll in a course to start tracking your pace.'
      : !target
        ? "You've finished every course you enrolled in."
        : `You're on track in ${onTrack} of ${open.length} ${open.length === 1 ? 'course' : 'courses'}. Pick up at Lesson ${target.resume.position} of ${target.course.title}.`;

  return {
    statusLine,
    resume: target ? describeCourse(target, now) : null,
    lessonsDone: progress.reduce((n, p) => n + p.completed, 0),
    lessonsTotal: progress.reduce((n, p) => n + p.lessons.length, 0),
    accuracy: percent === null ? null : { percent, attempts: quiz.attempts },
    courses: recent.map((p) => describeCourse(p, now)),
  };
}
