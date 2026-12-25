import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { scriptedJudge } from '~/ai';
import { type Block, BlockId, ChunkId, ClaimId, DraftCourse, LessonSlug, type QuizItem, QuizItemId, millis } from '~/domain';
import { checkDraftLesson, courseReview, draftLessonContext, importDraft, lessonReport, replaceDraftLesson, upsertGoogleUser } from '~/store';
import { publishDraft } from '~/store/drafts';
import { rawCourse } from '../domain/raw-course';

const P1 = 'abcdef12-p1-c0';
const P2 = 'abcdef12-p2-c1';
const NOW = 1_800_000_000_000;
const ONE = LessonSlug.parse('one');
const TWO = LessonSlug.parse('two');

const judge = scriptedJudge({
  labels: { [ClaimId.parse('intro#s0')]: 'supported', [ClaimId.parse('intro#s1')]: 'supported' },
  blind: { [QuizItemId.parse('q1')]: 'A' },
});

async function draft(lessons: 1 | 2) {
  const owner = (await upsertGoogleUser(env.DB, { sub: `rl-${crypto.randomUUID()}`, email: 'rl@example.com', name: 'Replacer' }, millis(1))).id;
  const slug = `rl-${crypto.randomUUID().slice(0, 8)}`;
  const { verification: _v, ...raw } = rawCourse();
  raw.meta.slug = slug;
  raw.lessons[0]!.allowedCites = [P1, P2];
  const course = DraftCourse.parse({ ...raw, lessons: raw.lessons.slice(0, lessons) });
  expect((await importDraft(env.DB, owner, course, 'pdf')).kind).toBe('created');
  return { owner, slug, course };
}

const states = async (owner: string, slug: string) =>
  Object.fromEntries((await courseReview(env.DB, owner, slug))!.lessons.map((l) => [l.slug, l.state]));

const rewritten = (course: DraftCourse): { blocks: Block[]; quiz: QuizItem[] } => {
  const [one] = course.lessons;
  return {
    blocks: one!.blocks.map((b) => (b.kind === 'prose' ? { ...b, md: 'Gradient descent walks against the gradient. It needs a step size.' } : b)),
    quiz: one!.quiz.map((q) => ({ ...q, stem: 'Which way does each step go?' })),
  };
};

describe('replacing one lesson of a draft', () => {
  it('turns only that lesson stale and leaves the others fresh, then fresh again after a new check', async () => {
    const { owner, slug, course } = await draft(2);
    for (const lesson of [ONE, TWO]) expect((await checkDraftLesson(env.DB, judge, owner, slug, lesson, NOW)).kind).toBe('checked');
    expect(await states(owner, slug)).toEqual({ one: 'fresh', two: 'fresh' });
    const before = await courseReview(env.DB, owner, slug);

    expect(await replaceDraftLesson(env.DB, owner, slug, ONE, rewritten(course), NOW)).toEqual({ kind: 'ok' });
    expect(await states(owner, slug)).toEqual({ one: 'stale', two: 'fresh' });
    expect((await courseReview(env.DB, owner, slug))!.rev).toBe(before!.rev + 1);
    const report = await lessonReport(env.DB, owner, slug, ONE);
    expect(report!.lesson.quiz[0]!.stem).toBe('Which way does each step go?');
    expect(report!.lesson.blocks[0]).toMatchObject({ md: 'Gradient descent walks against the gradient. It needs a step size.' });

    await checkDraftLesson(env.DB, judge, owner, slug, ONE, NOW);
    expect(await states(owner, slug)).toEqual({ one: 'fresh', two: 'fresh' });
  });

  it('replaces the quiz rows rather than adding to them', async () => {
    const { owner, slug, course } = await draft(1);
    await replaceDraftLesson(env.DB, owner, slug, ONE, rewritten(course), NOW);
    await replaceDraftLesson(env.DB, owner, slug, ONE, { ...rewritten(course), quiz: [] }, NOW);
    expect((await lessonReport(env.DB, owner, slug, ONE))!.lesson.quiz).toEqual([]);
  });

  it('forks a published course into a draft and leaves the published version as it was', async () => {
    const { owner, slug, course } = await draft(1);
    await checkDraftLesson(env.DB, judge, owner, slug, ONE, NOW);
    const rev = (await courseReview(env.DB, owner, slug))!.rev;
    expect(await publishDraft(env.DB, owner, slug, rev, NOW)).toEqual({ kind: 'published', version: 1 });
    expect(await courseReview(env.DB, owner, slug)).toMatchObject({ draft: false, version: 1 });

    expect(await replaceDraftLesson(env.DB, owner, slug, ONE, rewritten(course), NOW)).toEqual({ kind: 'ok' });
    expect(await courseReview(env.DB, owner, slug)).toMatchObject({ draft: true, version: 2, publishedVersion: 1 });
    expect(await states(owner, slug)).toEqual({ one: 'stale' });
    const published = await env.DB.prepare(`SELECT blocks_json FROM lesson WHERE id = ?1`).bind(`${slug}/v1/one`).first<{ blocks_json: string }>();
    expect(published!.blocks_json).toContain('Gradient descent walks downhill.');
  });

  it('refuses content the lesson schema or its allowed cites reject, and leaves the draft unchanged and unforked', async () => {
    const { owner, slug, course } = await draft(1);
    await checkDraftLesson(env.DB, judge, owner, slug, ONE, NOW);
    const rev = (await courseReview(env.DB, owner, slug))!.rev;
    await publishDraft(env.DB, owner, slug, rev, NOW);
    const good = rewritten(course);

    const empty = await replaceDraftLesson(env.DB, owner, slug, ONE, { ...good, blocks: [] }, NOW);
    expect(empty).toMatchObject({ kind: 'invalid', message: expect.stringContaining('blocks') });
    const stray = await replaceDraftLesson(
      env.DB, owner, slug, ONE,
      { ...good, blocks: good.blocks.map((b) => ({ ...b, cites: [ChunkId.parse('abcdef12-p9-c9')] })) },
      NOW,
    );
    expect(stray).toMatchObject({ kind: 'invalid', message: expect.stringContaining('abcdef12-p9-c9') });
    const orphan = await replaceDraftLesson(
      env.DB, owner, slug, ONE,
      { ...good, quiz: good.quiz.map((q) => ({ ...q, options: q.options.map((o) => (o.misconception ? { ...o, misconception: { ...o.misconception, block: BlockId.parse('nowhere') } } : o)) as QuizItem['options'] })) },
      NOW,
    );
    expect(orphan).toMatchObject({ kind: 'invalid', message: expect.stringContaining('nowhere') });
    expect(await courseReview(env.DB, owner, slug)).toMatchObject({ draft: false, version: 1 });
  });

  it('is not found for another owner or an unknown lesson', async () => {
    const { owner, slug, course } = await draft(1);
    const stranger = (await upsertGoogleUser(env.DB, { sub: `rl-${crypto.randomUUID()}`, email: 's@example.com', name: 'Stranger' }, millis(1))).id;
    expect(await replaceDraftLesson(env.DB, stranger, slug, ONE, rewritten(course), NOW)).toEqual({ kind: 'not-found' });
    expect(await replaceDraftLesson(env.DB, owner, slug, LessonSlug.parse('nope'), rewritten(course), NOW)).toEqual({ kind: 'not-found' });
  });
});

describe('the context of a lesson for a recompile', () => {
  it('names the outline entry, background, macros, and the passages the lesson may cite', async () => {
    const { owner, slug } = await draft(2);
    const context = await draftLessonContext(env.DB, owner, slug, ONE);
    expect(context).toMatchObject({
      background: 'cs',
      outline: { slug: 'one', title: 'One', prerequisites: [], allowedCites: [P1, P2] },
      macros: {},
    });
    expect(context!.chunks.map((c) => c.id)).toEqual([P1, P2]);
    expect((await draftLessonContext(env.DB, owner, slug, TWO))!.outline).toMatchObject({ prerequisites: ['one'], allowedCites: [] });
    expect((await draftLessonContext(env.DB, owner, slug, TWO))!.chunks).toEqual([]);
  });

  it('is null for another owner or an unknown lesson', async () => {
    const { owner, slug } = await draft(1);
    expect(await draftLessonContext(env.DB, owner, slug, LessonSlug.parse('nope'))).toBeNull();
    expect(await draftLessonContext(env.DB, 'someone-else', slug, ONE)).toBeNull();
  });
});
