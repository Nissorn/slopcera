import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { app, signIn } from '../support';
import { P1, STEM, accept, draftCourse, get, html, importCourse, lessonStates } from './creator';
import { mcp, mcpOk, mintToken } from './mcp';
import { scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
let judge: ReturnType<typeof fakeDecisions>;
beforeEach(async () => {
  google = fakeGoogle();
  judge = fakeDecisions();
  judge.script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

async function creator() {
  const sid = await signIn(google.person());
  return { sid, token: await mintToken(sid) };
}

const create = (token: string, course: unknown) => mcp('create_draft_course', { course: course as Record<string, unknown> }, token);
const createOk = (token: string, slug: string) => mcpOk('create_draft_course', { course: draftCourse(slug) }, token);
const slopCheck = (token: string, course: string, lesson: string) => mcpOk('run_slop_check', { course, lesson }, token);
const lessonOne = () => draftCourse('x').lessons[0]!;

describe('create_draft_course', () => {
  it('creates a draft the creator sees on the review page, and says where to review it', async () => {
    const { sid, token } = await creator();
    const made = await createOk(token, 'mcp-made');
    expect(made).toEqual({ slug: 'mcp-made', result: 'created', lessons: ['one', 'two'], review: 'http://example.com/create/mcp-made/' });
    const review = await get('/create/mcp-made/', sid);
    expect(review.status).toBe(200);
    expect(await review.text()).toContain('Course mcp-made');
    expect(await lessonStates(sid, 'mcp-made')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });

  it('replaces the creator\u2019s own draft when sent again', async () => {
    const { token } = await creator();
    await createOk(token, 'mcp-twice');
    expect((await createOk(token, 'mcp-twice')).result).toBe('replaced');
  });

  it('answers a course that fails the schema with the same errors as the import endpoint', async () => {
    const { sid, token } = await creator();
    const bad = draftCourse('mcp-bad') as Record<string, unknown>;
    delete (bad.meta as Record<string, unknown>).title;
    (bad.lessons as { allowedCites: string[] }[])[0]!.allowedCites = ['ffffffff-p1-c0'];

    const viaEndpoint = await importCourse(sid, bad);
    expect(viaEndpoint.status).toBe(400);
    const { errors } = (await viaEndpoint.json()) as { errors: { path: string; message: string }[] };
    expect(errors.length).toBeGreaterThan(0);

    const r = await create(token, bad);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.structuredContent.errors).toEqual(errors);
    for (const e of errors) expect(r.result!.content[0]!.text).toContain(e.message);
    expect((await get('/create/mcp-bad/', sid)).status).toBe(404);
  });

  it('answers another creator\u2019s slug with the endpoint\u2019s conflict', async () => {
    const owner = await creator();
    const other = await creator();
    await createOk(owner.token, 'mcp-taken');
    const viaEndpoint = await importCourse(other.sid, draftCourse('mcp-taken'));
    expect(viaEndpoint.status).toBe(409);
    const r = await create(other.token, draftCourse('mcp-taken'));
    expect(r.result!.isError).toBe(true);
    expect(r.result!.structuredContent).toEqual(await viaEndpoint.json());
    expect(await html('/create/mcp-taken/', owner.sid)).toContain('Course mcp-taken');
  });
});

describe('update_draft_lesson', () => {
  it('refuses a lesson the slop check cannot accept, and leaves the lesson as it was', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-edit-bad');
    await slopCheck(token, 'mcp-edit-bad', 'one');
    const blocks = [{ id: 'intro', kind: 'prose', cites: ['ffffffff-p1-c0'], md: 'A new sentence.' }];
    const r = await mcp('update_draft_lesson', { course: 'mcp-edit-bad', lesson: 'one', blocks, quiz: [] }, token);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('ffffffff-p1-c0');
    expect(await lessonStates(sid, 'mcp-edit-bad')).toMatchObject({ one: 'fresh' });
  });

  it('refuses blocks of the wrong shape with a message that names the field', async () => {
    const { token } = await creator();
    await createOk(token, 'mcp-edit-shape');
    const r = await mcp('update_draft_lesson', { course: 'mcp-edit-shape', lesson: 'one', blocks: [{ id: 'intro', kind: 'poem' }], quiz: [] }, token);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text).toContain('blocks');
  });

  it('turns the edited lesson stale and leaves the others as they were', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-edit');
    await slopCheck(token, 'mcp-edit', 'one');
    await slopCheck(token, 'mcp-edit', 'two');
    const { blocks, quiz } = lessonOne();
    blocks[0] = { id: 'intro', kind: 'prose', cites: [P1], md: 'Gradient descent walks downhill. It also needs patience.' };
    const saved = await mcpOk('update_draft_lesson', { course: 'mcp-edit', lesson: 'one', blocks, quiz }, token);
    expect(saved).toMatchObject({ course: 'mcp-edit', lesson: 'one', state: 'stale' });
    expect(await lessonStates(sid, 'mcp-edit')).toEqual({ one: 'stale', two: 'fresh' });
  });

  it('finds no lesson in a course that belongs to someone else', async () => {
    const owner = await creator();
    const other = await creator();
    await createOk(owner.token, 'mcp-not-yours');
    const { blocks, quiz } = lessonOne();
    const r = await mcp('update_draft_lesson', { course: 'mcp-not-yours', lesson: 'one', blocks, quiz }, other.token);
    expect(r.result!.isError).toBe(true);
    expect(await lessonStates(owner.sid, 'mcp-not-yours')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });
});

describe('run_slop_check', () => {
  it('checks one lesson with one judge request and reports the lesson, the gate, and what is left', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-check');
    const got = await slopCheck(token, 'mcp-check', 'one');
    expect(judge.requests).toHaveLength(1);
    expect(got.lesson).toMatchObject({ slug: 'one', state: 'fresh', counts: { supported: 2, unsupported: 0, contradicted: 0 } });
    expect(got.gate.open).toBe(false);
    expect(got.gate.blockers).toMatchObject([{ kind: 'unchecked', lesson: 'two' }]);
    expect(got.remaining).toEqual([{ slug: 'two', state: 'unchecked' }]);
    expect(got.publishing).toBe('Publishing happens only in the web UI: http://example.com/create/mcp-check/');
    expect(await lessonStates(sid, 'mcp-check')).toEqual({ one: 'fresh', two: 'unchecked' });
  });

  it('opens the gate when every lesson is checked and the creator has accepted what was unsupported', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-gate');
    await slopCheck(token, 'mcp-gate', 'one');
    const second = await slopCheck(token, 'mcp-gate', 'two');
    expect(second.gate.open).toBe(false);
    expect(second.gate.blockers).toMatchObject([{ kind: 'unsupported', lesson: 'two' }]);
    expect(second.remaining).toEqual([]);

    expect((await accept(sid, 'mcp-gate', 'two', 'note#s0', 'Background fact.')).status).toBe(303);
    const again = await slopCheck(token, 'mcp-gate', 'two');
    expect(again.gate).toEqual({ open: true, blockers: [] });
  });

  it('answers a judge that is down with an error and stores nothing', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-down');
    judge.script.status = 500;
    const r = await mcp('run_slop_check', { course: 'mcp-down', lesson: 'one' }, token);
    expect(r.result!.isError).toBe(true);
    expect(r.result!.content[0]!.text.length).toBeGreaterThan(0);
    expect(await lessonStates(sid, 'mcp-down')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });

  it('finds no lesson in a course that belongs to someone else', async () => {
    const owner = await creator();
    const other = await creator();
    await createOk(owner.token, 'mcp-not-yours-2');
    expect((await mcp('run_slop_check', { course: 'mcp-not-yours-2', lesson: 'one' }, other.token)).result!.isError).toBe(true);
    expect(judge.requests).toHaveLength(0);
  });
});

describe('an agent that tries to publish', () => {
  it('leaves the course a draft after create, update, and a check of every lesson', async () => {
    const { sid, token } = await creator();
    await createOk(token, 'mcp-draft-only');
    const { blocks, quiz } = lessonOne();
    await mcpOk('update_draft_lesson', { course: 'mcp-draft-only', lesson: 'one', blocks, quiz }, token);
    await slopCheck(token, 'mcp-draft-only', 'one');
    await slopCheck(token, 'mcp-draft-only', 'two');
    await accept(sid, 'mcp-draft-only', 'two', 'note#s0', 'Background fact.');
    expect((await slopCheck(token, 'mcp-draft-only', 'two')).gate.open).toBe(true);

    const seen = await mcp('get_course', { course: 'mcp-draft-only' });
    expect(seen.result!.isError).toBe(true);
    expect((await app('/courses/mcp-draft-only/')).status).toBe(404);
    expect(((await mcpOk('list_courses')).courses as { slug: string }[]).map((c) => c.slug)).not.toContain('mcp-draft-only');
    const review = await html('/create/mcp-draft-only/', sid);
    expect(await scan(review, 'form.publish')).toHaveLength(1);
    expect((await scan(review, '.muted')).map((e) => e.text)).toContain('Draft version 1');
  });

  it('has no tool that publishes', async () => {
    const { token } = await creator();
    await createOk(token, 'mcp-no-tool');
    for (const name of ['publish_course', 'publish_draft', 'publish']) {
      const r = await mcp(name, { course: 'mcp-no-tool' }, token);
      expect(r.error?.message, name).toContain(name);
    }
  });
});
