import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type VerifiedCourse, lessonRowId } from '~/domain';
import { href } from '~/reader';
import { courseStatements, runStatements } from '~/store';
import { SEED_PUBLISHED_AT, seedCourse } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { json, signIn } from '../support';
import { enrollForm, enrolledCourse, userIdOf } from './learner';

const SLUG = 'versioned-course';
const base = seedCourse('gradient-descent-primer');

const lesson = (slug: string) => base!.lessons.find((l) => l.slug === slug)!;
const verdicts = (slug: string) => base!.verification.lessons.find((l) => l.lesson === slug)!;

function build(slugs: readonly string[], renames: Record<string, string> = {}): VerifiedCourse {
  const as = (s: string) => renames[s] ?? s;
  return {
    ...base!,
    meta: { ...base!.meta, slug: SLUG as never, title: 'Versioned course' },
    lessons: slugs.map((s) => ({ ...lesson(s), slug: as(s) as never, prerequisites: [] })),
    verification: { ...base!.verification, lessons: slugs.map((s) => ({ ...verdicts(s), lesson: as(s) as never })) },
  };
}

const v1 = build(['what-is-gradient-descent', 'step-size', 'momentum']);
const v2 = build(['what-is-gradient-descent', 'step-size', 'momentum'], { momentum: 'adam' });
const publish = (course: VerifiedCourse, version: number) =>
  runStatements(env.DB, courseStatements({ kind: 'seed', course, version, publishedAt: SEED_PUBLISHED_AT + version }));
const id = (version: number, slug: string) => lessonRowId(SLUG as never, version, slug as never);

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

describe('a learner who studied an older version of a course', () => {
  it('keeps rows against the version they studied, and counts shared lessons on the new version by slug', async () => {
    await publish(v1, 1);
    const person = google.person();
    const sid = await signIn(person);
    await enrollForm(sid, { course: SLUG });
    const write = (version: number, slug: string, event: object) => json('/api/progress', sid, { lesson: id(version, slug), event });
    expect((await write(1, 'what-is-gradient-descent', { kind: 'complete' })).status).toBe(204);
    expect((await write(1, 'momentum', { kind: 'complete' })).status).toBe(204);
    expect((await write(1, 'step-size', { kind: 'read', block: 'tradeoff' })).status).toBe(204);

    await publish(v2, 2);

    const rows = await env.DB.prepare(`SELECT lesson_id FROM progress WHERE user_id = ?1 ORDER BY lesson_id`).bind(await userIdOf(person.sub)).all<{ lesson_id: string }>();
    expect(rows.results.map((r) => r.lesson_id), 'rows still point at version 1').toEqual(
      ['what-is-gradient-descent', 'momentum', 'step-size'].map((s) => id(1, s)).sort(),
    );
    const view = await enrolledCourse(sid, SLUG);
    expect(view.lessons).toEqual([
      { slug: 'what-is-gradient-descent', state: 'complete' },
      { slug: 'step-size', state: 'in_progress' },
      { slug: 'adam', state: 'not_started' },
    ]);
    expect(view.progressLabel, 'the dropped lesson counts for nothing').toBe('1 of 3 lessons');
    expect(view.resumeHref, 'the current URL for the slug, at the block read on the old version').toBe(href(SLUG as never, 'step-size' as never, 'tradeoff' as never));
  });

  it('writes from a page of the old version still land on that version after the course moved on', async () => {
    await publish(v1, 1);
    await publish(v2, 2);
    const person = google.person();
    const sid = await signIn(person);
    await enrollForm(sid, { course: SLUG });
    const res = await json('/api/progress', sid, { lesson: id(1, 'step-size'), event: { kind: 'complete' } });
    expect(res.status).toBe(204);
    const row = await env.DB.prepare(`SELECT lesson_id FROM progress WHERE user_id = ?1`).bind(await userIdOf(person.sub)).first<{ lesson_id: string }>();
    expect(row?.lesson_id).toBe(id(1, 'step-size'));
    expect((await enrolledCourse(sid, SLUG)).lessons[1]!.state).toBe('complete');
  });
});
