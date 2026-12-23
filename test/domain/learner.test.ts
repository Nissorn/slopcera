import { describe, expect, it } from 'vitest';
import { type BlockId, type CourseId, type CourseSlug, type IsoDate, type LessonSlug, type Millis, type Pace, courseProgress, millis, paceFromChoice, paceStatus } from '~/domain';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const T0 = Date.UTC(2026, 2, 1);
const at = (offset: number): Millis => millis(T0 + offset);
const day = (s: string) => s as IsoDate;
const perWeek = (lessons: number, setAt = 0): Pace => ({ kind: 'per-week', lessons, setAt: at(setAt) });
const target = (date: string, setAt = 0): Pace => ({ kind: 'target', date: day(date), setAt: at(setAt) });
const done = (...offsets: number[]) => offsets.map(at);

function kind(pace: Pace, completed: readonly Millis[], total: number, now: number) {
  return paceStatus({ pace, completedAt: completed, total, now: at(now) }).kind;
}

describe('paceStatus with lessons per week', () => {
  const pace = perWeek(2);

  it('is on track at enrollment and names the finish day the pace implies', () => {
    expect(paceStatus({ pace, completedAt: [], total: 8, now: at(0) })).toEqual({ kind: 'on_track', finishBy: day('2026-03-29') });
  });

  it('is behind once a learner is a full lesson short of the lessons the pace expects', () => {
    expect(kind(pace, [], 8, WEEK), 'two expected, none done').toBe('behind');
    expect(kind(pace, done(1), 8, WEEK), 'two expected, one done').toBe('behind');
    expect(kind(pace, [], 8, 3.5 * DAY), 'one expected, none done').toBe('behind');
  });

  it('is on track within one lesson of the pace in either direction', () => {
    expect(kind(pace, [], 8, DAY), 'less than a lesson expected so far').toBe('on_track');
    expect(kind(pace, done(1, 2), 8, WEEK), 'two expected, two done').toBe('on_track');
    expect(kind(pace, done(1, 2, 3), 8, WEEK + DAY), 'about 2.3 expected, three done').toBe('on_track');
  });

  it('is ahead once a learner is a full lesson past the pace', () => {
    expect(kind(pace, done(1, 2, 3), 8, WEEK), 'two expected, three done').toBe('ahead');
    expect(kind(pace, done(1, 2), 8, 1000), 'two done on the first day').toBe('ahead');
  });

  it('counts completions before the pace was set as a head start, not as being ahead', () => {
    const later = perWeek(1, 10 * DAY);
    const before = done(1, 2);
    expect(paceStatus({ pace: later, completedAt: before, total: 4, now: at(10 * DAY) })).toEqual({
      kind: 'on_track',
      finishBy: day('2026-03-25'),
    });
    expect(kind(later, before, 4, 12 * DAY), 'two days into a one-a-week pace').toBe('on_track');
    expect(kind(later, before, 4, 10 * DAY + 2 * WEEK), 'nothing done in two weeks').toBe('behind');
    expect(kind(later, [...before, at(10 * DAY + 1), at(10 * DAY + 2)], 6, 10 * DAY + 3), 'two more done right away').toBe('ahead');
  });

  it('never expects more than the course holds', () => {
    expect(kind(pace, done(1, 2, 3), 4, 50 * WEEK)).toBe('behind');
  });
});

describe('paceStatus with a target date', () => {
  const pace = target('2026-03-10');

  it('names the target date as the finish day', () => {
    expect(paceStatus({ pace, completedAt: [], total: 10, now: at(0) })).toEqual({ kind: 'on_track', finishBy: day('2026-03-10') });
  });

  it('spreads the lessons evenly from the day the pace was set to the end of the target day', () => {
    const halfway = 5 * DAY;
    expect(kind(pace, done(1, 2, 3, 4, 5), 10, halfway)).toBe('on_track');
    expect(kind(pace, done(1, 2, 3, 4, 5, 6), 10, halfway)).toBe('ahead');
    expect(kind(pace, done(1, 2, 3, 4), 10, halfway)).toBe('behind');
  });

  it('counts the target day in full', () => {
    const lateOnTargetDay = 9 * DAY + 23 * 3_600_000;
    expect(kind(pace, done(1, 2, 3, 4, 5, 6, 7, 8, 9), 10, lateOnTargetDay)).toBe('on_track');
    expect(kind(pace, done(1, 2, 3, 4, 5, 6, 7, 8, 9), 10, 10 * DAY)).toBe('behind');
  });

  it('is behind when the date has passed with lessons left', () => {
    expect(kind(pace, done(1), 10, 30 * DAY)).toBe('behind');
  });

  it('is behind on the evening of a target day set that same day with lessons left', () => {
    const sameDay = target('2026-03-01', 8 * 3_600_000);
    expect(kind(sameDay, [], 1, 24 * 3_600_000)).toBe('behind');
  });
});

describe('paceStatus when the course is complete', () => {
  it('is finished on the day of the last completion, whatever the pace', () => {
    const lastDone = 20 * DAY + 3_600_000;
    expect(paceStatus({ pace: perWeek(1), completedAt: done(DAY, lastDone, 3 * DAY), total: 3, now: at(100 * DAY) })).toEqual({
      kind: 'finished',
      on: day('2026-03-21'),
    });
    expect(kind(target('2026-03-02'), done(DAY), 1, 100 * DAY), 'a missed target date does not matter').toBe('finished');
  });
});

describe('courseProgress', () => {
  const course = { id: 'c' as CourseId, slug: 'c' as CourseSlug, title: 'C' };
  const lessonSlug = (s: string) => s as LessonSlug;
  const current = [
    { slug: lessonSlug('one'), title: 'One', position: 1 },
    { slug: lessonSlug('two'), title: 'Two', position: 2 },
    { slug: lessonSlug('three'), title: 'Three', position: 3 },
  ];
  const row = (slug: string, o: { status?: 'in_progress' | 'complete'; block?: string | null; completedAt?: number | null; updatedAt: number }) => ({
    slug: lessonSlug(slug),
    status: o.status ?? 'in_progress',
    lastBlock: (o.block ?? null) as BlockId | null,
    completedAt: o.completedAt === undefined || o.completedAt === null ? null : at(o.completedAt),
    updatedAt: at(o.updatedAt),
  });
  const build = (rows: ReturnType<typeof row>[], quiz = { attempts: 0, correct: 0 }, now = 2 * DAY) =>
    courseProgress({ enrollment: { course, pace: perWeek(3), startedAt: at(0) }, current, rows, quiz, now: at(now) });

  it('starts at the first lesson with no block when nothing was read', () => {
    const p = build([]);
    expect(p.lessons.map((l) => l.state)).toEqual(['not_started', 'not_started', 'not_started']);
    expect(p.completed).toBe(0);
    expect(p.resume).toMatchObject({ slug: 'one', position: 1, block: null });
  });

  it('resumes at the most recently updated lesson and its last block', () => {
    const p = build([
      row('one', { status: 'complete', completedAt: 100, updatedAt: 200, block: 'a' }),
      row('two', { block: 'b2', updatedAt: 500 }),
    ]);
    expect(p.lessons.map((l) => l.state)).toEqual(['complete', 'in_progress', 'not_started']);
    expect(p.completed).toBe(1);
    expect(p.resume).toMatchObject({ slug: 'two', position: 2, title: 'Two', block: 'b2' });
  });

  it('resumes at the next unfinished lesson, with no block, once the last-touched lesson is complete', () => {
    const p = build([row('one', { status: 'complete', completedAt: 100, updatedAt: 200, block: 'a' })]);
    expect(p.resume).toMatchObject({ slug: 'two', position: 2, title: 'Two', block: null });
  });

  it('skips lessons that are already complete when looking for the next unfinished one', () => {
    const p = build([
      row('two', { status: 'complete', completedAt: 100, updatedAt: 100 }),
      row('one', { status: 'complete', completedAt: 200, updatedAt: 200, block: 'a' }),
    ]);
    expect(p.resume).toMatchObject({ slug: 'three', block: null });
  });

  it('wraps to the first unfinished lesson when none after the last-touched complete lesson is left', () => {
    const p = build([
      row('one', { block: 'a', updatedAt: 100 }),
      row('three', { status: 'complete', completedAt: 200, updatedAt: 200, block: 'z' }),
    ]);
    expect(p.resume).toMatchObject({ slug: 'one', position: 1, block: null });
  });

  it('counts a lesson complete when any version of it is complete, using the earliest completion date', () => {
    const rows = [
      row('one', { status: 'complete', completedAt: 5 * DAY, updatedAt: 5 * DAY }),
      row('one', { status: 'complete', completedAt: 1 * DAY, updatedAt: 1 * DAY }),
      row('two', { updatedAt: 3 * DAY }),
      row('two', { status: 'complete', completedAt: 2 * DAY, updatedAt: 2 * DAY }),
    ];
    const p = build(rows, undefined, 8 * DAY);
    expect(p.lessons.map((l) => l.state)).toEqual(['complete', 'complete', 'not_started']);
    const early = courseProgress({
      enrollment: { course, pace: perWeek(1, 3 * DAY), startedAt: at(0) },
      current,
      rows,
      quiz: { attempts: 0, correct: 0 },
      now: at(3 * DAY),
    });
    expect(early.status, 'both completions came before the pace was set, so they are a head start').toMatchObject({ kind: 'on_track' });
  });

  it('ignores progress on a lesson that the current version dropped', () => {
    const p = build([row('gone', { status: 'complete', completedAt: 1, updatedAt: 900, block: 'x' }), row('one', { updatedAt: 10 })]);
    expect(p.completed).toBe(0);
    expect(p.resume).toMatchObject({ slug: 'one' });
  });

  it('is finished with the date of the last completion when every lesson is complete', () => {
    const p = build([
      row('one', { status: 'complete', completedAt: 1, updatedAt: 1 }),
      row('two', { status: 'complete', completedAt: 2, updatedAt: 2 }),
      row('three', { status: 'complete', completedAt: DAY + 5, updatedAt: DAY + 5, block: 'z' }),
    ]);
    expect(p.status).toEqual({ kind: 'finished', on: day('2026-03-02') });
    expect(p.resume).toMatchObject({ slug: 'three', block: 'z' });
  });

  it('dates activity by the latest progress, or by enrollment when nothing was read', () => {
    expect(build([]).activeAt).toBe(at(0));
    expect(build([row('two', { updatedAt: 777 })]).activeAt).toBe(at(777));
  });

  it('passes the quiz totals through', () => {
    expect(build([], { attempts: 4, correct: 3 }).quiz).toEqual({ attempts: 4, correct: 3 });
  });
});

describe('paceFromChoice', () => {
  const now = at(12 * 3600 * 1000);

  it('stamps a weekly choice with the moment it was made', () => {
    expect(paceFromChoice({ pace: 'per-week', lessons: 3 }, now)).toEqual({ kind: 'per-week', lessons: 3, setAt: now });
  });

  it('accepts a target of today or later and refuses one before today', () => {
    expect(paceFromChoice({ pace: 'target', date: day('2026-03-01') }, now)).toEqual({ kind: 'target', date: day('2026-03-01'), setAt: now });
    expect(paceFromChoice({ pace: 'target', date: day('2026-03-02') }, now)).not.toBeNull();
    expect(paceFromChoice({ pace: 'target', date: day('2026-02-28') }, now)).toBeNull();
  });
});
