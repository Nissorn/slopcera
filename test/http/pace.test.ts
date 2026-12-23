import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { DAY, backdateCompletions, backdatePace, enrollForm, enrolledCourse, lessons, report, userIdOf } from './learner';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

async function enrolledLearner(fields: Record<string, string> = {}) {
  const person = google.person();
  const sid = await signIn(person);
  await enrollForm(sid, fields);
  return { sid, sub: person.sub };
}

const completeLessons = async (sid: string, n: number) => {
  for (let i = 0; i < n; i++) await report(sid, i, { kind: 'complete' });
};

describe('pace status on a lessons-per-week pace', () => {
  it('is on track on the day of enrollment, and says which day a pace of one lesson a week finishes', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '1' });
    expect((await enrolledCourse(sid)).statusKind).toBe('on_track');
    const year = new Date().getUTCFullYear();
    await env.DB.prepare(`UPDATE enrollment SET pace_json = json_set(pace_json, '$.setAt', ?2) WHERE user_id = ?1`)
      .bind(await userIdOf(sub), Date.UTC(year, 0, 4))
      .run();
    expect((await enrolledCourse(sid)).finishLabel, 'three lessons at one a week, starting Jan 4').toBe('Finish by Jan 25');
  });

  it('is behind when the weeks that passed expect more lessons than were completed', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '3' });
    await completeLessons(sid, 1);
    await backdatePace(sub, 21);
    const view = await enrolledCourse(sid);
    expect(view.statusKind).toBe('behind');
    expect(view.statusLabel).toBe('Behind');
  });

  it('is on track when less than a lesson short of the pace so far', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '3' });
    await completeLessons(sid, 1);
    await backdatePace(sub, 3.5);
    expect((await enrolledCourse(sid)).statusKind).toBe('on_track');
  });

  it('is ahead when the learner has done a lesson more than the pace expects', async () => {
    const { sid } = await enrolledLearner({ lessons: '1' });
    await completeLessons(sid, 2);
    const view = await enrolledCourse(sid);
    expect(view.statusKind).toBe('ahead');
    expect(view.statusLabel).toBe('Ahead');
  });

  it('counts lessons finished before the pace was set as a head start, not as being ahead', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '1' });
    await completeLessons(sid, 1);
    await backdateCompletions(sub, 14);
    expect((await enrolledCourse(sid)).statusKind).toBe('on_track');
  });

  it('starts again from the learner\'s count when the pace changes', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '3' });
    await backdatePace(sub, 21);
    expect((await enrolledCourse(sid)).statusKind, 'three weeks at three a week with nothing done').toBe('behind');
    await enrollForm(sid, { lessons: '1' });
    expect((await enrolledCourse(sid)).statusKind).toBe('on_track');
  });

  it('keeps Behind when the same pace is saved again, so a re-post does not wipe the backlog', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '3' });
    await backdatePace(sub, 21);
    expect((await enrollForm(sid, { lessons: '3' })).status).toBe(303);
    expect((await enrolledCourse(sid)).statusKind).toBe('behind');
  });
});

describe('pace status on a target date', () => {
  const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

  it('keeps Behind when the same target date is saved again, and starts again on a different date', async () => {
    const date = inDays(30);
    const { sid, sub } = await enrolledLearner({ pace: 'target', date });
    await backdatePace(sub, 20);
    await enrollForm(sid, { pace: 'target', date });
    expect((await enrolledCourse(sid)).statusKind).toBe('behind');
    await enrollForm(sid, { pace: 'target', date: inDays(40) });
    expect((await enrolledCourse(sid)).statusKind).toBe('on_track');
  });

  it('is on track at the start, and behind once the days that passed expect a lesson that is not done', async () => {
    const { sid, sub } = await enrolledLearner({ pace: 'target', date: inDays(30) });
    const view = await enrolledCourse(sid);
    expect(view.statusKind).toBe('on_track');
    expect(view.finishLabel).toMatch(/^Finish by /);
    await backdatePace(sub, 20);
    expect((await enrolledCourse(sid)).statusKind, 'about 40% of the way with nothing done').toBe('behind');
    await completeLessons(sid, 1);
    expect((await enrolledCourse(sid)).statusKind, 'one done is within a lesson of the pace').toBe('on_track');
  });

  it('is behind once the date has passed with lessons left', async () => {
    const { sid, sub } = await enrolledLearner({ pace: 'target', date: inDays(5) });
    await env.DB.prepare(`UPDATE enrollment SET pace_json = ?2 WHERE user_id = ?1`)
      .bind(await userIdOf(sub), JSON.stringify({ kind: 'target', date: inDays(-2), setAt: Date.now() - 30 * DAY }))
      .run();
    expect((await enrolledCourse(sid)).statusKind).toBe('behind');
  });
});

describe('pace status when the course is done', () => {
  it('is finished, with the day of the last completion, once every lesson is complete', async () => {
    const { sid, sub } = await enrolledLearner({ lessons: '1' });
    await completeLessons(sid, lessons.length);
    await backdatePace(sub, 60);
    const view = await enrolledCourse(sid);
    expect(view.statusKind).toBe('finished');
    expect(view.statusLabel).toBe('Finished');
    expect(view.finishLabel).toMatch(/^Finished [A-Z][a-z]{2} \d{1,2}/);
    expect(view.percent).toBe(100);
  });
});
