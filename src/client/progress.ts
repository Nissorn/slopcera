import type { CourseView, LearnerSnapshot } from '~/reader/learner-view';
import { LEARNER_API, PROGRESS_API } from './api';

const READ_SAVE_MS = 10_000;

const root = document.querySelector<HTMLElement>('[data-learner]');
if (root) void start(root);

async function start(root: HTMLElement): Promise<void> {
  root.dataset.state = 'loading';
  const lesson = root.dataset.lessonId;
  const ready = load(root.dataset.course!);
  watchQuiz(lesson, ready);
  if (lesson) watchReading(lesson, ready);

  const snapshot = await ready;
  if (!snapshot) return;
  paint(root, snapshot);

  root.querySelector<HTMLButtonElement>('[data-complete]')?.addEventListener('click', async () => {
    if (!lesson || !(await post({ lesson, event: { kind: 'complete' } }))) return;
    const fresh = await load(root.dataset.course!);
    if (fresh) paint(root, fresh);
  });
}

async function load(course: string): Promise<LearnerSnapshot | null> {
  try {
    const res = await fetch(`${LEARNER_API}${course}`);
    return res.ok ? ((await res.json()) as LearnerSnapshot) : null;
  } catch {
    return null;
  }
}

/** True when the server saved the event. A failed save never throws into the page. */
async function post(body: unknown): Promise<boolean> {
  try {
    const res = await fetch(PROGRESS_API, {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const enrolled = (s: LearnerSnapshot | null): boolean => s?.signedIn === true && s.course !== null;

/** Quiz feedback is CSS from the static page. This only reports the choice, and never awaits it or touches `.feedback`. */
function watchQuiz(lesson: string | undefined, ready: Promise<LearnerSnapshot | null>): void {
  if (!lesson) return;
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'radio') return;
    const item = input.closest<HTMLElement>('[data-quiz-item]')?.dataset.quizItem;
    if (!item) return;
    const attempt = { lesson, event: { kind: 'attempt', attemptId: crypto.randomUUID(), item, chosen: input.value } };
    void ready.then((s) => enrolled(s) && post(attempt));
  });
}

/** The last block whose top passed into the upper part of the screen is the learner's place. Saved at most every 10 seconds. */
function watchReading(lesson: string, ready: Promise<LearnerSnapshot | null>): void {
  let current: string | null = null;
  let saved: string | null = null;
  let timer: number | undefined;

  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    if (!current || current === saved) return;
    saved = current;
    const read = { lesson, event: { kind: 'read', block: current } };
    void ready.then((s) => enrolled(s) && post(read));
  };

  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const block = (e.target as HTMLElement).dataset.block;
        if (e.isIntersecting && block) current = block;
      }
      timer ??= window.setTimeout(flush, READ_SAVE_MS);
    },
    { rootMargin: '0px 0px -60% 0px' },
  );
  document.querySelectorAll('.blocks [data-block]').forEach((el) => observer.observe(el));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
  window.addEventListener('pagehide', flush);
}

const STATE_TEXT = { complete: 'Completed', in_progress: 'In progress', not_started: '' } as const;

function paint(root: HTMLElement, snapshot: LearnerSnapshot): void {
  const course = snapshot.signedIn ? snapshot.course : null;
  root.dataset.state = !snapshot.signedIn ? 'out' : course ? 'enrolled' : 'none';

  if (snapshot.signedIn) {
    const slot = document.querySelector('[data-account]');
    if (slot) {
      const avatar = document.createElement('a');
      avatar.className = 'avatar';
      avatar.href = '/account';
      avatar.textContent = snapshot.user.initial;
      avatar.setAttribute('aria-label', `Account: ${snapshot.user.displayName}`);
      slot.replaceWith(avatar);
    }
  }
  if (!course) return;

  for (const el of document.querySelectorAll<HTMLElement>('[data-fill]')) {
    el.textContent = String(course[el.dataset.fill as keyof CourseView]);
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-badge]')) {
    el.dataset.status = course.statusKind;
    el.textContent = course.statusLabel;
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-ring]')) {
    el.style.setProperty('--pct', String(course.percent));
    el.setAttribute('aria-label', `${course.percent}% complete`);
    const label = el.querySelector('b');
    if (label) label.textContent = `${course.percent}%`;
  }
  for (const el of document.querySelectorAll<HTMLAnchorElement>('[data-resume]')) {
    el.href = course.resumeHref;
    el.textContent = `Resume Lesson ${course.resumeLesson} →`;
  }

  const states = new Map(course.lessons.map((l) => [l.slug as string, l.state]));
  for (const el of document.querySelectorAll<HTMLElement>('[data-lesson-slug]')) {
    const state = states.get(el.dataset.lessonSlug!) ?? 'not_started';
    el.dataset.lessonState = state;
    const label = el.querySelector('.mstate');
    if (label) label.textContent = STATE_TEXT[state];
  }

  const here = states.get(root.dataset.lesson ?? '');
  const check = root.querySelector<HTMLElement>('[data-check]');
  if (check) check.dataset.done = String(here === 'complete');
  const complete = root.querySelector<HTMLButtonElement>('[data-complete]');
  if (complete) complete.hidden = here === 'complete';
}
