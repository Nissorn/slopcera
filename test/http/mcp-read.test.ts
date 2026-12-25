import { describe, expect, it } from 'vitest';
import { summarize } from '~/domain';
import { course, lessons, quizItem, slug } from './learner';
import { mcp, mcpOk } from './mcp';

const chunkIds = new Set(course.sources.flatMap((s) => s.chunks.map((c) => c.id as string)));
const lessonSlug = (n: number) => lessons[n]!.slug;

describe('list_courses', () => {
  it('lists the seed course with its counts and a link, with no token', async () => {
    const { courses } = await mcpOk('list_courses');
    const card = courses.find((c: { slug: string }) => c.slug === slug);
    expect(card).toMatchObject({
      title: course.meta.title,
      lessonCount: lessons.length,
      counts: summarize(course.verification.lessons),
      url: `http://example.com/courses/${slug}/`,
    });
  });

  it('narrows by search phrase and tag', async () => {
    expect((await mcpOk('list_courses', { query: 'gradient' })).courses.map((c: { slug: string }) => c.slug)).toContain(slug);
    expect((await mcpOk('list_courses', { query: 'zzzqqq' })).courses).toEqual([]);
    expect((await mcpOk('list_courses', { tag: 'optimization' })).courses.map((c: { slug: string }) => c.slug)).toContain(slug);
    expect((await mcpOk('list_courses', { tag: 'no-such-tag' })).courses).toEqual([]);
  });
});

describe('get_course', () => {
  it('returns the lessons in order with prerequisites and counts', async () => {
    const found = await mcpOk('get_course', { course: slug });
    expect(found.title).toBe(course.meta.title);
    expect(found.lessons.map((l: { slug: string }) => l.slug)).toEqual(lessons.map((l) => l.slug));
    expect(found.lessons[1].prerequisites).toEqual(lessons[1]!.prerequisites);
    expect(found.counts).toEqual(summarize(course.verification.lessons));
  });

  it('answers an unknown course with an error that names it', async () => {
    const r = await mcp('get_course', { course: 'no-such-course' });
    expect(r.status).toBe(200);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('no-such-course');
  });
});

describe('get_lesson', () => {
  it('gives every sentence a status and cites, and keeps the answer key out', async () => {
    const found = await mcpOk('get_lesson', { course: slug, lesson: lessonSlug(0) });
    const sentences = found.blocks.filter((b: { kind: string }) => b.kind === 'prose').flatMap((b: { sentences: unknown[] }) => b.sentences);
    expect(sentences.length).toBeGreaterThan(0);
    for (const s of sentences as { status: string; cites: string[]; text: string }[]) {
      expect(['supported', 'unsupported', 'contradicted', 'accepted']).toContain(s.status);
      expect(s.text.length).toBeGreaterThan(0);
      for (const c of s.cites) expect(chunkIds.has(c), c).toBe(true);
    }
    const equation = found.blocks.find((b: { kind: string }) => b.kind === 'equation');
    expect(equation.status).toBe('verbatim');
    expect(found.passages.length).toBeGreaterThan(0);
    expect(found.quiz[0].options).toHaveLength(4);
    const wire = JSON.stringify(found);
    expect(wire).not.toContain(quizItem(0).explanation);
    expect(found.quiz[0]).not.toHaveProperty('answer');
    expect(wire).not.toContain('likelyMisconception');
  });

  it('answers an unknown lesson with an error', async () => {
    const r = await mcp('get_lesson', { course: slug, lesson: 'no-such-lesson' });
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('no-such-lesson');
  });

  it('answers a malformed slug without a server error', async () => {
    const r = await mcp('get_lesson', { course: 'Not A Slug', lesson: lessonSlug(0) });
    expect(r.status).toBe(200);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toMatch(/course/);
  });
});

describe('search_chunks', () => {
  it('returns passages with a citation, and each one is a real chunk of the course', async () => {
    const { passages } = await mcpOk('search_chunks', { course: slug, query: 'what does the momentum velocity accumulate?' });
    expect(passages.length).toBeGreaterThan(0);
    for (const p of passages) {
      expect(chunkIds.has(p.chunkId), p.chunkId).toBe(true);
      expect(p.page).toBeGreaterThan(0);
      expect(p.citation).toBe(`[${p.chunkId}, p. ${p.page}]`);
      expect(p.doc).toBe(course.sources[0]!.title);
      expect(p.flags).toEqual([]);
    }
    expect(passages[0].md).toContain('Momentum');
  });

  it('returns five passages by default, honors a limit, and refuses more than ten', async () => {
    const query = 'the step size and the gradient and momentum and the update';
    expect((await mcpOk('search_chunks', { course: slug, query })).passages).toHaveLength(5);
    expect((await mcpOk('search_chunks', { course: slug, query, limit: 2 })).passages).toHaveLength(2);
    const tooMany = await mcp('search_chunks', { course: slug, query, limit: 11 });
    expect(tooMany.result!.isError).toBe(true);
    expect(tooMany.result!.content[0]!.text).toContain('limit');
  });

  it('answers a query with no words, and an unknown course, with errors', async () => {
    expect((await mcp('search_chunks', { course: slug, query: '?!' })).result!.isError).toBe(true);
    const r = await mcp('search_chunks', { course: 'no-such-course', query: 'gradient' });
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('no-such-course');
  });
});

describe('get_verification', () => {
  it('gives the course counts and the counts of each lesson', async () => {
    const found = await mcpOk('get_verification', { course: slug });
    expect(found.counts).toEqual(summarize(course.verification.lessons));
    expect(found.lessons.map((l: { slug: string; counts: unknown }) => [l.slug, l.counts])).toEqual(
      course.verification.lessons.map((l) => [l.lesson, summarize([l])]),
    );
  });

  it('gives the status of every sentence, equation, and quiz item of a lesson', async () => {
    const found = await mcpOk('get_verification', { course: slug, lesson: lessonSlug(0) });
    const report = course.verification.lessons[0]!;
    expect(found.counts).toEqual(summarize([report]));
    expect(found.equations.map((e: { status: string }) => e.status)).toEqual(report.equations.map((e) => e.status));
    expect(found.quiz).toEqual(report.quizzes.map((q) => ({ id: q.quizItemId, solverAgrees: q.agrees })));
    expect(found.sentences.length).toBe(report.claims.filter((c) => !c.claimId.endsWith('#eq')).length);
    for (const s of found.sentences) expect(['supported', 'unsupported', 'contradicted', 'accepted']).toContain(s.status);
  });

  it('answers an unknown course with an error', async () => {
    expect((await mcp('get_verification', { course: 'no-such-course' })).result!.isError).toBe(true);
  });
});
