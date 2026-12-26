import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appEnv } from '~/env';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { signIn } from '../support';
import { DOC, SENTENCE, STEM, check, draftCourse, importCourse, lessonStates } from './creator';
import { userIdOf } from './learner';
import { mcp, mcpOk, mintToken } from './mcp';

const cap = appEnv(env).registry.limits.judgeRequestsPerCreatorPerDay;
const CAPPED = `You have used today's ${cap} slop checks. Try again after 00:00 UTC.`;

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
  const person = google.person();
  const sid = await signIn(person);
  return { sid, id: await userIdOf(person.sub) };
}

/** Earlier judge requests, written straight to the meter so a test does not make a hundred checks. */
const spend = (userId: string, n: number, daysAgo = 0) =>
  env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3) INSERT INTO judge_call (user_id, day) SELECT ?1, ?2 FROM n`,
  )
    .bind(userId, Math.floor(Date.now() / 86_400_000) - daysAgo, n)
    .run();

/** A lesson the judge has not seen: its first sentence names the course, so no cache entry covers it. */
function unseen(slug: string) {
  const course = draftCourse(slug);
  course.lessons[0]!.blocks[0]!.md = `${SENTENCE.walks} This is ${slug}.`;
  return course;
}

async function importUnseen(sid: string, ...slugs: string[]) {
  for (const slug of slugs) expect((await importCourse(sid, unseen(slug))).status).toBe(201);
}

describe('the daily slop check cap on the web check', () => {
  it('runs the last check under the cap, then says when to try again without asking the judge', async () => {
    const { sid, id } = await creator();
    await importUnseen(sid, 'cap-web-a', 'cap-web-b');
    await spend(id, cap - 1);

    expect((await check(sid, 'cap-web-a', 'one')).status).toBe(303);
    expect(judge.requests).toHaveLength(1);

    const res = await check(sid, 'cap-web-b', 'one');
    expect(res.status).toBe(429);
    expect(await res.text()).toBe(CAPPED);
    expect(judge.requests).toHaveLength(1);
    expect((await lessonStates(sid, 'cap-web-b')).one).toBe('unchecked');
  });

  it('counts a check once when the lesson is too long for one judge request', async () => {
    const { sid, id } = await creator();
    const course = unseen('cap-long');
    course.sources[0]!.chunks[0]!.md += ' It takes one step at a time.'.repeat(1500);
    course.sources[0]!.id = 'cccc0001';
    Object.assign(course.lessons[0]!.blocks[1]!, { origin: 'derived' });
    expect((await importCourse(sid, JSON.parse(JSON.stringify(course).replaceAll(DOC, 'cccc0001')))).status).toBe(201);
    await spend(id, cap - 1);

    expect((await check(sid, 'cap-long', 'one')).status).toBe(303);
    expect(judge.requests.length, 'the check needed more than one request').toBeGreaterThan(1);
  });

  it('does not count a check answered from cache, and still answers it at the cap', async () => {
    const { sid, id } = await creator();
    await importUnseen(sid, 'cap-cached', 'cap-fresh');
    await spend(id, cap - 2);

    expect((await check(sid, 'cap-cached', 'one')).status).toBe(303);
    expect((await check(sid, 'cap-cached', 'one')).status).toBe(303);
    expect((await check(sid, 'cap-fresh', 'one')).status, 'the repeat did not use the last request').toBe(303);
    expect((await check(sid, 'cap-cached', 'one')).status, 'cached, at the cap').toBe(303);
    expect(judge.requests).toHaveLength(2);
  });

  it('lets only one of two parallel checks have the last request', async () => {
    const { sid, id } = await creator();
    await importUnseen(sid, 'cap-race-a', 'cap-race-b');
    await spend(id, cap - 1);

    const statuses = await Promise.all([check(sid, 'cap-race-a', 'one'), check(sid, 'cap-race-b', 'one')]);
    expect(statuses.map((r) => r.status).sort()).toEqual([303, 429]);
    expect(judge.requests).toHaveLength(1);
  });

  it('counts each creator separately', async () => {
    const full = await creator();
    const other = await creator();
    await importUnseen(full.sid, 'cap-full');
    await importUnseen(other.sid, 'cap-other');
    await spend(full.id, cap);

    expect((await check(full.sid, 'cap-full', 'one')).status).toBe(429);
    expect((await check(other.sid, 'cap-other', 'one')).status).toBe(303);
  });

  it('starts again on the next UTC day', async () => {
    const { sid, id } = await creator();
    await importUnseen(sid, 'cap-next-day');
    await spend(id, cap, 1);

    expect((await check(sid, 'cap-next-day', 'one')).status).toBe(303);
    expect(judge.requests).toHaveLength(1);
  });
});

describe('the daily slop check cap on run_slop_check', () => {
  const run = (token: string, course: string) => mcp('run_slop_check', { course, lesson: 'one' }, token);

  it('shares the count with the web check, then says when to try again without asking the judge', async () => {
    const { sid, id } = await creator();
    const token = await mintToken(sid);
    await importUnseen(sid, 'cap-mcp-a', 'cap-mcp-b', 'cap-mcp-c');
    await spend(id, cap - 2);

    expect((await check(sid, 'cap-mcp-a', 'one')).status).toBe(303);
    await mcpOk('run_slop_check', { course: 'cap-mcp-b', lesson: 'one' }, token);

    const refused = await run(token, 'cap-mcp-c');
    expect(refused.result!.isError).toBe(true);
    expect(refused.result!.content[0]!.text).toBe(CAPPED);
    expect(judge.requests).toHaveLength(2);
    expect((await run(token, 'cap-mcp-b')).result!.isError, 'cached, at the cap').toBeFalsy();
  });
});
