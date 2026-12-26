import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { CourseSlug, DraftCourse, LessonSlug, type VerifiedCourse, lessonRowId, millis } from '~/domain';
import { courseStatements, currentLesson, importDraft, publishedContent, publishedCourse, publishedLesson, runStatements, searchChunks, upsertGoogleUser } from '~/store';
import { SEED_PUBLISHED_AT, SEED_VERSION, seedCourse } from '../../seed';
import { draftCourse } from '../http/creator';

const seed = seedCourse('gradient-descent-primer');
const SEED = seed!.meta.slug;
const doc = seed!.sources[0]!;
const chunk = (needle: string) => doc.chunks.find((c) => c.md.includes(needle))!;
const lessonOf = (slug: string) => seed!.lessons.find((l) => l.slug === slug)!;
const verdictsOf = (slug: string) => seed!.verification.lessons.find((l) => l.lesson === slug)!;

const hitsOf = async (course: string, query: string, limit = 5) => {
  const res = await searchChunks(env.DB, CourseSlug.parse(course), query, limit);
  if (res.kind !== 'hits') throw new Error(`expected hits for "${query}", got ${res.kind}`);
  return res.hits;
};

beforeAll(async () => {
  const owner = (await upsertGoogleUser(env.DB, { sub: 'search-draft', email: 'search@example.com', name: 'Searcher' }, millis(1))).id;
  const raw = draftCourse('search-draft');
  raw.sources[0]!.chunks[0]!.md = 'The quokka theorem bounds every wallaby.';
  expect((await importDraft(env.DB, owner, DraftCourse.parse(raw), 'import')).kind).toBe('created');
});

describe('searching the chunks of a published course', () => {
  it('finds a phrase from a chunk and cites it with the chunk id and page', async () => {
    const target = chunk('learning rate');
    const [top] = await hitsOf(SEED, 'step size or learning rate');
    expect(top).toMatchObject({
      chunkId: target.id,
      page: target.page,
      kind: target.kind,
      doc: doc.title,
      md: target.md,
      flags: [],
      citation: `[${target.id}, p. ${target.page}]`,
    });
    expect(top!.snippet).toContain('«');
  });

  it('still hits when the query is a whole question whose other words appear nowhere in the chunk', async () => {
    const hits = await hitsOf(SEED, 'Why does the learning rate matter for xylophones?');
    expect(hits.map((h) => h.chunkId)).toContain(chunk('learning rate').id);
  });

  it('returns at most the requested number of hits', async () => {
    expect(await hitsOf(SEED, 'the gradient', 2)).toHaveLength(2);
  });

  it('returns no hits for words that no chunk has', async () => {
    expect(await searchChunks(env.DB, CourseSlug.parse(SEED), 'quokka', 5)).toEqual({ kind: 'hits', hits: [] });
  });

  it('says there are no terms when the query has no letters or digits', async () => {
    expect(await searchChunks(env.DB, CourseSlug.parse(SEED), '"- ?!"', 5)).toEqual({ kind: 'no_terms' });
  });

  it('says there is no such course for an unknown slug', async () => {
    expect(await searchChunks(env.DB, CourseSlug.parse('no-such-course'), 'gradient', 5)).toEqual({ kind: 'no_such_course' });
  });

  it('does not return the chunks of a draft course', async () => {
    expect(await searchChunks(env.DB, CourseSlug.parse('search-draft'), 'quokka', 5)).toEqual({ kind: 'no_such_course' });
    expect(await searchChunks(env.DB, CourseSlug.parse(SEED), 'quokka', 5)).toEqual({ kind: 'hits', hits: [] });
  });
});

describe('finding the current row of a lesson', () => {
  const SLUG = 'two-versions';
  const build = (lessons: string[]): VerifiedCourse => ({
    ...seed!,
    meta: { ...seed!.meta, slug: SLUG as never },
    lessons: lessons.map((s) => ({ ...lessonOf(s), prerequisites: [] })),
    verification: { ...seed!.verification, lessons: lessons.map(verdictsOf) },
  });
  const publish = (version: number, lessons: string[]) =>
    runStatements(env.DB, courseStatements({ kind: 'seed', course: build(lessons), version, publishedAt: SEED_PUBLISHED_AT + version }));
  const lesson = (course: string, slug: string) => currentLesson(env.DB, CourseSlug.parse(course), LessonSlug.parse(slug));

  it('names the seed lesson on the seed version', async () => {
    expect(await lesson(SEED, 'step-size')).toBe(lessonRowId(SEED as never, SEED_VERSION, 'step-size' as never));
  });

  it('is null for an unknown lesson and an unknown course', async () => {
    expect(await lesson(SEED, 'no-such-lesson')).toBeNull();
    expect(await lesson('no-such-course', 'step-size')).toBeNull();
  });

  it('follows the current version and drops a lesson the new version removed', async () => {
    await publish(1, ['what-is-gradient-descent', 'momentum']);
    expect(await lesson(SLUG, 'momentum')).toBe(lessonRowId(SLUG as never, 1, 'momentum' as never));
    await publish(2, ['what-is-gradient-descent']);
    expect(await lesson(SLUG, 'what-is-gradient-descent')).toBe(lessonRowId(SLUG as never, 2, 'what-is-gradient-descent' as never));
    expect(await lesson(SLUG, 'momentum')).toBeNull();
  });

  it('is null for a lesson of a draft course', async () => {
    expect(await lesson('search-draft', 'one')).toBeNull();
  });
});

describe('reading a published course', () => {
  it('includes the seed course, marked as seed, with its version and per-lesson counts', async () => {
    const course = await publishedCourse(env.DB, SEED);
    expect(course).toMatchObject({ slug: SEED, title: seed!.meta.title, seed: true, version: SEED_VERSION });
    expect(course!.lessons.map((l) => l.slug)).toEqual(seed!.lessons.map((l) => l.slug));
    const total = course!.lessons.reduce((n, l) => n + l.counts.supported + l.counts.unsupported, 0);
    expect(total).toBe(course!.counts.supported + course!.counts.unsupported);
    const stepSize = course!.lessons.find((l) => l.slug === 'step-size')!;
    const expected = verdictsOf('step-size');
    expect(stepSize.counts.supported).toBe(expected.claims.filter((c) => c.label === 'supported').length);
    expect(stepSize.counts.unverifiedEquations).toBe(expected.equations.filter((e) => e.status !== 'verbatim').length);
  });

  it('includes a seed lesson and a missing one is null', async () => {
    expect(await publishedLesson(env.DB, SEED, 'step-size')).toMatchObject({ course: { seed: true, version: SEED_VERSION }, lesson: { slug: 'step-size' } });
    expect(await publishedLesson(env.DB, SEED, 'nope')).toBeNull();
    expect(await publishedCourse(env.DB, 'nope')).toBeNull();
    expect(await publishedCourse(env.DB, 'search-draft')).toBeNull();
  });

  it('loads the whole course with the same lessons a lesson-by-lesson read gives', async () => {
    const content = await publishedContent(env.DB, SEED);
    expect(content!.lessons.map((l) => l.lesson.slug)).toEqual(seed!.lessons.map((l) => l.slug));
    for (const l of content!.lessons) {
      const single = await publishedLesson(env.DB, SEED, l.lesson.slug);
      expect(l.lesson).toEqual(single!.lesson);
      expect(l.verification).toEqual(single!.verification);
      expect([...l.passages.keys()].sort()).toEqual([...single!.passages.keys()].sort());
    }
    expect(await publishedContent(env.DB, 'nope')).toBeNull();
  });
});
