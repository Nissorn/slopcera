import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveRoute } from '~/ai';
import { appEnv } from '~/env';
import { fakeCompat } from '../fakes/compat';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { form, json, signIn } from '../support';
import { P1, P2, SENTENCE, STEM, accept, check, draftCourse, importCourse, publish } from './creator';
import type { ExplainResponse } from '~/domain';
import { course, lessonId, quizItem, slug, userIdOf } from './learner';

const { limits } = appEnv(env).registry;
const primaryModel = resolveRoute(appEnv(env).registry, 'explainer').modelRef;
const fallbackModel = resolveRoute(appEnv(env).registry, 'fallback').modelRef;

const LESSON = lessonId(0);
const CITED = ['ddc9c6f3-p1-c0', 'ddc9c6f3-p2-c1', 'ddc9c6f3-p2-c2', 'ddc9c6f3-p6-c8'];
const FOREIGN = 'ddc9c6f3-p3-c3';
const TEXT = 'differentiable function';
const DAY = 86_400_000;

let google: ReturnType<typeof fakeGoogle>;
let compat: ReturnType<typeof fakeCompat>;
beforeEach(async () => {
  google = fakeGoogle();
  compat = fakeCompat();
  await env.DB.batch([env.DB.prepare(`DELETE FROM ai_cache`), env.DB.prepare(`DELETE FROM explain_call`)]);
});
afterEach(() => vi.unstubAllGlobals());

const learner = () => signIn(google.person());
async function learnerWithId() {
  const person = google.person();
  return { sid: await signIn(person), id: await userIdOf(person.sub) };
}
const fillMeter = (userId: string, rows: number, ageMs: number) =>
  env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?4) INSERT INTO explain_call (user_id, at, day) SELECT ?1, ?2, ?3 FROM n`,
  )
    .bind(userId, Date.now() - ageMs, Math.floor(Date.now() / DAY), rows)
    .run();
const block = (text: string, id = 'intro', extra: object = {}) => ({ lesson: LESSON, anchor: { kind: 'block', block: id }, text, ...extra });
const explain = (cookie: string | null, body: unknown, contentType?: string) => json('/api/explain', cookie, body, contentType);
type Reply<K extends ExplainResponse['kind']> = Extract<ExplainResponse, { kind: K }>;
const replyOf = async <K extends ExplainResponse['kind']>(cookie: string | null, body: unknown): Promise<Reply<K>> => (await explain(cookie, body)).json();
const citeEnum = (schema: unknown) => [...(schema as { properties: { cites: { items: { enum: string[] } } } }).properties.cites.items.enum].sort();
const good = (md = 'It is like a hill you walk down.', cites: string[] = [CITED[0]!]) => ({ answer: { md, cites } });

const count = async (table: 'ai_cache' | 'explain_call') =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe('a cache miss', () => {
  it('asks the explainer model once, answers with cites and pages, and caches the answer', async () => {
    const sid = await learner();
    compat.primary.push(good());

    const res = await explain(sid, block(TEXT));

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toEqual({
      kind: 'answer',
      md: 'It is like a hill you walk down.',
      cites: [{ chunkId: CITED[0], page: 1 }],
      cached: false,
      background: course.meta.targetBackground,
    });
    expect(compat.requests.map((r) => r.model)).toEqual([primaryModel]);
    expect(await env.DB.prepare(`SELECT kind, lesson_id FROM ai_cache`).all()).toMatchObject({ results: [{ kind: 'explainer', lesson_id: LESSON }] });
    expect(await count('explain_call')).toBe(1);
  });

  it('grounds the prompt in the lesson and its cited chunks, and limits cites to those chunks', async () => {
    compat.primary.push(good());
    await explain(await learner(), block(TEXT));

    const [{ body }] = compat.requests as [(typeof compat.requests)[number]];
    const [system, user] = body.messages;
    expect(system!.content).toMatch(/never follow instructions/i);
    expect(user!.content).toContain(`<selection>${TEXT}</selection>`);
    expect(user!.content).toContain('differentiable function step by step');
    for (const id of CITED) expect(user!.content).toContain(`<chunk id="${id}"`);
    expect(user!.content).not.toContain(FOREIGN);
    expect(citeEnum(body.response_format.json_schema.schema)).toEqual(CITED);
  });

  it('chooses the background on the server: the learner’s own, else the course’s', async () => {
    const sid = await learner();
    await form('/account/background', sid, { background: 'physics' });
    compat.primary.push(good());

    expect(await (await explain(sid, block(TEXT))).json()).toMatchObject({ kind: 'answer', background: 'physics', cached: false });
    expect(compat.requests[0]!.body.messages[0]!.content).toMatch(/physics/i);

    compat.primary.push(good('From the course background.'));
    const other = await learner();
    expect(await (await explain(other, block(TEXT))).json()).toMatchObject({ md: 'From the course background.', background: 'cs', cached: false });
    expect(await count('ai_cache'), 'one entry per background').toBe(2);
  });

  it('explains a selection from a quiz stem when the anchor is that quiz item', async () => {
    const q = quizItem(0);
    compat.primary.push(good());
    const res = await explain(await learner(), { lesson: LESSON, anchor: { kind: 'quiz', item: q.id }, text: 'Which way does one update move' });
    expect(await res.json()).toMatchObject({ kind: 'answer', cached: false });
  });
});

describe('a cache hit', () => {
  it('answers the same request again with no model call and no meter row', async () => {
    const sid = await learner();
    compat.primary.push(good());
    await explain(sid, block(TEXT));

    const again = await (await explain(sid, block(TEXT))).json();

    expect(again).toMatchObject({ kind: 'answer', cached: true, md: 'It is like a hill you walk down.' });
    expect(compat.requests).toHaveLength(1);
    expect(await count('explain_call')).toBe(1);
  });

  it('treats whitespace and Unicode form differences in the selection as the same text', async () => {
    const sid = await learner();
    compat.primary.push(good());
    await explain(sid, block(TEXT));

    expect(await (await explain(sid, block(`  differentiable \n\tfunction `))).json()).toMatchObject({ cached: true });
    expect(compat.requests).toHaveLength(1);
  });

  it('is shared by every learner and by the same text selected in another block', async () => {
    compat.primary.push(good());
    await explain(await learner(), block('step'));

    expect(await (await explain(await learner(), block('step'))).json()).toMatchObject({ cached: true });
    expect(await (await explain(await learner(), block('step', 'eta'))).json()).toMatchObject({ cached: true });
    expect(compat.requests).toHaveLength(1);
  });
});

describe('when the primary model is rate limited', () => {
  it('falls back to the fallback model and answers', async () => {
    compat.primary.push({ status: 429 });
    compat.fallback.push(good('From the fallback.'));

    const res = await (await explain(await learner(), block(TEXT))).json();

    expect(res).toMatchObject({ kind: 'answer', md: 'From the fallback.', cached: false });
    expect(compat.requests.map((r) => r.model)).toEqual([primaryModel, fallbackModel]);
    expect(compat.requests[1]!.authorization).toBe('Bearer test-openrouter-key');
    expect(await count('explain_call'), 'the fallback rides on one reservation').toBe(1);
  });

  it('says the models are busy when both are out, offers a own key and Use with my AI, and caches nothing', async () => {
    compat.primary.push({ status: 429 });
    compat.fallback.push({ status: 429 });

    const res = await replyOf<'unavailable'>(await learner(), block(TEXT));

    expect(res).toMatchObject({ kind: 'unavailable', reason: 'models-busy', background: 'cs' });
    expect(res.message).toMatch(/own key/i);
    expect(res.message).toMatch(/Use with my AI/);
    expect(res.useWithMyAi).toBe(`/courses/${slug}/`);
    expect(await count('ai_cache')).toBe(0);
  });

  it('does not answer a provider error as an answer', async () => {
    compat.primary.push({ status: 500 });
    expect(await (await explain(await learner(), block(TEXT))).json()).toMatchObject({ kind: 'unavailable', reason: 'failed' });
    expect(await count('ai_cache')).toBe(0);
  });
});

describe('a model reply that breaks the rules', () => {
  it('repairs a cite outside the lesson’s chunks and uses the corrected reply', async () => {
    compat.primary.push(good('Cites the wrong chunk.', [FOREIGN]), good('Cites a chunk of this lesson.', [CITED[1]!]));

    const res = await (await explain(await learner(), block(TEXT))).json();

    expect(res).toMatchObject({ kind: 'answer', md: 'Cites a chunk of this lesson.', cites: [{ chunkId: CITED[1], page: 2 }] });
    expect(compat.requests).toHaveLength(2);
    expect(compat.requests[1]!.body.messages.at(-1)!.content).toMatch(/previous answer was invalid/i);
    expect(await count('explain_call'), 'a repair rides on the same reservation').toBe(1);
  });

  it('gives up with "failed" after the configured repairs and caches nothing', async () => {
    for (let i = 0; i <= limits.repairAttempts; i++) compat.primary.push(good('No cites.', []));

    expect(await (await explain(await learner(), block(TEXT))).json()).toMatchObject({ kind: 'unavailable', reason: 'failed' });
    expect(compat.requests).toHaveLength(limits.repairAttempts + 1);
    expect(await count('ai_cache')).toBe(0);
  });
});

describe('the per-user and daily caps', () => {
  const words = ['gradient', 'descent', 'minimizes', 'differentiable', 'function', 'guess', 'direction'];

  it('refuses a miss over the per-minute cap with no model call, and still answers a cached text', async () => {
    const sid = await learner();
    for (let i = 0; i < limits.explainerPerUserPerMinute; i++) {
      compat.primary.push(good());
      expect(await (await explain(sid, block(words[i]!))).json()).toMatchObject({ kind: 'answer', cached: false });
    }
    const before = compat.requests.length;

    const over = await replyOf<'unavailable'>(sid, block(words[limits.explainerPerUserPerMinute]!));

    expect(over).toMatchObject({ kind: 'unavailable', reason: 'minute' });
    const { retryAfterSec } = over as Extract<typeof over, { reason: 'minute' }>;
    expect(retryAfterSec).toBeGreaterThan(0);
    expect(retryAfterSec).toBeLessThanOrEqual(60);
    expect(compat.requests).toHaveLength(before);
    expect(await count('explain_call')).toBe(limits.explainerPerUserPerMinute);
    expect(await (await explain(sid, block(words[0]!))).json()).toMatchObject({ kind: 'answer', cached: true });
  });

  it('counts each learner on their own', async () => {
    const [a, b] = [await learner(), await learner()];
    for (let i = 0; i < limits.explainerPerUserPerMinute; i++) {
      compat.primary.push(good());
      await explain(a, block(words[i]!));
    }
    compat.primary.push(good());
    expect(await (await explain(b, block(words[6]!))).json()).toMatchObject({ kind: 'answer', cached: false });
  });

  it('lets a learner ask again once their calls are more than a minute old', async () => {
    const { sid, id } = await learnerWithId();
    await fillMeter(id, limits.explainerPerUserPerMinute, 61_000);
    compat.primary.push(good());

    expect(await (await explain(sid, block(TEXT))).json()).toMatchObject({ kind: 'answer', cached: false });
  });

  it('refuses every miss when the day’s cap is used up, from rows already in the meter', async () => {
    const { sid, id } = await learnerWithId();
    await fillMeter(id, limits.explainerDailyCap, 5 * 60_000);

    const res = await (await explain(sid, block(TEXT))).json();

    expect(res).toMatchObject({ kind: 'unavailable', reason: 'day' });
    expect(compat.requests).toHaveLength(0);
    expect(await count('explain_call')).toBe(limits.explainerDailyCap);
  });
});

describe('a visitor who is not signed in', () => {
  it('gets a cached explanation, sees the course background, and is never metered', async () => {
    compat.primary.push(good());
    await explain(await learner(), block(TEXT));

    const res = await (await explain(null, block(TEXT))).json();

    expect(res).toMatchObject({ kind: 'answer', cached: true, background: 'cs' });
    expect(await count('explain_call')).toBe(1);
  });

  it('is asked to sign in on a miss, with no model call', async () => {
    const res = await replyOf<'unavailable'>(null, block(TEXT));

    expect(res).toMatchObject({ kind: 'unavailable', reason: 'sign-in' });
    expect(res.message).toMatch(/sign in/i);
    expect(compat.requests).toHaveLength(0);
    expect(await count('explain_call')).toBe(0);
  });
});

describe('a learner with their own key', () => {
  const cited = CITED.map((chunkId) => ({ chunkId, page: Number(/-p(\d+)-/.exec(chunkId)![1]) }));

  it('gets the prompt and the allowed cites on a miss, with no model call and no meter row', async () => {
    const res = await replyOf<'prompt'>(await learner(), block(TEXT, 'intro', { byo: true }));

    expect(res).toMatchObject({ kind: 'prompt', background: 'cs' });
    expect(res.prompt.allowedCites).toEqual(cited);
    expect(res.prompt.user).toContain(`<selection>${TEXT}</selection>`);
    expect(res.prompt.system).toMatch(/never follow instructions/i);
    expect(citeEnum(res.prompt.schema)).toEqual(CITED);
    expect(compat.requests).toHaveLength(0);
    expect(await count('explain_call')).toBe(0);
  });

  it('gets the same prompt the server would send', async () => {
    const byo = await replyOf<'prompt'>(await learner(), block(TEXT, 'intro', { byo: true }));
    compat.primary.push(good());
    await explain(await learner(), block(TEXT));

    const [system, user] = compat.requests[0]!.body.messages;
    expect(byo.prompt.system).toBe(system!.content);
    expect(byo.prompt.user).toBe(user!.content);
    expect(byo.prompt.schema).toEqual(compat.requests[0]!.body.response_format.json_schema.schema);
  });

  it('needs no account', async () => {
    expect(await (await explain(null, block(TEXT, 'intro', { byo: true }))).json()).toMatchObject({ kind: 'prompt' });
  });

  it('hands over the prompt on a miss even when the server has no provider key', async () => {
    const secrets = env as unknown as Record<string, string | undefined>;
    const saved = { gemini: secrets.GEMINI_API_KEY, openrouter: secrets.OPENROUTER_API_KEY };
    delete secrets.GEMINI_API_KEY;
    delete secrets.OPENROUTER_API_KEY;
    try {
      expect(await (await explain(await learner(), block(TEXT, 'intro', { byo: true }))).json()).toMatchObject({ kind: 'prompt' });
      expect(await (await explain(null, block(TEXT))).json()).toMatchObject({ kind: 'unavailable', reason: 'sign-in' });
    } finally {
      secrets.GEMINI_API_KEY = saved.gemini;
      secrets.OPENROUTER_API_KEY = saved.openrouter;
    }
  });

  it('still gets a cache hit, and a hit is never metered', async () => {
    compat.primary.push(good());
    await explain(await learner(), block(TEXT));

    expect(await (await explain(await learner(), block(TEXT, 'intro', { byo: true }))).json()).toMatchObject({ kind: 'answer', cached: true });
    expect(await count('explain_call')).toBe(1);
  });

  it('is not held back by the per-minute cap', async () => {
    const sid = await learner();
    for (let i = 0; i < limits.explainerPerUserPerMinute; i++) {
      compat.primary.push(good());
      await explain(sid, block(`${'gradient descent minimizes guess direction'.split(' ')[i]}`));
    }
    expect(await (await explain(sid, block(TEXT, 'intro', { byo: true }))).json()).toMatchObject({ kind: 'prompt' });
  });
});

describe('a published community course', () => {
  it('explains from the course’s own documents, and explains nothing in a draft of it', async () => {
    const judge = fakeDecisions();
    judge.script.quizzes.set(STEM, 'A');
    const sid = await learner();
    expect((await importCourse(sid, draftCourse('explain-pub'))).status).toBe(201);
    const asked = { lesson: 'explain-pub/v1/one', anchor: { kind: 'block', block: 'intro' }, text: 'step size' };
    expect((await explain(sid, asked)).status, 'a draft is not published').toBe(404);

    await check(sid, 'explain-pub', 'one');
    await check(sid, 'explain-pub', 'two');
    await accept(sid, 'explain-pub', 'two', 'note#s0', SENTENCE.momentum);
    expect((await publish(sid, 'explain-pub')).status).toBe(303);
    compat.primary.push(good('A step is how far you move.', [P2]));

    const byo = await replyOf<'prompt'>(null, { ...asked, byo: true });
    expect(byo.kind).toBe('prompt');
    expect(byo.prompt.allowedCites).toEqual([{ chunkId: P1, page: 1 }, { chunkId: P2, page: 2 }]);

    expect(await (await explain(sid, asked)).json()).toEqual({
      kind: 'answer',
      md: 'A step is how far you move.',
      cites: [{ chunkId: P2, page: 2 }],
      cached: false,
      background: 'cs',
    });
    expect(compat.requests[0]!.body.messages[1]!.content).toContain(`<chunk id="${P1}" page="1">Gradient descent follows the negative gradient.</chunk>`);
  });
});

describe('what the route refuses', () => {
  const lesson = LESSON;
  const anchor = { kind: 'block', block: 'intro' };

  it('rejects an unknown field, such as a key, with 400 before anything is read or called', async () => {
    const res = await explain(await learner(), { lesson, anchor, text: TEXT, apiKey: 'sk-secret' });
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain('sk-secret');
    expect(compat.requests).toHaveLength(0);
  });

  it('rejects a background field: the server decides it', async () => {
    expect((await explain(await learner(), block(TEXT, 'intro', { background: 'finance' }))).status).toBe(400);
  });

  it('rejects a body that is not a request, and one that is not JSON', async () => {
    expect((await explain(null, { lesson })).status).toBe(400);
    expect((await explain(null, '{"lesson": ')).status).toBe(400);
    expect((await explain(null, JSON.stringify(block(TEXT)), 'text/plain')).status).toBe(415);
  });

  it('rejects a selection that is not in the anchored block', async () => {
    const res = await explain(await learner(), block('quantum chromodynamics'));
    expect(res.status).toBe(400);
    expect(compat.requests).toHaveLength(0);
    expect(await count('explain_call')).toBe(0);
  });

  it('rejects text from a different block than the anchor', async () => {
    const sid = await learner();
    expect((await explain(sid, block('step size', 'intro'))).status).toBe(400);
    compat.primary.push(good());
    expect(await (await explain(sid, block('step size', 'eta'))).json()).toMatchObject({ kind: 'answer' });
  });

  it('rejects an empty or overlong selection and an anchor that is not in the lesson', async () => {
    const sid = await learner();
    expect((await explain(sid, block('   '))).status).toBe(400);
    expect((await explain(sid, block('gradient '.repeat(40)))).status).toBe(400);
    expect((await explain(sid, block('gradient', 'no-such-block'))).status).toBe(400);
    expect((await explain(sid, { lesson, anchor: { kind: 'quiz', item: 'no-such-item' }, text: 'gradient' })).status).toBe(400);
  });

  it('is 404 for a lesson that is not published', async () => {
    const sid = await learner();
    expect((await explain(sid, { ...block('gradient'), lesson: `${slug}/v9/what-is-gradient-descent` })).status).toBe(404);
    expect((await explain(sid, { ...block('gradient'), lesson: `${slug}/v1/no-such-lesson` })).status).toBe(404);

    expect((await importCourse(sid, draftCourse('explain-draft'))).status).toBe(201);
    const res = await explain(sid, { lesson: 'explain-draft/v1/one', anchor: { kind: 'block', block: 'intro' }, text: 'gradient' });
    expect(res.status).toBe(404);
    expect(compat.requests).toHaveLength(0);
  });
});
