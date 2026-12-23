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

export function quizPercent(quiz: CourseProgress['quiz']): number | null {
  return quiz.attempts === 0 ? null : Math.round((100 * quiz.correct) / quiz.attempts);
}

export function describeCourse(p: CourseProgress, now: number): CourseView {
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

export function learnerSnapshot(user: User | null, course: CourseProgress | undefined, now: number): LearnerSnapshot {
  if (!user) return { signedIn: false };
  return {
    signedIn: true,
    user: { displayName: user.displayName, initial: Array.from(user.displayName.trim())[0]?.toUpperCase() ?? '?' },
    course: course ? describeCourse(course, now) : null,
  };
}
