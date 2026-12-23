import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../fakes/google';
import { app, json, signIn } from '../support';
import { DAY, enrollForm, enrolledCourse, lessonId, lessonUrl, lessons, quizItem, report, slug, snapshot, userIdOf } from './learner';
import { href } from '~/reader';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

function learner(name = 'Ada Lovelace') {
  const person = google.person({ name });
  return { person, signIn: () => signIn(person) };
}

const attempts = async (sub: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM quiz_attempt WHERE user_id = ?1`).bind(await userIdOf(sub)).first<{ n: number }>())!.n;

describe('the learner snapshot a static page fetches', () => {
  it('says signed out, privately, when there is no session', async () => {
    const res = await app(`/api/learner/courses/${slug}`);
    expect(await res.json()).toEqual({ signedIn: false });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('shows the learner by name and initial, with no course until they enroll', async () => {
    const { signIn } = learner('ada lovelace');
    expect(await snapshot(await signIn())).toEqual({ signedIn: true, user: { displayName: 'ada lovelace', initial: 'A' }, course: null });
  });

  it('is 404 for a course name that cannot be a course', async () => {
    expect((await app('/api/learner/courses/Not%20A%20Slug')).status).toBe(404);
  });
});

describe('enrolling', () => {
  it('sends a signed-out visitor to sign in and back to the course, without enrolling anyone', async () => {
    const res = await enrollForm(null);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/signin?next=${encodeURIComponent(href(slug))}`);
  });

  it('enrolls in one post, sends the learner back, and shows no progress yet', async () => {
    const sid = await learner().signIn();
    const res = await enrollForm(sid);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(href(slug));
    expect(await enrolledCourse(sid)).toMatchObject({
      progressLabel: `0 of ${lessons.length} lessons`,
      paceLabel: '3 lessons / week',
      statusKind: 'on_track',
      statusLabel: 'On track',
      quizLabel: null,
      resumeHref: lessonUrl(0),
      resumeLesson: 1,
    });
  });

  it('takes a target finish date instead of a weekly pace', async () => {
    const sid = await learner().signIn();
    const date = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10);
    expect((await enrollForm(sid, { pace: 'target', date })).status).toBe(303);
    const view = await enrolledCourse(sid);
    expect(view.finishLabel).toMatch(/^Finish by [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
    expect(view.paceLabel).toMatch(/^Target /);
  });

  it('keeps one enrollment when posted twice, with the latest pace and the first start time', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    await enrollForm(sid);
    const user = await userIdOf(person.sub);
    await env.DB.prepare(`UPDATE enrollment SET started_at = 1000 WHERE user_id = ?1`).bind(user).run();
    await enrollForm(sid, { lessons: '5' });
    const rows = await env.DB.prepare(`SELECT started_at FROM enrollment WHERE user_id = ?1`).bind(user).all<{ started_at: number }>();
    expect(rows.results.map((r) => r.started_at)).toEqual([1000]);
    expect((await enrolledCourse(sid)).paceLabel).toBe('5 lessons / week');
  });

  it('refuses a pace that is not a number of lessons from 1 to 21 or a date that is not today or later', async () => {
    const sid = await learner().signIn();
    const yesterday = new Date(Date.now() - DAY).toISOString().slice(0, 10);
    const bad: Record<string, string>[] = [
      { lessons: '0' },
      { lessons: '22' },
      { lessons: '2.5' },
      { lessons: '' },
      { pace: 'sometimes' },
      { pace: 'target', date: yesterday },
      { pace: 'target', date: '2099-02-31' },
      { pace: 'target', date: 'tomorrow' },
    ];
    for (const fields of bad) expect((await enrollForm(sid, fields)).status, JSON.stringify(fields)).toBe(400);
    expect((await snapshot(sid) as { course: unknown }).course, 'nothing was saved').toBeNull();
  });

  it('answers 404 for a course that does not exist and never sends the learner off the site', async () => {
    const sid = await learner().signIn();
    expect((await enrollForm(sid, { course: 'no-such-course' })).status).toBe(404);
    const res = await enrollForm(sid, { next: '//evil.example' });
    expect(res.headers.get('location')).toBe(href(slug));
  });

  it('refuses a form posted from another site, and accepts the same form from this one', async () => {
    const sid = await learner().signIn();
    const body = new URLSearchParams({ course: slug, pace: 'per-week', lessons: '3' });
    const cross = await app('/learning/enroll', {
      method: 'POST',
      headers: { origin: 'http://evil.example', cookie: sid, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    expect(cross.status).toBe(403);
    expect((await snapshot(sid) as { course: unknown }).course).toBeNull();
    expect((await enrollForm(sid)).status).toBe(303);
  });
});

describe('saving progress', () => {
  it('remembers the last block read and resumes there', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    expect((await report(sid, 1, { kind: 'read', block: 'scaling' })).status).toBe(204);
    expect((await report(sid, 1, { kind: 'read', block: 'tradeoff' })).status).toBe(204);
    const view = await enrolledCourse(sid);
    expect(view.resumeHref).toBe(lessonUrl(1, 'tradeoff'));
    expect(view.resumeLabel).toBe(`Lesson 2 of ${lessons.length} · ${lessons[1]!.title}`);
    expect(view.lessons.map((l) => l.state)).toEqual(['not_started', 'in_progress', 'not_started']);
  });

  it('marks a lesson complete, counts it, and keeps it complete when the learner reads on', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    await report(sid, 0, { kind: 'read', block: 'rule' });
    expect((await report(sid, 0, { kind: 'complete' })).status).toBe(204);
    await report(sid, 0, { kind: 'read', block: 'loop' });
    const view = await enrolledCourse(sid);
    expect(view.progressLabel).toBe(`1 of ${lessons.length} lessons`);
    expect(view.percent).toBe(33);
    expect(view.lessons[0]!.state).toBe('complete');
    expect(view.resumeHref, 'a read on a completed lesson does not pull the resume point back to it').toBe(lessonUrl(1));
  });

  it('resumes at the start of the next lesson after the learner completes the one they were reading', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    await report(sid, 0, { kind: 'read', block: 'rule' });
    expect((await enrolledCourse(sid)).resumeHref).toBe(lessonUrl(0, 'rule'));
    await report(sid, 0, { kind: 'complete' });
    const view = await enrolledCourse(sid);
    expect(view.resumeHref).toBe(lessonUrl(1));
    expect(view.resumeHref).not.toContain('#');
    expect(view.resumeLesson).toBe(2);
  });

  it('keeps the first completion date when a lesson is marked complete again', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    await enrollForm(sid);
    await report(sid, 0, { kind: 'complete' });
    await env.DB.prepare(`UPDATE progress SET completed_at = 1234 WHERE user_id = ?1`).bind(await userIdOf(person.sub)).run();
    await report(sid, 0, { kind: 'complete' });
    const row = await env.DB.prepare(`SELECT completed_at FROM progress WHERE user_id = ?1`).bind(await userIdOf(person.sub)).first<{ completed_at: number }>();
    expect(row?.completed_at).toBe(1234);
  });

  it('shows the same progress on a second device that signs in with the same Google account', async () => {
    const { person, signIn: laptop } = learner();
    const sid = await laptop();
    await enrollForm(sid);
    await report(sid, 0, { kind: 'complete' });
    await report(sid, 1, { kind: 'read', block: 'start' });
    const phone = await signIn(google.person({ sub: person.sub, email: person.email, name: person.name }));
    expect(phone).not.toBe(sid);
    expect(await snapshot(phone)).toEqual(await snapshot(sid));
    expect((await enrolledCourse(phone)).resumeHref).toBe(lessonUrl(1, 'start'));
  });
});

describe('quiz attempts', () => {
  it('records every attempt and shows accuracy over all of them', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    await enrollForm(sid);
    const item = quizItem(0).id;
    await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item, chosen: 'B' });
    await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item, chosen: quizItem(0).correct });
    expect((await enrolledCourse(sid)).quizLabel).toBe('Quiz 50%');
    expect(await attempts(person.sub)).toBe(2);
  });

  it('decides correctness from the quiz, not from what the browser claims', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    const wrong = quizItem(0).correct === 'A' ? 'B' : 'A';
    const res = await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(0).id, chosen: wrong, correct: true });
    expect(res.status).toBe(204);
    expect((await enrolledCourse(sid)).quizLabel).toBe('Quiz 0%');
  });

  it('counts a retried attempt once, and keeps two learners with the same attempt id apart', async () => {
    const first = learner();
    const second = learner();
    const a = await first.signIn();
    const b = await second.signIn();
    await enrollForm(a);
    await enrollForm(b);
    const attemptId = crypto.randomUUID();
    const event = { kind: 'attempt', attemptId, item: quizItem(0).id, chosen: quizItem(0).correct };
    expect((await report(a, 0, event)).status).toBe(204);
    expect((await report(a, 0, event)).status, 'the retry is accepted').toBe(204);
    expect((await report(b, 0, event)).status).toBe(204);
    expect(await attempts(first.person.sub)).toBe(1);
    expect(await attempts(second.person.sub), 'the other learner is not blocked by the id').toBe(1);
  });
});

describe('refusing bad writes', () => {
  it('answers 401 with no session', async () => {
    expect((await report(null, 0, { kind: 'complete' })).status).toBe(401);
  });

  it('answers 409 before the learner has enrolled, and saves nothing', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    expect((await report(sid, 0, { kind: 'read', block: 'rule' })).status).toBe(409);
    expect((await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(0).id, chosen: 'A' })).status).toBe(409);
    expect(await attempts(person.sub)).toBe(0);
    const rows = await env.DB.prepare(`SELECT count(*) AS n FROM progress WHERE user_id = ?1`).bind(await userIdOf(person.sub)).first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });

  it('answers 404 for a lesson that does not exist, and for a quiz item that belongs to another lesson', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    const unknown = await json('/api/progress', sid, { lesson: `${slug}/v9/step-size`, event: { kind: 'complete' } });
    expect(unknown.status).toBe(404);
    const otherLesson = await report(sid, 2, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(0).id, chosen: 'A' });
    expect(otherLesson.status).toBe(404);
    const noItem = await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item: 'no-such-item', chosen: 'A' });
    expect(noItem.status).toBe(404);
  });

  it('answers 404 for a block that is not in the lesson, and saves nothing', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    await enrollForm(sid);
    expect((await report(sid, 0, { kind: 'read', block: 'no-such-block' })).status).toBe(404);
    expect((await report(sid, 0, { kind: 'read', block: 'scaling' })).status, 'a block of another lesson').toBe(404);
    const rows = await env.DB.prepare(`SELECT count(*) AS n FROM progress WHERE user_id = ?1`).bind(await userIdOf(person.sub)).first<{ n: number }>();
    expect(rows?.n).toBe(0);
    expect((await report(sid, 0, { kind: 'read', block: 'rule' })).status).toBe(204);
  });

  it('answers 415 to a body that is not JSON, and 400 to one that is not a progress event', async () => {
    const sid = await learner().signIn();
    await enrollForm(sid);
    const text = await json('/api/progress', sid, JSON.stringify({ lesson: lessonId(0), event: { kind: 'complete' } }), 'text/plain');
    expect(text.status).toBe(415);
    const form = await json('/api/progress', sid, 'lesson=x', 'application/x-www-form-urlencoded');
    expect(form.status).toBe(415);
    for (const body of ['not json', '{}', { lesson: lessonId(0), event: { kind: 'explode' } }, { lesson: lessonId(0), event: { kind: 'read', block: 'Bad Block!' } }, { lesson: lessonId(0), event: { kind: 'attempt', attemptId: 'x', item: 'a', chosen: 'A' } }, { lesson: lessonId(0), event: { kind: 'attempt', attemptId: crypto.randomUUID(), item: 'a', chosen: 'E' } }]) {
      expect((await json('/api/progress', sid, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it('does not let one learner write progress for another', async () => {
    const owner = learner();
    const ownerSid = await owner.signIn();
    await enrollForm(ownerSid);
    const other = await learner().signIn();
    expect((await report(other, 0, { kind: 'complete' })).status).toBe(409);
    expect((await enrolledCourse(ownerSid)).lessons[0]!.state).toBe('not_started');
  });
});

describe('what progress points at', () => {
  it('stores each row against the exact lesson and quiz item the page showed', async () => {
    const { person, signIn: login } = learner();
    const sid = await login();
    await enrollForm(sid);
    await report(sid, 1, { kind: 'read', block: 'start' });
    await report(sid, 1, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(1).id, chosen: 'A' });
    const user = await userIdOf(person.sub);
    const progress = await env.DB.prepare(`SELECT lesson_id FROM progress WHERE user_id = ?1`).bind(user).all<{ lesson_id: string }>();
    const quiz = await env.DB.prepare(`SELECT quiz_item_id FROM quiz_attempt WHERE user_id = ?1`).bind(user).all<{ quiz_item_id: string }>();
    expect(progress.results.map((r) => r.lesson_id)).toEqual([lessonId(1)]);
    expect(quiz.results.map((r) => r.quiz_item_id)).toEqual([`${lessonId(1)}#${quizItem(1).id}`]);
  });
});

