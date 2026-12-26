import type { CompileJobView, CompilePhase } from '~/domain';

export interface PhaseView {
  phase: CompilePhase;
  label: string;
  state: 'done' | 'current' | 'todo';
  detail: string | null;
}

export interface JobProgress {
  headline: string;
  note: string | null;
  phases: PhaseView[];
  fraction: number;
}

const COURSE_PHASES: readonly CompilePhase[] = ['read', 'outline', 'lessons', 'quizzes', 'check'];
const LESSON_PHASES: readonly CompilePhase[] = ['lessons', 'quizzes', 'check'];

const LABEL: Record<CompilePhase, string> = { read: 'Read PDF', outline: 'Outline', lessons: 'Lessons', quizzes: 'Quizzes', check: 'Slop check' };
const LESSON_LABEL: Partial<Record<CompilePhase, string>> = { lessons: 'Lesson text' };
const NOUN: Record<CompilePhase, string> = { read: 'PDF', outline: 'Outline', lessons: 'Lesson', quizzes: 'Quiz', check: 'Lesson' };

export const PAUSED_NOTE = "Paused: waiting for the model's rate limit to reset. It resumes on its own.";

const HEADLINE = {
  course: { running: 'Compiling your course', paused: 'Compile paused', ready: 'Your course is ready', failed: 'The compile failed' },
  lesson: { running: 'Recompiling the lesson', paused: 'Recompile paused', ready: 'The lesson is recompiled', failed: 'The recompile failed' },
} as const;

type View = Pick<CompileJobView, 'kind' | 'status' | 'step' | 'error' | 'review'>;

export function jobProgress(job: View): JobProgress {
  const order = job.kind === 'course' ? COURSE_PHASES : LESSON_PHASES;
  const current = Math.max(0, order.indexOf(job.step.phase));
  const counted = 'total' in job.step && job.step.total > 0 ? job.step : null;
  const phases = order.map((phase, i): PhaseView => {
    const state = job.status === 'ready' || i < current ? 'done' : i === current ? 'current' : 'todo';
    const label = (job.kind === 'lesson' && LESSON_LABEL[phase]) || LABEL[phase];
    const detail = state === 'current' && counted ? `${NOUN[phase]} ${Math.min(counted.done + 1, counted.total)} of ${counted.total}` : null;
    return { phase, label, state, detail };
  });
  const inner = counted ? Math.min(counted.done / counted.total, 1) : 0;
  const fraction = job.status === 'ready' ? 1 : (current + inner) / order.length;
  const note =
    job.status === 'paused'
      ? (job.error ?? PAUSED_NOTE)
      : job.status === 'failed'
        ? (job.error ?? 'No reason was recorded.')
        : job.status === 'ready' && !job.review
          ? 'The draft this job wrote has been deleted.'
          : null;
  return { headline: HEADLINE[job.kind][job.status], note, phases, fraction };
}

const MIN_VISIBLE_FRACTION = 0.04;
export const barScale = (fraction: number): number => Math.max(fraction, MIN_VISIBLE_FRACTION);
