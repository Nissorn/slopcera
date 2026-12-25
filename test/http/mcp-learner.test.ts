import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonalItem } from '~/domain';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { enrollForm, enrolledCourse, lessonId, lessons, quizItem, report, slug, snapshot } from './learner';
import { mcp, mcpOk, mintToken } from './mcp';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const L0 = lessons[0]!.slug;
const Q0 = quizItem(0).id;
const NOTE = quizItem(0).options.find((o) => o.misconception)!;
const WRONG = NOTE.id;

async function learner() {
  const sid = await signIn(google.person());
  return { sid, token: await mintToken(sid) };
}

const attempt = (token: string, extra: Record<string, unknown> = {}) =>
  mcpOk('record_quiz_attempt', { course: slug, lesson: L0, question: Q0, chosen: WRONG, ...extra }, token);
const webAttempt = (sid: string, chosen: string, attemptId: string = crypto.randomUUID()) =>
  report(sid, 0, { kind: 'attempt', attemptId, item: Q0, chosen });
const enrollment = async (sid: string) => {
  const snap = await snapshot(sid);
  return snap.signedIn ? snap.course : undefined;
};
const progress = async (token: string) => (await mcpOk('get_my_progress', { course: slug }, token)).courses[0];
const notes = async (sid: string): Promise<PersonalItem[]> =>
  ((await (await app(`/api/personal?lesson=${encodeURIComponent(lessonId(0))}`, { headers: { cookie: sid } })).json()) as { items: PersonalItem[] }).items;

describe('record_quiz_attempt', () => {
  it('answers a wrong choice with the compile-time misconception note, and enrolls a learner who is not enrolled', async () => {
    const { sid, token } = await learner();
    expect(await enrollment(sid)).toBeNull();

    const got = await attempt(token);
    expect(got).toMatchObject({
      correct: false,
      chosen: WRONG,
      answer: quizItem(0).correct,
      explanation: quizItem(0).explanation,
      likelyMisconception: NOTE.misconception!.note,
      enrolled: 'now',
    });
    expect(got.attempt_id).toMatch(/^[0-9a-f-]{36}$/);
    expect((await enrolledCourse(sid)).quizLabel).toBe('Quiz 0%');
    expect((await progress(token)).quiz).toEqual({ attempts: 1, correct: 0 });
  });

  it('answers a right choice with no misconception, and reports the learner as already enrolled the second time', async () => {
    const { token } = await learner();
    expect(await attempt(token, { chosen: quizItem(0).correct })).toMatchObject({ correct: true, likelyMisconception: null, enrolled: 'now' });
    expect((await attempt(token)).enrolled).toBe('already');
  });

  it('counts with web attempts in one total, on the dashboard and in get_my_progress', async () => {
    const { sid, token } = await learner();
    await attempt(token);
    expect((await webAttempt(sid, quizItem(0).correct)).status).toBe(204);

    expect((await progress(token)).quiz).toEqual({ attempts: 2, correct: 1 });
    expect((await enrolledCourse(sid)).quizLabel).toBe('Quiz 50%');
  });

  it('keeps the count when the same attempt_id is sent again, and returns the first answer\u2019s feedback', async () => {
    const { sid, token } = await learner();
    const first = await attempt(token);
    await webAttempt(sid, quizItem(0).correct);
    const again = await attempt(token, { attempt_id: first.attempt_id, chosen: quizItem(0).correct });
    expect(again.attempt_id).toBe(first.attempt_id);
    expect(again).toMatchObject({ correct: false, chosen: WRONG });
    expect((await progress(token)).quiz).toEqual({ attempts: 2, correct: 1 });
    expect((await enrolledCourse(sid)).quizLabel).toBe('Quiz 50%');
  });

  it('keeps the pace of a learner who enrolled at 5 lessons a week', async () => {
    const { sid, token } = await learner();
    expect((await enrollForm(sid, { lessons: '5' })).status).toBe(303);
    expect((await attempt(token)).enrolled).toBe('already');
    expect((await enrolledCourse(sid)).paceLabel).toBe('5 lessons / week');
  });

  it('enrolls at 3 lessons a week by default', async () => {
    const { sid, token } = await learner();
    await attempt(token);
    expect((await enrolledCourse(sid)).paceLabel).toBe('3 lessons / week');
  });

  it('refuses an unknown question, lesson, or course without enrolling anyone', async () => {
    const { sid, token } = await learner();
    for (const args of [{ question: 'no-such-question' }, { lesson: 'no-such-lesson' }, { course: 'no-such-course' }]) {
      const r = await mcp('record_quiz_attempt', { course: slug, lesson: L0, question: Q0, chosen: 'A', ...args }, token);
      expect(r.result!.isError, JSON.stringify(args)).toBe(true);
    }
    expect(await enrollment(sid)).toBeNull();
  });

  it('counts for the token\u2019s owner only', async () => {
    const mine = await learner();
    const theirs = await learner();
    await attempt(mine.token);
    expect(await mcpOk('get_my_progress', {}, theirs.token)).toEqual({ courses: [] });
  });
});

describe('record_lesson_complete', () => {
  it('shows the lesson complete on the dashboard, and repeating it changes nothing', async () => {
    const { sid, token } = await learner();
    expect(await mcpOk('record_lesson_complete', { course: slug, lesson: L0 }, token)).toMatchObject({ complete: true, enrolled: 'now' });
    const once = await enrolledCourse(sid);
    expect(once.lessons[0]).toEqual({ slug: L0, state: 'complete' });

    expect(await mcpOk('record_lesson_complete', { course: slug, lesson: L0 }, token)).toMatchObject({ complete: true, enrolled: 'already' });
    expect(await enrolledCourse(sid)).toEqual(once);
    expect((await progress(token)).completed).toBe(1);
  });

  it('agrees with a completion reported by the web', async () => {
    const { sid, token } = await learner();
    await enrollForm(sid);
    await report(sid, 1, { kind: 'complete' });
    await mcpOk('record_lesson_complete', { course: slug, lesson: L0 }, token);
    const view = await enrolledCourse(sid);
    const mine = await progress(token);
    expect(mine.lessons.map((l: { slug: string; state: string }) => ({ slug: l.slug, state: l.state }))).toEqual(view.lessons);
    expect(mine.completed).toBe(2);
  });

  it('refuses an unknown lesson and enrolls no one', async () => {
    const { sid, token } = await learner();
    const r = await mcp('record_lesson_complete', { course: slug, lesson: 'no-such-lesson' }, token);
    expect(r.result!.isError).toBe(true);
    expect(await enrollment(sid)).toBeNull();
  });
});

describe('get_my_progress', () => {
  it('lists nothing and enrolls no one for a learner who has not started', async () => {
    const { sid, token } = await learner();
    expect(await mcpOk('get_my_progress', {}, token)).toEqual({ courses: [] });
    expect(await enrollment(sid)).toBeNull();
  });
});

describe('add_note', () => {
  it('stores a note on the learner\u2019s copy with source mcp, anchored to the first block by default', async () => {
    const { sid, token } = await learner();
    const firstBlock = 'intro';
    const saved = await mcpOk('add_note', { course: slug, lesson: L0, md: 'Remember the minus sign.' }, token);
    expect(saved).toMatchObject({ kind: 'note', block: firstBlock });
    expect(await notes(sid)).toMatchObject([{ id: saved.id, kind: 'note', source: 'mcp', block: firstBlock, md: 'Remember the minus sign.' }]);
  });

  it('anchors to the block it names, and stores an addition as an agent addition', async () => {
    const { sid, token } = await learner();
    await mcpOk('add_note', { course: slug, lesson: L0, block: 'rule', md: 'Why the minus?', kind: 'addition' }, token);
    expect(await notes(sid)).toMatchObject([{ kind: 'agent_addition', source: 'mcp', block: 'rule', md: 'Why the minus?' }]);
  });

  it('keeps notes private to their author', async () => {
    const mine = await learner();
    const theirs = await learner();
    await mcpOk('add_note', { course: slug, lesson: L0, md: 'mine' }, mine.token);
    expect(await notes(theirs.sid)).toEqual([]);
  });

  it('refuses a block the lesson does not have, and an unknown lesson', async () => {
    const { sid, token } = await learner();
    const bad = await mcp('add_note', { course: slug, lesson: L0, block: 'no-such-block', md: 'x' }, token);
    expect(bad.result!.isError).toBe(true);
    expect(bad.result!.content[0]!.text).toContain('no-such-block');
    expect((await mcp('add_note', { course: slug, lesson: 'nope', md: 'x' }, token)).result!.isError).toBe(true);
    expect(await notes(sid)).toEqual([]);
  });

  it('leaves the shared lesson as it was', async () => {
    const { token } = await learner();
    const before = await mcpOk('get_lesson', { course: slug, lesson: L0 });
    await mcpOk('add_note', { course: slug, lesson: L0, md: 'a note', kind: 'addition' }, token);
    expect(await mcpOk('get_lesson', { course: slug, lesson: L0 })).toEqual(before);
  });
});
