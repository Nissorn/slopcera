import { env } from 'cloudflare:workers';
import { introspectWorkflow } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallRecord, CompileJobView } from '~/domain';
import { resolveRoute } from '~/ai';
import { seedCourse } from '../../seed';
import { appEnv } from '~/env';
import { broken, defaultOutline, fakeCompile, hold, limited, reply } from '../fakes/compile';
import { fakeGoogle } from '../fakes/google';
import { app, form, signIn } from '../support';
import { draftCourse, importCourse } from './creator';
import { userIdOf } from './learner';
import { scan } from './page';

const ORIGIN = 'http://example.com';
const model = (step: 'ocr' | 'outline' | 'lesson' | 'quiz' | 'judge' | 'fallback') => resolveRoute(appEnv(env).registry, step).modelRef;

let google: ReturnType<typeof fakeGoogle>;
let models: ReturnType<typeof fakeCompile>;
beforeEach(async () => {
  google = fakeGoogle();
  models = fakeCompile();
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

type Bytes = Uint8Array<ArrayBuffer>;
const sha256 = async (bytes: Bytes) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function upload(cookie: string): Promise<string> {
  const bytes = new TextEncoder().encode(`%PDF-1.4\n${crypto.randomUUID()}\n%%EOF`);
  const sha = await sha256(bytes);
  const res = await app(`/api/create/uploads/${sha}`, {
    method: 'PUT',
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/pdf', 'content-length': String(bytes.length) },
    body: bytes,
  });
  expect(res.status).toBe(200);
  return sha;
}

const PAGES: { page: number; text: string; flags: string[] }[] = [
  { page: 1, text: 'Gradient descent follows the negative gradient.', flags: [] },
  { page: 2, text: 'The step size sets how far each step goes.', flags: [] },
];

async function startCompile(cookie: string, sha: string, pages = PAGES): Promise<string> {
  const body = JSON.stringify({
    background: 'cs',
    prerequisitesNote: null,
    sources: [{ sha256: sha, title: 'Primer', url: 'https://example.com/primer.pdf', license: 'CC-BY-4.0', pages }],
  });
  const res = await app('/api/create/compiles', {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/json', 'content-length': String(new TextEncoder().encode(body).length) },
    body,
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

const jobView = async (cookie: string, id: string) => (await (await app(`/api/create/compiles/${id}`, { headers: { cookie } })).json()) as CompileJobView;
const recordedCalls = async (id: string) =>
  JSON.parse((await env.DB.prepare(`SELECT calls_json FROM compile_job WHERE id = ?1`).bind(id).first<{ calls_json: string }>())!.calls_json) as Record<
    string,
    CallRecord
  >;
const lessonStates = async (cookie: string, slug: string) => {
  const html = await (await app(`/create/${slug}/`, { headers: { cookie } })).text();
  const rows = await scan(html, '.review-lessons li', ['data-lesson-slug', 'data-state']);
  return Object.fromEntries(rows.map((r) => [r.attrs['data-lesson-slug'], r.attrs['data-state']]));
};

const lessonTexts = async (cookie: string, slug: string, lesson: string) =>
  (await scan(await (await app(`/create/${slug}/${lesson}/`, { headers: { cookie } })).text(), '.frow[data-kind="claim"] .claim')).map((c) => c.text);
const passages = async (cookie: string, slug: string, lesson: string) =>
  (await scan(await (await app(`/create/${slug}/${lesson}/`, { headers: { cookie } })).text(), '.frow[data-kind="claim"] .passage .srcp')).map((c) => c.text);
const checks = async (slug: string) =>
  Object.fromEntries(
    (
      await env.DB.prepare(
        `SELECT l.slug, c.input_sha, c.checked_at FROM lesson_check c JOIN lesson l ON l.id = c.lesson_id WHERE l.course_id = ?1`,
      )
        .bind(slug)
        .all<{ slug: string; input_sha: string; checked_at: number }>()
    ).results.map((r) => [r.slug, { inputSha: r.input_sha, checkedAt: r.checked_at }]),
  );
const jobPageStatus = async (cookie: string, id: string) =>
  (await scan(await (await app(`/create/compiles/${id}`, { headers: { cookie } })).text(), 'main.job', ['data-status']))[0]?.attrs['data-status'];

async function fastWorkflow() {
  const wf = await introspectWorkflow(env.COMPILE_WF);
  await wf.modifyAll(async (m) => {
    await m.disableSleeps();
    await m.disableRetryDelays();
  });
  return wf;
}

describe('compiling a course from an uploaded PDF', () => {
  it('builds a checked draft through one outline repair and one rate-limit fallback, recording every call', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const sha = await upload(sid);
    const sha8 = sha.slice(0, 8);
    models.script('outline', '', (call) => {
      const outline = defaultOutline(call);
      outline.lessons[0]!.chunks = [`${sha8}-p99-c99`];
      return { status: 200, json: outline, usage: { input: 900, output: 80 } };
    });
    models.script('lesson', 'step-size', limited);

    const id = await startCompile(sid, sha);
    const [instance] = await wf.get();
    await instance!.waitForStatus('complete');

    const job = await jobView(sid, id);
    expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null, kind: 'course', course: { title: 'Gradient Descent, Step by Step' } });
    const slug = job.course!.slug;
    expect(slug).toMatch(/^gradient-descent-step-by-step-[a-z0-9]{6}$/);
    expect(job.review).toBe(`/create/${slug}/`);

    const outlines = models.callsFor('outline');
    expect(outlines.map((c) => c.turns), 'the second outline request is the one repair').toEqual([2, 4]);
    expect(outlines[1]!.text).toContain(`chunk ${sha8}-p99-c99 does not exist in the sources`);
    expect(models.callsFor('lesson', 'step-size').map((c) => [c.provider, c.model])).toEqual([
      ['gemini', model('lesson')],
      ['openrouter', model('fallback')],
    ]);

    expect(await lessonStates(sid, slug), 'every lesson has a fresh check').toEqual({ downhill: 'fresh', 'step-size': 'fresh' });

    const calls = await recordedCalls(id);
    expect(Object.keys(calls).sort()).toEqual(
      [`ocr:${sha8}`, 'outline', 'lesson:downhill', 'lesson:step-size', 'quiz:downhill', 'quiz:step-size', 'check:downhill', 'check:step-size'].sort(),
    );
    expect(calls[`ocr:${sha8}`]).toEqual({ model: model('ocr'), promptVersion: 'ocr-v1', usage: { input: 120, output: 40 }, cached: false });
    expect(calls.outline, 'usage covers the answer and its repair').toEqual({
      model: model('outline'),
      promptVersion: 'outline-v1',
      usage: { input: 1020, output: 120 },
      cached: false,
    });
    expect(calls['lesson:downhill']).toEqual({ model: model('lesson'), promptVersion: 'lesson-v1', usage: { input: 120, output: 40 }, cached: false });
    expect(calls['lesson:step-size'], 'the fallback model answered').toEqual({
      model: model('fallback'),
      promptVersion: 'lesson-v1',
      usage: { input: 120, output: 40 },
      cached: false,
    });
    expect(calls['quiz:step-size']).toMatchObject({ model: model('quiz'), promptVersion: 'quiz-v1', cached: false });
    expect(calls['check:downhill']).toMatchObject({ model: model('judge'), usage: { input: 300, output: 20 }, cached: false });
    expect(calls['check:downhill']!.promptVersion).toMatch(/^judge-/);
  });
  it('pauses when every model is rate limited, shows the job as paused, and finishes on its own once a model answers', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const gate = hold();
    models.script('lesson', 'downhill', limited, limited, gate.reply);

    try {
      const id = await startCompile(sid, await upload(sid));
      const [instance] = await wf.get();
      await vi.waitFor(async () => expect(models.callsFor('lesson', 'downhill')).toHaveLength(3));

      expect(await jobView(sid, id)).toMatchObject({ status: 'paused', error: null, step: { phase: 'lessons', done: 0, total: 2 } });
      expect(await jobPageStatus(sid, id), 'the job page shows it paused').toBe('paused');
      expect(models.callsFor('lesson', 'downhill').map((c) => c.provider)).toEqual(['gemini', 'openrouter', 'gemini']);

      gate.release();
      await instance!.waitForStatus('complete');
    } finally {
      gate.release();
    }

    const [{ id }] = (await env.DB.prepare(`SELECT id FROM compile_job ORDER BY created_at DESC LIMIT 1`).all<{ id: string }>()).results as [{ id: string }];
    const job = await jobView(sid, id);
    expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null });
    expect(await jobPageStatus(sid, id)).toBe('ready');
    const calls = await recordedCalls(id);
    expect(Object.keys(calls)).toContain('lesson:downhill#1');
    expect(Object.keys(calls), 'the limited attempt recorded no answer').not.toContain('lesson:downhill');
    expect(calls['lesson:downhill#1']).toMatchObject({ model: model('lesson'), promptVersion: 'lesson-v1', cached: false });
    expect(await lessonStates(sid, job.course!.slug)).toEqual({ downhill: 'fresh', 'step-size': 'fresh' });
  });

  it('builds the course from the browser text when Gemini OCR fails', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const sha = await upload(sid);
    models.script('ocr', sha.slice(0, 8), ...Array.from({ length: 12 }, () => broken));

    const id = await startCompile(sid, sha);
    const [instance] = await wf.get();
    await instance!.waitForStatus('complete');

    const job = await jobView(sid, id);
    expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null });
    expect(models.callsFor('ocr', sha.slice(0, 8)).length, 'OCR was tried before the fallback').toBeGreaterThan(0);

    const doc = await env.DB.prepare(`SELECT id, ingest FROM source_doc WHERE sha256 = ?1`).bind(sha).first<{ id: string; ingest: string }>();
    expect(doc?.ingest).toBe('plain-text');
    const chunks = (await env.DB.prepare(`SELECT md, flags_json FROM source_chunk WHERE doc_id = ?1 ORDER BY page, ordinal`).bind(doc!.id).all<{ md: string; flags_json: string }>()).results;
    expect(chunks.map((c) => c.md)).toEqual(PAGES.map((p) => p.text));
    for (const c of chunks) expect(JSON.parse(c.flags_json)).toContain('plain-text-fallback');

    expect(await passages(sid, job.course!.slug, 'downhill'), 'the review page shows the browser text as the source').toEqual([PAGES[0]!.text]);
    expect(await lessonStates(sid, job.course!.slug)).toEqual({ downhill: 'fresh', 'step-size': 'fresh' });
  });

  it('builds the course from the browser text, without pausing, when the OCR free limit runs out', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const sha = await upload(sid);
    const gate = hold();
    models.script('ocr', sha.slice(0, 8), limited, gate.reply);

    try {
      const id = await startCompile(sid, sha);
      const [instance] = await wf.get();
      await instance!.waitForStatus('complete');

      const job = await jobView(sid, id);
      expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null });
      expect(models.callsFor('ocr', sha.slice(0, 8)), 'OCR was asked once, so the job never waited to ask again').toHaveLength(1);
      expect(Object.keys(await recordedCalls(id)).filter((k) => k.startsWith('ocr:'))).toEqual([]);
    } finally {
      gate.release();
    }

    const doc = await env.DB.prepare(`SELECT ingest FROM source_doc WHERE sha256 = ?1`).bind(sha).first<{ ingest: string }>();
    expect(doc?.ingest).toBe('plain-text');
  });

  it('recompiles one lesson, replacing and re-checking only it', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const first = await startCompile(sid, await upload(sid));
    await (await wf.get())[0]!.waitForStatus('complete');
    const slug = (await jobView(sid, first)).course!.slug;
    const before = await checks(slug);
    expect(await lessonTexts(sid, slug, 'downhill')).toEqual(['Lesson downhill, draft 1: gradient descent steps against the gradient.']);
    const untouched = await lessonTexts(sid, slug, 'step-size');
    expect(untouched).toEqual(['Lesson step-size, draft 1: gradient descent steps against the gradient.']);
    const judged = models.callsFor('judge').length;

    const res = await form(`/create/${slug}/downhill/recompile`, sid, {});
    expect(res.status).toBe(303);
    const id = res.headers.get('location')!.replace('/create/compiles/', '');
    await (await wf.get()).at(-1)!.waitForStatus('complete');

    const job = await jobView(sid, id);
    expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null, kind: 'lesson', lesson: 'downhill', review: `/create/${slug}/downhill/` });
    expect(await lessonTexts(sid, slug, 'downhill'), 'the review page shows the new text').toEqual(['Lesson downhill, draft 2: gradient descent steps against the gradient.']);
    expect(await lessonTexts(sid, slug, 'step-size')).toEqual(untouched);
    expect(await lessonStates(sid, slug)).toEqual({ downhill: 'fresh', 'step-size': 'fresh' });

    const after = await checks(slug);
    expect(after.downhill!.inputSha, 'the recompiled lesson was checked on its new text').not.toBe(before.downhill!.inputSha);
    expect(after.downhill!.checkedAt).toBeGreaterThan(before.downhill!.checkedAt);
    expect(after['step-size'], 'the other lesson keeps its check').toEqual(before['step-size']);
    expect(models.callsFor('lesson', 'step-size')).toHaveLength(1);
    expect(models.callsFor('quiz', 'step-size')).toHaveLength(1);
    expect(models.callsFor('judge').length, 'one more judge request, for the one lesson').toBe(judged + 1);
    expect(Object.keys(await recordedCalls(id)).sort()).toEqual(['check:downhill', 'lesson:downhill', 'quiz:downhill']);
  });

  it('fails the job, naming the step, when a lesson answer stays invalid after two repairs', async () => {
    await using wf = await fastWorkflow();
    const sid = await signIn(google.person());
    const invalid = reply({
      blocks: [{ id: 'intro', kind: 'prose', cites: ['deadbeef-p9-c9'], md: 'Gradient descent steps.', latex: null, origin: null, lang: null, code: null }],
    });
    models.script('lesson', 'downhill', invalid, invalid, invalid);

    const id = await startCompile(sid, await upload(sid));
    const [instance] = await wf.get();
    await instance!.waitForStatus('complete');

    const job = await jobView(sid, id);
    expect(job).toMatchObject({ status: 'failed', course: null, review: null });
    expect(job.error).toContain('lesson:downhill');
    expect(job.error).toContain('deadbeef-p9-c9');
    expect(await jobPageStatus(sid, id)).toBe('failed');
    expect(models.callsFor('lesson', 'downhill').map((c) => c.turns), 'the answer and its two repairs, with no Workflow retry').toEqual([2, 4, 6]);
    expect(models.callsFor('lesson', 'step-size')).toHaveLength(0);
    expect(models.callsFor('quiz', 'downhill')).toHaveLength(0);
  });
});

describe('the source a web compile builds from', () => {
  const LABEL = 'Source text supplied by the creator';
  const REFUSED = 'is already stored with text that another creator supplied';
  const creator = () => signIn(google.person());

  /** Starts a compile, waits for its Workflow to end, and returns the job. */
  async function compiled(wf: Awaited<ReturnType<typeof fastWorkflow>>, cookie: string, sha: string, pages = PAGES) {
    const started = (await wf.get()).length;
    const id = await startCompile(cookie, sha, pages);
    await (await wf.get())[started]!.waitForStatus('complete');
    return jobView(cookie, id);
  }

  const creatorLabels = async (cookie: string, slug: string) =>
    (await scan(await (await app(`/create/${slug}/preview/downhill/`, { headers: { cookie } })).text(), '.source-chunk [data-creator-source]')).map((n) => n.text);

  /** A course a creator imports with their own text for the PDF `sha`, under chunk ids no OCR or plain split makes. */
  const suppliedCourse = (slug: string, sha: string) => {
    const course = JSON.parse(
      JSON.stringify(draftCourse(slug))
        .replaceAll('abcdef12'.padEnd(64, '0'), sha)
        .replaceAll('abcdef12-p1-c0', 'abcdef12-p1-c8')
        .replaceAll('abcdef12-p2-c1', 'abcdef12-p2-c9')
        .replaceAll('abcdef12', sha.slice(0, 8)),
    ) as ReturnType<typeof draftCourse>;
    course.sources[0]!.chunks.forEach((c, i) => (c.ordinal = 8 + i));
    return course;
  };

  it('is unlabeled when OCR read the PDF, and another creator compiles from it without a second OCR', async () => {
    await using wf = await fastWorkflow();
    const [first, second] = [await creator(), await creator()];
    const sha = await upload(first);

    const mine = await compiled(wf, first, sha);
    expect(mine, mine.error ?? '').toMatchObject({ status: 'ready' });
    const theirs = await compiled(wf, second, sha);
    expect(theirs, theirs.error ?? '').toMatchObject({ status: 'ready' });

    expect(models.callsFor('ocr', sha.slice(0, 8))).toHaveLength(1);
    expect(await creatorLabels(second, theirs.course!.slug)).toEqual([]);
  });

  it('is labeled when the browser text stood in, and another creator whose browser read the same text compiles from it', async () => {
    await using wf = await fastWorkflow();
    const [first, second] = [await creator(), await creator()];
    const sha = await upload(first);
    models.script('ocr', sha.slice(0, 8), limited);

    const mine = await compiled(wf, first, sha);
    expect(mine, mine.error ?? '').toMatchObject({ status: 'ready' });
    expect(await creatorLabels(first, mine.course!.slug)).toEqual([LABEL]);
    const again = await compiled(wf, first, sha);
    expect(again, again.error ?? '').toMatchObject({ status: 'ready' });

    const theirs = await compiled(wf, second, sha);
    expect(theirs, theirs.error ?? '').toMatchObject({ status: 'ready' });
    expect(await creatorLabels(second, theirs.course!.slug)).toEqual([LABEL]);
    expect(models.callsFor('ocr', sha.slice(0, 8))).toHaveLength(1);
  });

  it.each([
    ['other words', [PAGES[0]!, { ...PAGES[1]!, text: 'The step size does not matter.' }]],
    ['one page fewer', [PAGES[0]!]],
    ['another scan warning', [PAGES[0]!, { ...PAGES[1]!, flags: ['hidden-text'] }]],
  ])('refuses the stored browser text when another creator\'s browser read %s', async (_case, pages) => {
    await using wf = await fastWorkflow();
    const [first, second] = [await creator(), await creator()];
    const sha = await upload(first);
    models.script('ocr', sha.slice(0, 8), limited);
    expect((await compiled(wf, first, sha)).status).toBe('ready');

    const theirs = await compiled(wf, second, sha, pages);
    expect(theirs).toMatchObject({ status: 'failed', course: null });
    expect(theirs.error).toContain(REFUSED);
    expect(theirs.error).toContain('not the text your browser read');
  });

  it('refuses a doc Slopsera read from fewer pages than this browser sent', async () => {
    await using wf = await fastWorkflow();
    const [first, second] = [await creator(), await creator()];
    const sha = await upload(first);
    expect((await compiled(wf, first, sha, [PAGES[0]!])).status).toBe('ready');
    const outlines = models.callsFor('outline').length;

    const theirs = await compiled(wf, second, sha);
    expect(theirs).toMatchObject({ status: 'failed', course: null });
    expect(theirs.error).toContain('is already stored as 1 page read by Slopsera, but your browser sent 2 pages');
    expect(theirs.error).not.toContain('NonRetryableError');
    expect(models.callsFor('outline'), 'no model saw the truncated source').toHaveLength(outlines);
  });

  /** A course a creator imports whose source is, field for field, what the plain-text split of `PAGES` gives. */
  const copiedCourse = (slug: string, sha: string, macros: Record<string, string>) => {
    const course = JSON.parse(
      JSON.stringify(draftCourse(slug))
        .replaceAll('abcdef12'.padEnd(64, '0'), sha)
        .replaceAll('abcdef12-p2-c1', 'abcdef12-p2-c0')
        .replaceAll('abcdef12', sha.slice(0, 8)),
    ) as ReturnType<typeof draftCourse>;
    const source = course.sources[0]!;
    const chunks = source.chunks.map((c, i) => ({ ...c, page: i + 1, ordinal: 0, kind: 'text', md: PAGES[i]!.text, flags: ['plain-text-fallback'] }));
    return { ...course, sources: [{ ...source, pageCount: PAGES.length, macros, chunks }] };
  };

  it.each([
    ['compiles from', {}, 'ready'],
    ['refuses, for its added macro,', { '\\alpha': '\\beta' }, 'failed'],
  ] as const)('%s imported text that is the same as the browser text', async (_case, macros, status) => {
    await using wf = await fastWorkflow();
    const [supplier, other] = [await creator(), await creator()];
    const sha = await upload(other);
    expect((await importCourse(supplier, copiedCourse(`copied-${status}`, sha, macros))).status).toBe(201);

    const job = await compiled(wf, other, sha);
    expect(job.status, job.error ?? '').toBe(status);
  });

  it('refuses text another creator imported for the PDF, also after that creator deletes their account', async () => {
    await using wf = await fastWorkflow();
    const [supplier, other] = [await creator(), await creator()];
    const sha = await upload(other);
    expect((await importCourse(supplier, suppliedCourse('supplied-first', sha))).status).toBe(201);

    expect((await compiled(wf, other, sha)).error).toContain(REFUSED);

    expect((await form('/account/delete', supplier, { confirm: 'delete' })).status).toBe(303);
    const orphaned = await compiled(wf, other, sha);
    expect(orphaned).toMatchObject({ status: 'failed', course: null });
    expect(orphaned.error).toContain(REFUSED);
    expect(models.callsFor('outline'), 'no model saw the supplied text').toHaveLength(0);
  });

  it('compiles from a seeded source, and leaves it unlabeled', async () => {
    await using wf = await fastWorkflow();
    const sid = await creator();
    const { sha256: sha, pageCount } = seedCourse('gradient-descent-primer').sources[0]!;
    await env.BUCKET.put(`pdf/${sha}`, '%PDF-1.4');
    const everyPage = Array.from({ length: pageCount }, (_, i) => ({ page: i + 1, text: `Page ${i + 1}.`, flags: [] }));

    const job = await compiled(wf, sid, sha, everyPage);
    expect(job, job.error ?? '').toMatchObject({ status: 'ready' });
    expect(models.callsFor('ocr', sha.slice(0, 8))).toHaveLength(0);
    expect(await creatorLabels(sid, job.course!.slug)).toEqual([]);
  });

  it('stops, and adds nothing to their source, when another creator stores the PDF while OCR reads it', async () => {
    await using wf = await fastWorkflow();
    const [supplier, other] = [await creator(), await creator()];
    const sha = await upload(other);
    const gate = hold();
    models.script('ocr', sha.slice(0, 8), gate.reply);
    const theirs = suppliedCourse('supplied-during-ocr', sha);

    try {
      const id = await startCompile(other, sha);
      const [instance] = await wf.get();
      await vi.waitFor(async () => expect(models.callsFor('ocr', sha.slice(0, 8))).toHaveLength(1));
      expect((await importCourse(supplier, theirs)).status).toBe(201);
      gate.release();
      await instance!.waitForStatus('complete');

      expect((await jobView(other, id)).error).toContain(REFUSED);
    } finally {
      gate.release();
    }
    expect((await importCourse(supplier, theirs)).status, 'the stored source still matches what its creator sent').toBe(200);
  });
});

describe('compiling at the daily slop check cap', () => {
  const cap = appEnv(env).registry.limits.judgeRequestsPerCreatorPerDay;

  async function creatorWithOneCheckLeft() {
    const person = google.person();
    const sid = await signIn(person);
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3) INSERT INTO judge_call (user_id, day) SELECT ?1, ?2 FROM n`,
    )
      .bind(await userIdOf(person.sub), Math.floor(Date.now() / 86_400_000), cap - 1)
      .run();
    return sid;
  }

  it('pauses, says when the check can run again, and asks the judge nothing more', async () => {
    await using wf = await introspectWorkflow(env.COMPILE_WF);
    await wf.modifyAll(async (m) => m.disableRetryDelays());
    const sid = await creatorWithOneCheckLeft();

    const id = await startCompile(sid, await upload(sid));
    await vi.waitFor(async () => expect((await jobView(sid, id)).status).toBe('paused'), { timeout: 5000 });

    const message = `You have used today's ${cap} slop checks. Try again after 00:00 UTC.`;
    expect(await jobView(sid, id)).toMatchObject({ error: message, step: { phase: 'check', done: 1, total: 2 } });
    const page = await (await app(`/create/compiles/${id}`, { headers: { cookie: sid } })).text();
    expect((await scan(page, '[data-note]')).map((n) => n.text)).toEqual([message.replace("'", '&#39;')]);
    expect(models.callsFor('judge')).toHaveLength(1);
  });

  it('resumes on its own once the day resets, and finishes the check', async () => {
    // The day turns while the job sleeps: every counted request becomes yesterday's.
    await env.DB.prepare(
      `CREATE TRIGGER next_utc_day AFTER UPDATE OF status ON compile_job WHEN NEW.status = 'paused' BEGIN UPDATE judge_call SET day = day - 1; END`,
    ).run();
    try {
      await using wf = await fastWorkflow();
      const sid = await creatorWithOneCheckLeft();

      const id = await startCompile(sid, await upload(sid));
      await (await wf.get())[0]!.waitForStatus('complete');

      const job = await jobView(sid, id);
      expect(job, job.error ?? '').toMatchObject({ status: 'ready', error: null });
      expect(await lessonStates(sid, job.course!.slug)).toEqual({ downhill: 'fresh', 'step-size': 'fresh' });
      expect(Object.keys(await recordedCalls(id)), 'the second check ran on the retry').toContain('check:step-size#1');
      expect(models.callsFor('judge')).toHaveLength(2);
    } finally {
      await env.DB.prepare(`DROP TRIGGER next_utc_day`).run();
    }
  });
});
