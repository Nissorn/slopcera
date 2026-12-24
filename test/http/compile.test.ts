import { env } from 'cloudflare:workers';
import { introspectWorkflow } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallRecord, CompileJobView } from '~/domain';
import { resolveRoute } from '~/ai';
import { appEnv } from '~/env';
import { defaultOutline, fakeCompile, limited } from '../fakes/compile';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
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

const PAGES = [
  { page: 1, text: 'Gradient descent follows the negative gradient.', flags: [] },
  { page: 2, text: 'The step size sets how far each step goes.', flags: [] },
];

async function startCompile(cookie: string, sha: string): Promise<string> {
  const res = await app('/api/create/compiles', {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      background: 'cs',
      prerequisitesNote: null,
      sources: [{ sha256: sha, title: 'Primer', url: 'https://example.com/primer.pdf', license: 'CC-BY-4.0', pages: PAGES }],
    }),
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

describe('compiling a course from an uploaded PDF', () => {
  it('builds a checked draft through one outline repair and one rate-limit fallback, recording every call', async () => {
    await using wf = await introspectWorkflow(env.COMPILE_WF);
    await wf.modifyAll(async (m) => {
      await m.disableSleeps();
      await m.disableRetryDelays();
    });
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
});
