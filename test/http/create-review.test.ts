import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appEnv } from '~/env';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { app, json, signIn } from '../support';
import { DOC, type DraftJson, SENTENCE, STEM, accept, check, draftCourse, editBlock, get, html, importAs, importCourse, lessonPath, lessonStates, publish, publishCourse, revOf, setYoutube } from './creator';
import { enrollForm, enrolledCourse } from './learner';
import { attr, page, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
let judge: ReturnType<typeof fakeDecisions>;
beforeEach(async () => {
  google = fakeGoogle();
  judge = fakeDecisions();
  judge.script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

const creatorWith = async (slug: string) => importAs(await signIn(google.person()), slug);

async function refusalShown(res: Response, cookie: string): Promise<string[]> {
  expect(res.status).toBe(303);
  const back = res.headers.get('location')!;
  const refusal = res.headers.getSetCookie().find((c) => c.startsWith('refused='))!.split(';')[0]!;
  const shown = (await scan(await html(back, `${cookie}; ${refusal}`), '[role="alert"].refusal')).map((f) => f.text);
  expect((await scan(await html(back, cookie), '[role="alert"].refusal')).length, 'shown once').toBe(0);
  return shown;
}
const rows = async (sid: string, slug: string, lesson: string) =>
  scan(await html(lessonPath(slug, lesson), sid), '.frow', ['data-claim', 'data-status']);
const statusOf = async (sid: string, slug: string, lesson: string) =>
  Object.fromEntries((await rows(sid, slug, lesson)).map((r) => [r.attrs['data-claim'], r.attrs['data-status']]));

describe('the slop check report', () => {
  it('checks one lesson with exactly one judge request and lists every item beside its source passage and page', async () => {
    const sid = await creatorWith('one-check');
    const res = await check(sid, 'one-check', 'one');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(lessonPath('one-check', 'one'));
    expect(judge.requests).toHaveLength(1);
    expect(judge.requests[0]!.claims).toEqual([SENTENCE.walks, SENTENCE.step]);

    expect(await statusOf(sid, 'one-check', 'one')).toEqual({ 'intro#s0': 'supported', 'intro#s1': 'supported', 'update#eq': 'verbatim', q1: 'supported' });
    const [first] = await rows(sid, 'one-check', 'one');
    expect(first!.text).toContain(SENTENCE.walks);
    expect(first!.text).toContain('Primer · page 1');
    expect(first!.text).toContain('Gradient descent follows the negative gradient.');
    expect(await lessonStates(sid, 'one-check')).toEqual({ one: 'fresh', two: 'unchecked' });
  });

  it('checks an uncited lesson without calling the judge and marks its sentence unsupported', async () => {
    const sid = await creatorWith('uncited');
    expect((await check(sid, 'uncited', 'two')).status).toBe(303);
    expect(judge.requests).toHaveLength(0);
    expect(await statusOf(sid, 'uncited', 'two')).toEqual({ 'note#s0': 'unsupported' });
  });

  it('marks only the edited lesson stale, and a re-check calls the judge for that lesson alone', async () => {
    const sid = await creatorWith('edit-one');
    await check(sid, 'edit-one', 'one');
    await check(sid, 'edit-one', 'two');
    expect(await lessonStates(sid, 'edit-one')).toEqual({ one: 'fresh', two: 'fresh' });

    const edited = 'Gradient descent follows the negative gradient. It needs a step size.';
    expect((await editBlock(sid, 'edit-one', 'one', 'intro', edited)).status).toBe(303);
    expect(await lessonStates(sid, 'edit-one')).toEqual({ one: 'stale', two: 'fresh' });

    const before = judge.requests.length;
    await check(sid, 'edit-one', 'one');
    expect(judge.requests.slice(before).map((r) => r.claims)).toEqual([['Gradient descent follows the negative gradient.', SENTENCE.step]]);
    expect(await lessonStates(sid, 'edit-one')).toEqual({ one: 'fresh', two: 'fresh' });
  });

  it('answers 503 when the judge is rate limited and stores nothing', async () => {
    const sid = await creatorWith('limited');
    judge.script.status = 429;
    const res = await check(sid, 'limited', 'one');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('rate limit');
    expect(await lessonStates(sid, 'limited')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });

  it('checks the lesson with the backup judge model when the main one is rate limited', async () => {
    const sid = await creatorWith('backup-judge');
    const { model, fallbackModel } = appEnv(env).registry.steps.judge;
    judge.script.limited.add(model);
    const before = judge.requests.length;
    expect((await check(sid, 'backup-judge', 'one')).status).toBe(303);
    expect(judge.requests.slice(before).map((r) => r.model)).toEqual([model, fallbackModel]);
    expect(await lessonStates(sid, 'backup-judge')).toMatchObject({ one: 'fresh' });
    const stamp = await env.DB.prepare(`SELECT c.judge_json FROM lesson_check c JOIN lesson l ON l.id = c.lesson_id WHERE l.course_id = ?1 AND l.slug = 'one'`)
      .bind('backup-judge')
      .first<{ judge_json: string }>();
    expect(JSON.parse(stamp!.judge_json).model, 'the check records which model judged it').toBe(`google-ai-studio/${fallbackModel}`);
  });

  it('answers 503 when the judge fails with a server error and stores nothing', async () => {
    const sid = await creatorWith('judge-down');
    judge.script.status = 500;
    const res = await check(sid, 'judge-down', 'one');
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('could not be reached');
    expect(await lessonStates(sid, 'judge-down')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });

  it('requires a written reason to accept, and accepts only an unsupported item', async () => {
    const sid = await creatorWith('reasons');
    await check(sid, 'reasons', 'one');
    await check(sid, 'reasons', 'two');
    expect(await refusalShown(await accept(sid, 'reasons', 'two', 'note#s0', '  '), sid)).toEqual(['Write why this sentence may stay without a source.']);
    expect(await refusalShown(await accept(sid, 'reasons', 'one', 'intro#s0', 'Because.'), sid)).toHaveLength(1);
    expect((await accept(sid, 'reasons', 'two', 'note#s0', 'Common knowledge in optimization.')).status).toBe(303);
    expect(await statusOf(sid, 'reasons', 'two')).toEqual({ 'note#s0': 'accepted' });
  });

  it('accepts the YouTube link forms, clears on empty, and refuses anything else', async () => {
    const sid = await creatorWith('videos');
    const id = 'dQw4w9WgXcQ';
    for (const url of [`https://youtu.be/${id}`, `https://www.youtube.com/watch?v=${id}&t=3`, `https://www.youtube.com/embed/${id}`, `https://youtube.com/shorts/${id}`]) {
      expect((await setYoutube(sid, 'videos', 'one', url)).status, url).toBe(303);
      expect(await attr(await html(lessonPath('videos', 'one'), sid), '#youtube-url', 'value'), url).toEqual([`https://youtu.be/${id}`]);
    }
    expect(await refusalShown(await setYoutube(sid, 'videos', 'one', 'https://vimeo.com/123'), sid)).toEqual([
      'Paste a YouTube link: youtu.be/…, youtube.com/watch?v=…, /embed/…, or /shorts/….',
    ]);
    expect((await setYoutube(sid, 'videos', 'one', '')).status).toBe(303);
    expect(await attr(await html(lessonPath('videos', 'one'), sid), '#youtube-url', 'value')).toEqual(['']);
  });

  it('previews a draft lesson as learners would see it, with unchecked sentences flagged', async () => {
    const sid = await creatorWith('preview');
    const res = await get('/create/preview/preview/one/', sid);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect((await scan(body, '.preview-bar')).length).toBe(1);
    expect(await attr(body, '.claim[data-claim]', 'data-status')).toEqual(['unsupported', 'unsupported']);
    expect((await scan(body, '.quiz-item')).length).toBe(1);
  });

  it("hides a creator's draft from everyone else", async () => {
    await creatorWith('private');
    const other = await signIn(google.person());
    expect((await get('/create/private/', other)).status).toBe(404);
    expect((await get(lessonPath('private', 'one'), other)).status).toBe(404);
    expect((await get('/create/private/preview/one/', other)).status).toBe(404);
    expect((await editBlock(other, 'private', 'one', 'intro', 'Mine now.')).status).toBe(404);
    expect((await check(other, 'private', 'one')).status).toBe(404);
    expect((await page('/courses/private/')).status).toBe(404);
    expect((await app('/create/private/')).headers.get('location')).toMatch(/^\/signin\?next=/);
  });

  it.each([
    ['check', 'one/check', {}],
    ['blocks', 'one/blocks', { block: 'intro', text: 'Mine now.' }],
    ['accept', 'two/accept', { claim: 'note#s0', reason: 'Forged.' }],
    ['youtube', 'one/youtube', { url: 'https://youtu.be/dQw4w9WgXcQ' }],
    ['publish', 'publish', {}],
  ])('refuses a form post to %s from another origin and changes nothing', async (route, path, fields) => {
    const slug = `cross-${route}`;
    const sid = await creatorWith(slug);
    await check(sid, slug, 'one');
    await check(sid, slug, 'two');
    await accept(sid, slug, 'two', 'note#s0', 'Background fact.');
    const rev = await revOf(sid, slug);
    const asked = judge.requests.length;

    const res = await app(`/create/${slug}/${path}`, {
      method: 'POST',
      headers: { cookie: sid, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ rev, ...fields }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(judge.requests).toHaveLength(asked);
    expect(await revOf(sid, slug)).toBe(rev);
    expect(await lessonStates(sid, slug)).toEqual({ one: 'fresh', two: 'fresh' });
    expect((await page(`/courses/${slug}/`)).status).toBe(404);
  });
});

describe('publishing', () => {
  it('refuses a contradicted claim, then publishes after an edit, a re-check, and an accepted sentence', async () => {
    const sid = await creatorWith('gated');
    judge.script.claims.set(SENTENCE.walks, 'contradicted');
    await check(sid, 'gated', 'one');
    await check(sid, 'gated', 'two');
    expect(await attr(await html('/create/gated/', sid), '#pub', 'disabled')).toEqual(['']);

    const refused = await publish(sid, 'gated');
    expect(refused.status).toBe(409);
    const refusedHtml = await refused.text();
    expect(await attr(refusedHtml, '[data-blocker]', 'data-blocker')).toEqual(['contradicted', 'unsupported']);
    const blockerTexts = [
      `One · “${SENTENCE.walks}” is contradicted by its source. Edit it.`,
      `Two · “${SENTENCE.momentum}” is unsupported. Edit it, or accept it with a reason.`,
    ];
    expect((await scan(refusedHtml, '[data-blocker]')).map((b) => b.text)).toEqual(blockerTexts);
    expect(await attr(refusedHtml, '[data-blocker] a', 'href')).toEqual([lessonPath('gated', 'one'), lessonPath('gated', 'two')]);
    expect((await scan(await html('/create/gated/', sid), '[data-blocker]')).map((b) => b.text)).toEqual(blockerTexts);

    await editBlock(sid, 'gated', 'one', 'intro', `Gradient descent follows the negative gradient. ${SENTENCE.step}`);
    await check(sid, 'gated', 'one');
    await accept(sid, 'gated', 'two', 'note#s0', 'Momentum is introduced in the next paper.');
    await setYoutube(sid, 'gated', 'one', 'https://youtu.be/dQw4w9WgXcQ');
    const review = await html('/create/gated/', sid);
    expect(await attr(review, '#pub', 'disabled')).toEqual([null]);
    expect(await attr(review, '#pub', 'class')).toEqual(['btn primary ready']);

    const done = await publish(sid, 'gated');
    expect(done.status).toBe(303);
    expect(done.headers.get('location')).toBe('/courses/gated/');

    const overview = await page('/courses/gated/');
    expect(overview.status).toBe(200);
    expect((await scan(overview.html, '.lesson-list > li > a')).map((a) => a.text)).toEqual(['One', 'Two']);

    const two = await page('/courses/gated/two/');
    expect(two.status).toBe(200);
    expect((await scan(two.html, '.accepted-note')).map((n) => n.text)).toEqual(['Accepted by the creator: Momentum is introduced in the next paper.']);
    const one = await page('/courses/gated/one/');
    expect(await attr(one.html, '.video iframe', 'src')).toEqual(['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ']);
    expect(await attr(one.html, '.claim[data-claim]', 'data-status')).toEqual(['supported', 'supported']);
  });

  it('names a quiz disagreement by its stem, the blind answer, and the key', async () => {
    const sid = await creatorWith('blind');
    judge.script.quizzes.set(STEM, 'B');
    await check(sid, 'blind', 'one');
    const blockers = await scan(await html('/create/blind/', sid), '[data-blocker="quiz-disagrees"]');
    expect(blockers.map((b) => b.text)).toEqual([`One · Quiz “${STEM}”: answering from the passages alone gave B, but the key says A.`]);
  });

  it("shows learners the creator's reason under an accepted equation", async () => {
    const sid = await signIn(google.person());
    const course = draftCourse('derived-eq');
    const update = course.lessons[0]!.blocks[1]!;
    Object.assign(update, { origin: 'derived' });
    expect((await importCourse(sid, course)).status).toBe(201);
    judge.script.claims.set((update as { latex: string }).latex, 'unsupported');
    await check(sid, 'derived-eq', 'one');
    await check(sid, 'derived-eq', 'two');
    expect((await accept(sid, 'derived-eq', 'one', 'update#eq', 'Rearranged from the update rule on page 2.')).status).toBe(303);
    await accept(sid, 'derived-eq', 'two', 'note#s0', 'Background fact.');
    expect((await publish(sid, 'derived-eq')).status).toBe(303);

    const one = await page('/courses/derived-eq/one/');
    expect((await scan(one.html, '#b-update .accepted-note')).map((n) => n.text)).toEqual([
      'Accepted by the creator: Rearranged from the update rule on page 2.',
    ]);
  });

  it('lists a published course in the catalog with its counts, including under zero contradicted', async () => {
    const sid = await creatorWith('listed');
    await check(sid, 'listed', 'one');
    await check(sid, 'listed', 'two');
    await accept(sid, 'listed', 'two', 'note#s0', 'Background fact.');
    expect((await publish(sid, 'listed')).status).toBe(303);

    for (const path of ['/', '/?verified=1']) {
      const counts = (await scan((await page(path)).html, '[data-course-slug="listed"] .slop-counts li')).map((l) => l.text);
      expect(counts, path).toContain('2 supported');
      expect(counts, path).toContain('1 unsupported');
      expect(counts, path).toContain('0 contradicted');
    }
  });

  it('refuses a publish whose rev is older than the draft', async () => {
    const sid = await creatorWith('raced');
    await check(sid, 'raced', 'one');
    await check(sid, 'raced', 'two');
    await accept(sid, 'raced', 'two', 'note#s0', 'Background fact.');
    const seen = await revOf(sid, 'raced');
    await setYoutube(sid, 'raced', 'one', 'https://youtu.be/dQw4w9WgXcQ');
    expect((await publish(sid, 'raced', seen)).status).toBe(409);
    expect((await page('/courses/raced/')).status).toBe(404);
    expect((await publish(sid, 'raced')).status).toBe(303);
  });
});

describe('a new version of a published course', () => {
  const publishedCourse = async (slug: string) => publishCourse(await signIn(google.person()), slug);
  const lessonIdOn = async (path: string) => (await attr((await page(path)).html, 'main[data-lesson-id]', 'data-lesson-id'))[0]!;

  it("keeps a learner's progress and the old version's rows when the creator publishes again", async () => {
    const creator = await publishedCourse('versioned');
    const learner = await signIn(google.person());
    await enrollForm(learner, { course: 'versioned', next: '/courses/versioned/' });
    const v1 = await lessonIdOn('/courses/versioned/one/');
    expect(v1).toBe('versioned/v1/one');
    expect((await json('/api/progress', learner, { lesson: v1, event: { kind: 'complete' } })).status).toBe(204);

    expect((await editBlock(creator, 'versioned', 'two', 'note', 'Momentum helps a lot.')).status).toBe(303);
    await check(creator, 'versioned', 'two');
    await accept(creator, 'versioned', 'two', 'note#s0', 'Background fact.');
    expect((await publish(creator, 'versioned')).status).toBe(303);

    expect(await lessonIdOn('/courses/versioned/one/')).toBe('versioned/v2/one');
    expect((await enrolledCourse(learner, 'versioned')).lessons).toEqual([
      { slug: 'one', state: 'complete' },
      { slug: 'two', state: 'not_started' },
    ]);
    expect((await json('/api/progress', learner, { lesson: v1, event: { kind: 'read', block: 'intro' } })).status, 'v1 rows remain').toBe(204);
  });

  it('refuses progress against a lesson of an unpublished draft', async () => {
    const creator = await publishedCourse('drafted');
    const learner = await signIn(google.person());
    await enrollForm(learner, { course: 'drafted', next: '/courses/drafted/' });
    await setYoutube(creator, 'drafted', 'one', 'https://youtu.be/dQw4w9WgXcQ');
    const res = await json('/api/progress', learner, { lesson: 'drafted/v2/one', event: { kind: 'complete' } });
    expect(res.status).toBe(404);
  });

  it('opens the draft with the published reports still fresh, so only the edited lesson needs a check', async () => {
    const creator = await publishedCourse('forked');
    expect((await editBlock(creator, 'forked', 'two', 'note', 'Momentum helps a lot.')).status).toBe(303);
    expect(await lessonStates(creator, 'forked')).toEqual({ one: 'fresh', two: 'stale' });
  });
});

describe('a course built from a PDF’s plain text', () => {
  const NOTE = "Built from the PDF's plain text. Equations and tables may be missing or garbled.";
  const plainTextCourse = (slug: string, ingest: string, doc: string) => {
    const course = JSON.parse(JSON.stringify(draftCourse(slug)).replaceAll(DOC, doc)) as DraftJson;
    Object.assign(course.sources[0]!, { ingest });
    return course;
  };

  it('tells the creator which sources were read as plain text, and says nothing for the others', async () => {
    const sid = await signIn(google.person());
    expect((await importCourse(sid, plainTextCourse('plain-review', 'plain-text', 'aaaa0001'))).status).toBe(201);
    expect((await importCourse(sid, plainTextCourse('read-review', 'gemini', 'aaaa0002'))).status).toBe(201);

    expect((await scan(await html('/create/plain-review/', sid), '.plain-text-sources li', ['data-source'])).map((n) => [n.attrs['data-source'], n.text.replaceAll('&#39;', "'")])).toEqual([
      ['aaaa0001', `Primer ${NOTE}`],
    ]);
    expect(await scan(await html('/create/read-review/', sid), '.plain-text-sources')).toEqual([]);
  });

  it('tags the source for learners once the course is published', async () => {
    const sid = await signIn(google.person());
    expect((await importCourse(sid, plainTextCourse('plain-learn', 'plain-text', 'aaaa0003'))).status).toBe(201);
    expect((await importCourse(sid, plainTextCourse('read-learn', 'gemini', 'aaaa0004'))).status).toBe(201);
    for (const slug of ['plain-learn', 'read-learn']) {
      await check(sid, slug, 'one');
      await check(sid, slug, 'two');
      await accept(sid, slug, 'two', 'note#s0', 'Background fact.');
      expect((await publish(sid, slug)).status).toBe(303);
    }

    const tags = async (slug: string) => (await scan((await page(`/courses/${slug}/one/`)).html, '.source-chunk [data-plain-text]')).map((t) => t.text);
    expect(await tags('plain-learn')).toEqual(['From plain text', 'From plain text']);
    expect(await tags('read-learn')).toEqual([]);
  });
});

describe('long source passages on the report', () => {
  it('get a toggle that starts closed, and short passages get none', async () => {
    const sid = await signIn(google.person());
    const course = draftCourse('long-passage');
    course.sources[0]!.id = 'bbbb0001';
    const json = JSON.parse(JSON.stringify(course).replaceAll(DOC, 'bbbb0001')) as DraftJson;
    json.sources[0]!.chunks[0]!.md = `Gradient descent follows the negative gradient. ${'It takes one step at a time. '.repeat(20)}`;
    expect((await importCourse(sid, json)).status).toBe(201);

    const report = await html(lessonPath('long-passage', 'one'), sid);
    const count = async (selector: string) => (await scan(report, selector)).length;
    expect(await count('[data-chunk="bbbb0001-p1-c0"] details.more')).toBeGreaterThan(0);
    expect(await count('[data-chunk="bbbb0001-p2-c1"] details.more')).toBe(0);
    expect(await count('details.more[open]')).toBe(0);
  });
});
