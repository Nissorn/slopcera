import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { type CompileInput, LessonSlug, millis } from '~/domain';
import {
  attachCompileCourse,
  failCompileJob,
  finishCompileJob,
  loadCompileJob,
  pauseCompileJob,
  readCompileJob,
  recordCompileCall,
  remainingCompiles,
  setCompileStep,
  startCompileJob,
  upsertGoogleUser,
} from '~/store';

const DAY = 86_400_000;
const MORNING = Date.UTC(2026, 11, 24, 8);

let counter = 0;
async function person(): Promise<string> {
  const n = ++counter;
  return (await upsertGoogleUser(env.DB, { sub: `compile-${n}`, email: `compile${n}@example.com`, name: `Compiler ${n}` }, millis(MORNING))).id;
}

const input: CompileInput = {
  background: 'cs',
  prerequisitesNote: null,
  sources: [{ sha256: 'a'.repeat(64), title: 'Paper', url: null, license: 'CC-BY-4.0', pageCount: 12 }],
};
const jobId = () => `job-${crypto.randomUUID()}`;
const start = (owner: string, now = MORNING, cap = 3, id = jobId()) =>
  startCompileJob(env.DB, { id, owner, kind: 'course', input, cap, now }).then((r) => ({ ...r, id }));
const call = { model: 'gemini-x', promptVersion: 'outline-v1', usage: { input: 10, output: 5 }, cached: false };

describe('starting a compile job under the daily cap', () => {
  it('lets the cap through and refuses the next one, then counts a new UTC day from zero', async () => {
    const owner = await person();
    for (let i = 0; i < 3; i++) expect((await start(owner)).kind).toBe('started');
    expect(await remainingCompiles(env.DB, owner, 'course', 3, MORNING)).toBe(0);
    expect((await start(owner)).kind).toBe('capped');
    expect((await start(owner, MORNING + DAY)).kind).toBe('started');
    expect(await remainingCompiles(env.DB, owner, 'course', 3, MORNING + DAY)).toBe(2);
  });

  it('opens the UTC day at midnight, not 24 hours after the first job', async () => {
    const owner = await person();
    const lateEvening = Date.UTC(2026, 11, 24, 23, 59);
    expect((await start(owner, lateEvening, 1)).kind).toBe('started');
    expect((await start(owner, lateEvening + 2 * 60_000, 1)).kind).toBe('started');
  });

  it('counts each owner and each kind apart', async () => {
    const [a, b] = [await person(), await person()];
    await start(a, MORNING, 1);
    expect((await start(b, MORNING, 1)).kind).toBe('started');
    expect((await start(a, MORNING, 1)).kind).toBe('capped');
    expect(await remainingCompiles(env.DB, a, 'lesson', 20, MORNING)).toBe(20);
  });

  it('lets exactly one of two parallel starts through when one slot is left', async () => {
    const owner = await person();
    await start(owner, MORNING, 2);
    const results = await Promise.all([start(owner, MORNING, 2), start(owner, MORNING, 2)]);
    expect(results.map((r) => r.kind).sort()).toEqual(['capped', 'started']);
    expect(await remainingCompiles(env.DB, owner, 'course', 2, MORNING)).toBe(0);
  });
});

describe('the job view', () => {
  it('shows a new job to its owner at the first step, and to nobody else', async () => {
    const [owner, other] = [await person(), await person()];
    const { id } = await start(owner);
    expect(await readCompileJob(env.DB, owner, id)).toEqual({
      id,
      kind: 'course',
      status: 'running',
      step: { phase: 'read', done: 0, total: 1 },
      error: null,
      course: null,
      lesson: null,
      review: null,
      createdAt: MORNING,
    });
    expect(await readCompileJob(env.DB, other, id)).toBeNull();
    expect(await readCompileJob(env.DB, owner, 'no-such-job')).toBeNull();
  });

  it('loads the job for the Workflow as domain types', async () => {
    const owner = await person();
    const { id } = await start(owner);
    expect(await loadCompileJob(env.DB, id)).toMatchObject({ id, owner, kind: 'course', lessonSlug: null, courseId: null, input, calls: {} });
    expect(await loadCompileJob(env.DB, 'no-such-job')).toBeNull();
  });
});

describe('what the Workflow writes', () => {
  it('moves through steps, pauses on a rate limit, and runs again once a call is recorded', async () => {
    const owner = await person();
    const { id } = await start(owner);
    await setCompileStep(env.DB, id, { phase: 'lessons', done: 2, total: 5 }, MORNING + 1);
    await pauseCompileJob(env.DB, id, MORNING + 2);
    expect(await readCompileJob(env.DB, owner, id)).toMatchObject({ status: 'paused', step: { phase: 'lessons', done: 2, total: 5 } });
    await recordCompileCall(env.DB, id, 'outline', call, MORNING + 3);
    expect(await readCompileJob(env.DB, owner, id)).toMatchObject({ status: 'running' });
    expect((await loadCompileJob(env.DB, id))?.calls).toEqual({ outline: call });
  });

  it('overwrites the entry of a retried step and keeps the entries of other steps', async () => {
    const owner = await person();
    const { id } = await start(owner);
    await recordCompileCall(env.DB, id, 'lesson:intro', call, MORNING);
    await recordCompileCall(env.DB, id, 'lesson:other', call, MORNING);
    const cached = { ...call, usage: null, cached: true };
    await recordCompileCall(env.DB, id, 'lesson:intro', cached, MORNING + 1);
    expect((await loadCompileJob(env.DB, id))?.calls).toEqual({ 'lesson:intro': cached, 'lesson:other': call });
  });

  it('refuses a step name that is not safe as a JSON path key', async () => {
    const { id } = await start(await person());
    await expect(recordCompileCall(env.DB, id, 'a"b', call, MORNING)).rejects.toThrow('JSON path');
  });

  it('attaches the draft course of its own owner only', async () => {
    const [owner, other] = [await person(), await person()];
    const { id } = await start(owner);
    const course = `compiled-${crypto.randomUUID().slice(0, 8)}`;
    await env.DB.prepare(
      `INSERT INTO course (id, slug, owner_user_id, title, summary, tags_json, target_background, status, source_kind, created_at, updated_at)
       VALUES (?1, ?1, ?2, 'Compiled', 's', '[]', 'cs', 'draft', 'pdf', 1, 1)`,
    ).bind(course, other).run();
    await attachCompileCourse(env.DB, id, course, MORNING);
    expect((await loadCompileJob(env.DB, id))?.courseId).toBeNull();
    await env.DB.prepare(`UPDATE course SET owner_user_id = ?2 WHERE id = ?1`).bind(course, owner).run();
    await attachCompileCourse(env.DB, id, course, MORNING);
    await attachCompileCourse(env.DB, id, course, MORNING + 1);
    expect((await loadCompileJob(env.DB, id))?.courseId).toBe(course);
  });

  it('links the review page once the job is ready, and finishing twice changes nothing', async () => {
    const owner = await person();
    const { id } = await start(owner);
    const course = `ready-${crypto.randomUUID().slice(0, 8)}`;
    await env.DB.prepare(
      `INSERT INTO course (id, slug, owner_user_id, title, summary, tags_json, target_background, status, source_kind, created_at, updated_at)
       VALUES (?1, ?1, ?2, 'Ready course', 's', '[]', 'cs', 'draft', 'pdf', 1, 1)`,
    ).bind(course, owner).run();
    await attachCompileCourse(env.DB, id, course, MORNING);
    expect((await readCompileJob(env.DB, owner, id))?.review).toBeNull();
    await finishCompileJob(env.DB, id, MORNING + 1);
    const once = await readCompileJob(env.DB, owner, id);
    await finishCompileJob(env.DB, id, MORNING + 2);
    expect(await readCompileJob(env.DB, owner, id)).toEqual(once);
    expect(once).toMatchObject({ status: 'ready', course: { slug: course, title: 'Ready course' }, review: `/create/${course}/` });
  });

  it('keeps a failed job failed and a ready job ready when a retried step writes late', async () => {
    const owner = await person();
    const failed = (await start(owner)).id;
    await failCompileJob(env.DB, failed, 'The paper has no readable text.', MORNING);
    await recordCompileCall(env.DB, failed, 'outline', call, MORNING + 1);
    await finishCompileJob(env.DB, failed, MORNING + 2);
    await setCompileStep(env.DB, failed, { phase: 'outline' }, MORNING + 3);
    expect(await readCompileJob(env.DB, owner, failed)).toMatchObject({ status: 'failed', error: 'The paper has no readable text.', step: { phase: 'read' } });

    const ready = (await start(owner)).id;
    await finishCompileJob(env.DB, ready, MORNING);
    await failCompileJob(env.DB, ready, 'late', MORNING + 1);
    await pauseCompileJob(env.DB, ready, MORNING + 2);
    expect(await readCompileJob(env.DB, owner, ready)).toMatchObject({ status: 'ready', error: null });
  });

  it('starts a lesson job on its own course with the lesson slug, counted apart from course jobs', async () => {
    const owner = await person();
    const course = `lj-${crypto.randomUUID().slice(0, 8)}`;
    await env.DB.prepare(
      `INSERT INTO course (id, slug, owner_user_id, title, summary, tags_json, target_background, status, source_kind, created_at, updated_at)
       VALUES (?1, ?1, ?2, 'LJ', 's', '[]', 'cs', 'draft', 'pdf', 1, 1)`,
    ).bind(course, owner).run();
    const id = jobId();
    const lessonSlug = LessonSlug.parse('intro');
    expect(await startCompileJob(env.DB, { id, owner, kind: 'lesson', courseId: course, lessonSlug, cap: 1, now: MORNING })).toEqual({ kind: 'started' });
    expect(await startCompileJob(env.DB, { id: jobId(), owner, kind: 'lesson', courseId: course, lessonSlug, cap: 1, now: MORNING })).toEqual({ kind: 'capped' });
    expect(await loadCompileJob(env.DB, id)).toMatchObject({ kind: 'lesson', lessonSlug: 'intro', courseId: course, input: { lesson: 'intro' } });
    expect(await readCompileJob(env.DB, owner, id)).toMatchObject({ kind: 'lesson', lesson: 'intro', course: { slug: course, title: 'LJ' } });
    expect(await remainingCompiles(env.DB, owner, 'course', 3, MORNING)).toBe(3);
  });
});
