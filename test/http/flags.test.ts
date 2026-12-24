import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlagView, NewFlag } from '~/domain';
import { appEnv } from '~/env';
import { FLAGS_PER_STATUS, reopenLesson, resolveFlag } from '~/store';
import { stmt } from '~/store/statements';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { app, form, json, signIn } from '../support';
import { SENTENCE, STEM, accept, check, draftCourse, editBlock, get, html, importAs, importCourse, lessonStates, publish, publishCourse, revOf } from './creator';
import { userIdOf } from './learner';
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

const ref = (slug: string, version = 1, lesson = 'one') => `${slug}/v${version}/${lesson}`;
const sentence = (slug: string, claim = 'intro#s0', note = 'This is wrong.'): NewFlag =>
  ({ lesson: ref(slug), target: { kind: 'sentence', claim }, kind: 'factual', note }) as NewFlag;
const quizFlag = (slug: string): NewFlag => ({ lesson: ref(slug), target: { kind: 'quiz', item: 'q1' }, kind: 'quiz', note: 'Two answers fit.' }) as NewFlag;

const file = (cookie: string | null, body: unknown) => json('/api/flags', cookie, body);
const fileOk = async (cookie: string, body: NewFlag): Promise<string> => {
  const res = await file(cookie, body);
  expect(res.status).toBe(201);
  const filed = (await res.json()) as { id: string; duplicate: boolean };
  expect(filed.duplicate).toBe(false);
  return filed.id;
};
const publicFlags = async (slug: string): Promise<FlagView[]> => ((await (await app(`/api/courses/${slug}/flags`)).json()) as { flags: FlagView[] }).flags;
const resolve = (cookie: string | null, slug: string, id: string, fields: Record<string, string>) => form(`/api/create/flags/${id}`, cookie, { course: slug, ...fields });

async function community(slug: string) {
  const creator = await publishCourse(await signIn(google.person()), slug);
  const person = google.person();
  return { creator, learner: await signIn(person), person };
}

async function publishedRows(slug: string, version = 1) {
  const all = (sql: string) => env.DB.prepare(sql).bind(slug, version).all();
  return JSON.stringify([
    (await all(`SELECT * FROM course_version WHERE course_id = ?1 AND version = ?2`)).results,
    (await all(`SELECT * FROM lesson WHERE course_id = ?1 AND version = ?2 ORDER BY id`)).results,
    (await all(`SELECT q.* FROM quiz_item q JOIN lesson l ON l.id = q.lesson_id WHERE l.course_id = ?1 AND l.version = ?2 ORDER BY q.id`)).results,
    (await all(`SELECT k.* FROM lesson_check k JOIN lesson l ON l.id = k.lesson_id WHERE l.course_id = ?1 AND l.version = ?2 ORDER BY k.lesson_id`)).results,
  ]);
}

describe('filing a flag', () => {
  it('lists a sentence flag and a quiz flag publicly as open, with the flagged text and no reporter', async () => {
    const { learner, person } = await community('flag-public');
    const sentenceId = await fileOk(learner, sentence('flag-public'));
    const quizId = await fileOk(learner, quizFlag('flag-public'));

    const res = await app('/api/courses/flag-public/flags');
    expect(res.status).toBe(200);
    const body = await res.text();
    const flags = (JSON.parse(body) as { flags: FlagView[] }).flags;
    expect(flags.map((f) => f.id).sort()).toEqual([sentenceId, quizId].sort());
    const byId = new Map(flags.map((f) => [f.id, f]));
    expect(byId.get(sentenceId)).toMatchObject({
      status: 'open', lessonSlug: 'one', lessonTitle: 'One', version: 1, kind: 'factual', note: 'This is wrong.', quote: SENTENCE.walks,
      target: { kind: 'sentence', claim: 'intro#s0' },
    });
    expect(byId.get(quizId)).toMatchObject({ status: 'open', quote: STEM, target: { kind: 'quiz', item: 'q1' } });

    const user = await userIdOf(person.sub);
    for (const secret of [user, person.email, person.name, person.sub]) expect(body).not.toContain(secret);
    expect(Object.keys(flags[0]!).some((k) => /reporter|user/i.test(k))).toBe(false);
  });

  it('serves the public list without a session and answers 404 for a course that is not published', async () => {
    await community('flag-visible');
    expect((await app('/api/courses/flag-visible/flags')).status).toBe(200);
    expect(await publicFlags('flag-visible')).toEqual([]);
    await importAs(await signIn(google.person()), 'flag-hidden-draft');
    expect((await app('/api/courses/flag-hidden-draft/flags')).status).toBe(404);
    expect((await app('/api/courses/no-such-course/flags')).status).toBe(404);
  });

  it('stores equation and block flags against the block they name, with that text as the quote', async () => {
    const { learner } = await community('flag-targets');
    await fileOk(learner, { lesson: ref('flag-targets'), target: { kind: 'equation', block: 'update' }, kind: 'render', note: 'Garbled.' } as NewFlag);
    await fileOk(learner, { lesson: ref('flag-targets'), target: { kind: 'block', block: 'intro' }, kind: 'other', note: 'Unclear.' } as NewFlag);
    const flags = await publicFlags('flag-targets');
    expect(flags.map((f) => [f.target, f.quote]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
      [{ kind: 'block', block: 'intro' }, `${SENTENCE.walks} ${SENTENCE.step}`],
      [{ kind: 'equation', block: 'update' }, 'x_{k+1} = x_k - \\eta \\nabla f(x_k)'],
    ]);
  });

  it('answers 401 signed out, 415 for a form, 400 for a malformed flag, and 404 for a target that is not in the lesson', async () => {
    const { learner } = await community('flag-refused');
    expect((await file(null, sentence('flag-refused'))).status).toBe(401);
    expect((await json('/api/flags', learner, 'x=1', 'application/x-www-form-urlencoded')).status).toBe(415);
    for (const bad of [{}, { ...sentence('flag-refused'), note: '' }, { ...sentence('flag-refused'), kind: 'rude' }]) {
      expect((await file(learner, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const missing = [
      sentence('flag-refused', 'gone#s0'),
      sentence('flag-refused', 'intro#s9'),
      sentence('flag-refused', 'update#s0'),
      { ...sentence('flag-refused'), lesson: 'flag-refused/v1/nope' },
      { ...sentence('flag-refused'), lesson: 'flag-refused/v7/one' },
      { ...quizFlag('flag-refused'), target: { kind: 'quiz', item: 'q9' } },
      { ...sentence('flag-refused'), target: { kind: 'equation', block: 'intro' } },
    ];
    for (const m of missing) expect((await file(learner, m)).status, JSON.stringify(m)).toBe(404);
    expect(await publicFlags('flag-refused')).toEqual([]);
  });

  it('refuses a flag on a lesson that is only a draft', async () => {
    const creator = await importAs(await signIn(google.person()), 'flag-draft-only');
    expect((await file(await signIn(google.person()), sentence('flag-draft-only'))).status).toBe(404);
    expect(await lessonStates(creator, 'flag-draft-only')).toEqual({ one: 'unchecked', two: 'unchecked' });
  });

  it('returns the first flag with 200 when the same learner flags the same target and kind again', async () => {
    const { learner } = await community('flag-dup');
    const first = await fileOk(learner, sentence('flag-dup'));
    const again = await file(learner, sentence('flag-dup', 'intro#s0', 'A different wording.'));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ id: first, duplicate: true });
    expect(await publicFlags('flag-dup')).toHaveLength(1);

    const otherKind = await file(learner, { ...sentence('flag-dup'), kind: 'citation' });
    expect(otherKind.status).toBe(201);
    const otherSentence = await file(learner, sentence('flag-dup', 'intro#s1'));
    expect(otherSentence.status).toBe(201);
    const other = await signIn(google.person());
    expect((await file(other, sentence('flag-dup'))).status, 'another learner is not a duplicate').toBe(201);
    expect(await publicFlags('flag-dup')).toHaveLength(4);
  });

  it('allows a new flag on a target once its flag was resolved', async () => {
    const { creator, learner } = await community('flag-again');
    const first = await fileOk(learner, sentence('flag-again'));
    expect((await resolve(creator, 'flag-again', first, { decision: 'reject', note: 'It is correct.' })).status).toBe(303);
    const second = await file(learner, sentence('flag-again'));
    expect(second.status).toBe(201);
    expect(((await second.json()) as { id: string }).id).not.toBe(first);
  });

  it('answers 409 at the open-flag cap from configuration, still returns a duplicate, and counts only open flags', async () => {
    const cap = appEnv(env).registry.limits.openFlagsPerLearner;
    const { creator, learner, person } = await community('flag-cap');
    const user = await userIdOf(person.sub);
    const first = await fileOk(learner, sentence('flag-cap'));
    await env.DB.batch(
      Array.from({ length: cap - 2 }, (_, i) =>
        env.DB
          .prepare(`INSERT INTO flag (id, lesson_id, block_id, kind, note, reporter_user_id, created_at) VALUES (?1, ?2, ?3, 'other', 'filler', ?4, ?5)`)
          .bind(`filler-${i}`, ref('flag-cap'), `filler-${i}`, user, Date.now()),
      ),
    );
    expect((await file(learner, quizFlag('flag-cap'))).status, 'the flag that reaches the cap').toBe(201);

    const over = await file(learner, sentence('flag-cap', 'intro#s1'));
    expect(over.status).toBe(409);
    expect(await over.text()).toMatch(/open flags/i);
    expect(await publicFlags('flag-cap')).toHaveLength(cap);

    const dup = await file(learner, sentence('flag-cap'));
    expect(dup.status).toBe(200);
    expect(await dup.json()).toEqual({ id: first, duplicate: true });

    const other = await signIn(google.person());
    expect((await file(other, sentence('flag-cap', 'intro#s1'))).status, 'the cap is per learner').toBe(201);

    expect((await resolve(creator, 'flag-cap', first, { decision: 'reject', note: '' })).status).toBe(303);
    expect((await file(learner, sentence('flag-cap', 'intro#s1'))).status, 'a resolved flag frees a slot').toBe(201);
  });
});

describe('the public flag list on a course with many flags', () => {
  const seed = (slug: string, status: 'open' | 'rejected', count: number, firstAt: number) =>
    env.DB.batch(
      Array.from({ length: count }, (_, i) =>
        env.DB
          .prepare(`INSERT INTO flag (id, lesson_id, block_id, kind, note, status, created_at, resolved_at) VALUES (?1, ?2, 'intro', 'other', ?3, ?4, ?5, ?6)`)
          .bind(`${slug}-${status}-${i}`, ref(slug), `${status} ${i}`, status, firstAt + i, status === 'open' ? null : firstAt + i),
      ),
    );

  it('returns every open flag when newer resolved flags outnumber the cap', async () => {
    await community('flag-many-resolved');
    await seed('flag-many-resolved', 'open', 3, 1_000);
    await seed('flag-many-resolved', 'rejected', FLAGS_PER_STATUS + 10, 10_000);
    const flags = await publicFlags('flag-many-resolved');
    expect(flags.filter((f) => f.status === 'open').map((f) => f.note)).toEqual(['open 2', 'open 1', 'open 0']);
    const resolved = flags.filter((f) => f.status === 'rejected');
    expect(resolved).toHaveLength(FLAGS_PER_STATUS);
    expect(resolved[0]!.note, 'the newest resolution is kept').toBe(`rejected ${FLAGS_PER_STATUS + 9}`);
  });

  it('keeps the newest open flags when there are more than the cap, and bounds the response', async () => {
    await community('flag-many-open');
    await seed('flag-many-open', 'open', FLAGS_PER_STATUS + 5, 1_000);
    const flags = await publicFlags('flag-many-open');
    expect(flags).toHaveLength(FLAGS_PER_STATUS);
    expect(flags[0]!.note).toBe(`open ${FLAGS_PER_STATUS + 4}`);
    expect(flags.at(-1)!.note).toBe('open 5');
  });
});

describe('the creator inbox on the review page', () => {
  it('shows open flags with the flagged text and the learner note, to the owner only', async () => {
    const { creator, learner } = await community('inbox-flags');
    const id = await fileOk(learner, sentence('inbox-flags'));
    const inbox = await html('/create/inbox-flags/', creator);
    const rows = await scan(inbox, '#inbox [data-flag-id]', ['data-flag-id', 'data-status']);
    expect(rows.map((r) => r.attrs)).toEqual([{ 'data-flag-id': id, 'data-status': 'open' }]);
    expect(rows[0]!.text).toContain(SENTENCE.walks);
    expect(rows[0]!.text).toContain('This is wrong.');
    expect(rows[0]!.text, 'the creator reads the words the reader chose from').toMatch(/A sentence.*Wrong or unsupported/);
    expect(await attr(inbox, `#inbox [data-flag-id="${id}"] button[name="decision"]`, 'value')).toEqual(['accept', 'reject']);

    expect((await get('/create/inbox-flags/', learner)).status).toBe(404);
    expect((await app('/create/inbox-flags/')).status).toBe(303);
  });
});

describe('a creator decision on a flag', () => {
  it('is refused with 404 for anyone who does not own the course, and the flag stays open', async () => {
    const { creator, learner } = await community('flag-owner');
    await publishCourse(await signIn(google.person()), 'flag-other-course');
    const id = await fileOk(learner, sentence('flag-owner'));
    const rival = await signIn(google.person());
    for (const who of [learner, rival]) {
      expect((await resolve(who, 'flag-owner', id, { decision: 'reject', note: 'mine' })).status).toBe(404);
      expect((await resolve(who, 'flag-owner', id, { decision: 'accept' })).status).toBe(404);
    }
    const elsewhere = await publishCourse(await signIn(google.person()), 'flag-elsewhere');
    expect((await resolve(elsewhere, 'flag-elsewhere', id, { decision: 'accept' })).status, 'the id is scoped to the course in the form').toBe(404);
    expect((await publicFlags('flag-owner'))[0]).toMatchObject({ status: 'open' });
    expect(await lessonStates(creator, 'flag-owner')).toEqual({ one: 'fresh', two: 'fresh' });
  });

  it('sends a signed-out visitor to sign in, refuses another origin, and refuses an unknown decision', async () => {
    const { creator, learner } = await community('flag-gate');
    const id = await fileOk(learner, sentence('flag-gate'));
    const out = await resolve(null, 'flag-gate', id, { decision: 'reject' });
    expect(out.status).toBe(303);
    expect(out.headers.get('location')).toMatch(/^\/signin\?next=/);
    const cross = await app(`/api/create/flags/${id}`, {
      method: 'POST',
      headers: { cookie: creator, origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ course: 'flag-gate', decision: 'accept' }),
    });
    expect(cross.status).toBeGreaterThanOrEqual(400);
    expect(cross.status).toBeLessThan(500);
    expect((await resolve(creator, 'flag-gate', id, { decision: 'shrug' })).status).toBe(400);
    expect((await resolve(creator, 'flag-gate', id, { decision: 'reject', note: 'x'.repeat(2000) })).status).toBe(400);
    expect((await publicFlags('flag-gate'))[0]).toMatchObject({ status: 'open' });
    expect(await lessonStates(creator, 'flag-gate')).toEqual({ one: 'fresh', two: 'fresh' });
  });

  it('rejects with a note that the public list shows without the reporter, and opens no draft', async () => {
    const { creator, learner, person } = await community('flag-reject');
    const id = await fileOk(learner, sentence('flag-reject'));
    const before = await publishedRows('flag-reject');
    const rev = await revOf(creator, 'flag-reject');
    const res = await resolve(creator, 'flag-reject', id, { decision: 'reject', note: '  The source says so on page 1.  ' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/create/flag-reject/#inbox');

    const listed = await app('/api/courses/flag-reject/flags');
    const body = await listed.text();
    expect((JSON.parse(body) as { flags: FlagView[] }).flags).toEqual([
      expect.objectContaining({ id, status: 'rejected', resolutionNote: 'The source says so on page 1.', note: 'This is wrong.', quote: SENTENCE.walks }),
    ]);
    for (const secret of [await userIdOf(person.sub), person.email, person.name]) expect(body).not.toContain(secret);
    expect(await publishedRows('flag-reject')).toBe(before);

    const review = await html('/create/flag-reject/', creator);
    expect(await attr(review, 'form.publish input[name="rev"]', 'value')).toEqual([rev]);
    expect(await scan(review, '.pill.state[data-status="unverified"]')).toEqual([]);
    expect(await lessonStates(creator, 'flag-reject')).toEqual({ one: 'fresh', two: 'fresh' });
    expect(await attr(review, `#inbox [data-flag-id="${id}"]`, 'data-status')).toEqual(['rejected']);
    expect((await scan(review, `#inbox [data-flag-id="${id}"]`))[0]!.text).toContain('The source says so on page 1.');
  });

  it('rejects without a note, and a second decision changes nothing', async () => {
    const { creator, learner } = await community('flag-twice');
    const id = await fileOk(learner, sentence('flag-twice'));
    const rev = await revOf(creator, 'flag-twice');
    expect((await resolve(creator, 'flag-twice', id, { decision: 'reject', note: '' })).status).toBe(303);
    expect((await publicFlags('flag-twice'))[0]).toMatchObject({ status: 'rejected', resolutionNote: null });
    expect((await resolve(creator, 'flag-twice', id, { decision: 'accept', note: 'Changed my mind.' })).status).toBe(303);
    expect((await publicFlags('flag-twice'))[0]).toMatchObject({ status: 'rejected', resolutionNote: null });
    expect(await lessonStates(creator, 'flag-twice')).toEqual({ one: 'fresh', two: 'fresh' });
    expect(await revOf(creator, 'flag-twice')).toBe(rev);
  });

  it('accepts by reopening exactly that lesson in a forked draft, blocking publish, with published rows untouched', async () => {
    const { creator, learner } = await community('flag-accept');
    const id = await fileOk(learner, sentence('flag-accept'));
    const before = await publishedRows('flag-accept');
    const sentBefore = judge.requests.length;

    const res = await resolve(creator, 'flag-accept', id, { decision: 'accept', note: 'Good catch.' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/create/flag-accept/#inbox');

    expect(await lessonStates(creator, 'flag-accept')).toEqual({ one: 'unchecked', two: 'fresh' });
    const review = await html('/create/flag-accept/', creator);
    expect(await attr(review, '#pub', 'disabled')).toEqual(['']);
    expect(await attr(review, '[data-blocker]', 'data-blocker')).toEqual(['unchecked']);
    expect(await attr(review, 'form.publish input[name="rev"]', 'value')).toEqual(['2']);
    expect(await publishedRows('flag-accept'), 'published rows are byte-identical').toBe(before);
    expect(judge.requests).toHaveLength(sentBefore);

    expect((await publicFlags('flag-accept'))[0]).toMatchObject({ id, status: 'accepted', resolutionNote: 'Good catch.', reopened: true });
    expect((await publish(creator, 'flag-accept', '2')).status, 'publish stays blocked').toBe(409);
    expect((await page('/courses/flag-accept/one/')).html).toContain('flag-accept/v1/one');
  });

  it('bumps the draft revision once when the same flag is accepted twice, even at the same time', async () => {
    const { creator, learner } = await community('flag-double');
    const id = await fileOk(learner, sentence('flag-double'));
    const [a, b] = await Promise.all([resolve(creator, 'flag-double', id, { decision: 'accept' }), resolve(creator, 'flag-double', id, { decision: 'accept' })]);
    expect([a.status, b.status]).toEqual([303, 303]);
    expect(await revOf(creator, 'flag-double')).toBe('2');
    expect((await resolve(creator, 'flag-double', id, { decision: 'accept' })).status).toBe(303);
    expect(await revOf(creator, 'flag-double')).toBe('2');
    expect((await publicFlags('flag-double'))).toHaveLength(1);
    expect(await lessonStates(creator, 'flag-double')).toEqual({ one: 'unchecked', two: 'fresh' });
  });

  it('changes nothing when the flag was resolved between the read and the write, as the loser of a race', async () => {
    const { creator, learner } = await community('flag-race');
    const id = await fileOk(learner, sentence('flag-race'));
    const owner = (await env.DB.prepare(`SELECT owner_user_id FROM course WHERE id = 'flag-race'`).first<{ owner_user_id: string }>())!.owner_user_id;
    await env.DB.prepare(`UPDATE flag SET status = 'rejected', resolved_at = 1 WHERE id = ?1`).bind(id).run();
    const stale = await reopenLesson(env.DB, owner, 'flag-race', 'one', () => ({
      guard: (free) => stmt(`EXISTS (SELECT 1 FROM flag WHERE id = ?${free} AND status = 'open')`, id),
      statements: [stmt(`UPDATE flag SET status = 'accepted' WHERE id = ?1 AND status = 'open'`, id)],
    }));
    expect(stale).toEqual({ kind: 'reopened', draftVersion: 2 });
    expect(await lessonStates(creator, 'flag-race'), 'the lesson keeps its check').toEqual({ one: 'fresh', two: 'fresh' });
    expect(await revOf(creator, 'flag-race'), 'only the fork set the revision').toBe('1');
    expect((await publicFlags('flag-race'))[0]).toMatchObject({ status: 'rejected' });
    expect(await resolveFlag(env.DB, owner, 'flag-race', id, { decision: 'accept', note: null }, Date.now())).toEqual({ kind: 'already-resolved' });
  });

  it('numbers a multi-parameter guard from the first free placeholder, so only a guard that holds reopens the lesson', async () => {
    const { creator, learner } = await community('flag-guard');
    const id = await fileOk(learner, sentence('flag-guard'));
    const owner = (await env.DB.prepare(`SELECT owner_user_id FROM course WHERE id = 'flag-guard'`).first<{ owner_user_id: string }>())!.owner_user_id;
    const guardOn = (kind: string) => () => ({
      guard: (free: number) => stmt(`EXISTS (SELECT 1 FROM flag WHERE id = ?${free} AND kind = ?${free + 1} AND status = 'open')`, id, kind),
      statements: [],
    });

    await reopenLesson(env.DB, owner, 'flag-guard', 'one', guardOn('citation'));
    expect(await lessonStates(creator, 'flag-guard'), 'the guard did not hold').toEqual({ one: 'fresh', two: 'fresh' });

    await reopenLesson(env.DB, owner, 'flag-guard', 'one', guardOn('factual'));
    expect(await lessonStates(creator, 'flag-guard')).toEqual({ one: 'unchecked', two: 'fresh' });
  });

  it('reopens each flagged lesson in the same draft and keeps edits already made there', async () => {
    const { creator, learner } = await community('flag-two-lessons');
    const one = await fileOk(learner, sentence('flag-two-lessons'));
    const two = await fileOk(learner, { lesson: ref('flag-two-lessons', 1, 'two'), target: { kind: 'sentence', claim: 'note#s0' }, kind: 'factual', note: 'Nope.' } as NewFlag);
    await resolve(creator, 'flag-two-lessons', one, { decision: 'accept' });
    await check(creator, 'flag-two-lessons', 'one');
    expect(await lessonStates(creator, 'flag-two-lessons')).toEqual({ one: 'fresh', two: 'fresh' });
    expect((await editBlock(creator, 'flag-two-lessons', 'two', 'note', 'Momentum helps a lot.')).status).toBe(303);
    await resolve(creator, 'flag-two-lessons', two, { decision: 'accept' });
    expect(await lessonStates(creator, 'flag-two-lessons')).toEqual({ one: 'fresh', two: 'unchecked' });
    expect((await scan(await html('/create/flag-two-lessons/two/', creator), '.block-edit textarea'))[0]!.text).toContain('Momentum helps a lot.');
    const drafts = await env.DB.prepare(`SELECT version FROM course_version WHERE course_id = 'flag-two-lessons' AND published_at IS NULL`).all();
    expect(drafts.results).toEqual([{ version: 2 }]);
  });

  it('clears the gate again after a re-check, and the flag keeps pointing at the version it was filed on', async () => {
    const { creator, learner } = await community('flag-recheck');
    const id = await fileOk(learner, sentence('flag-recheck'));
    await resolve(creator, 'flag-recheck', id, { decision: 'accept' });
    expect((await check(creator, 'flag-recheck', 'one')).status).toBe(303);
    expect(await lessonStates(creator, 'flag-recheck')).toEqual({ one: 'fresh', two: 'fresh' });
    expect(await attr(await html('/create/flag-recheck/', creator), '#pub', 'disabled')).toEqual([null]);
    expect((await publish(creator, 'flag-recheck')).status).toBe(303);
    expect((await publicFlags('flag-recheck'))[0]).toMatchObject({ id, version: 1, status: 'accepted' });
  });

  it('reopens the lesson of the current course when the flag was filed on an older version', async () => {
    const { creator, learner } = await community('flag-old');
    const id = await fileOk(learner, { lesson: ref('flag-old', 1, 'two'), target: { kind: 'sentence', claim: 'note#s0' }, kind: 'factual', note: 'Old.' } as NewFlag);
    await editBlock(creator, 'flag-old', 'two', 'note', 'Momentum helps a lot.');
    await check(creator, 'flag-old', 'two');
    await accept(creator, 'flag-old', 'two', 'note#s0', 'Background fact.');
    expect((await publish(creator, 'flag-old')).status).toBe(303);
    expect(await lessonStates(creator, 'flag-old')).toEqual({ one: 'fresh', two: 'fresh' });

    await resolve(creator, 'flag-old', id, { decision: 'accept' });
    const drafts = await env.DB.prepare(`SELECT version FROM course_version WHERE course_id = 'flag-old' AND published_at IS NULL`).all();
    expect(drafts.results).toEqual([{ version: 3 }]);
    expect(await lessonStates(creator, 'flag-old')).toEqual({ one: 'fresh', two: 'unchecked' });
    expect((await publicFlags('flag-old'))[0]).toMatchObject({ version: 1, status: 'accepted', reopened: true });
  });

  it('accepts a flag on a lesson the course no longer has, opening no draft', async () => {
    const { creator, learner } = await community('flag-gone');
    const id = await fileOk(learner, { lesson: ref('flag-gone', 1, 'two'), target: { kind: 'sentence', claim: 'note#s0' }, kind: 'factual', note: 'Old.' } as NewFlag);
    const course = draftCourse('flag-gone');
    expect((await importCourse(creator, { ...course, lessons: [course.lessons[0]!] })).status).toBe(200);
    await check(creator, 'flag-gone', 'one');
    expect((await publish(creator, 'flag-gone')).status).toBe(303);
    const rev = await revOf(creator, 'flag-gone');

    expect((await resolve(creator, 'flag-gone', id, { decision: 'accept', note: 'Lesson removed.' })).status).toBe(303);
    expect((await publicFlags('flag-gone'))[0]).toMatchObject({ status: 'accepted', reopened: false, resolutionNote: 'Lesson removed.' });
    expect(await revOf(creator, 'flag-gone')).toBe(rev);
    expect(await lessonStates(creator, 'flag-gone')).toEqual({ one: 'fresh' });
  });
});

describe('deleting an account', () => {
  it('keeps the learner flag for the creator with no reporter, and frees the cap for nobody else', async () => {
    const { learner, person } = await community('flag-account');
    const id = await fileOk(learner, sentence('flag-account'));
    expect((await form('/account/delete', learner, { confirm: 'delete' })).status).toBe(303);
    const row = await env.DB.prepare(`SELECT reporter_user_id FROM flag WHERE id = ?1`).bind(id).first();
    expect(row).toEqual({ reporter_user_id: null });
    expect((await publicFlags('flag-account'))[0]).toMatchObject({ id, status: 'open' });
    expect(await env.DB.prepare(`SELECT 1 FROM user WHERE google_sub = ?1`).bind(person.sub).first()).toBeNull();
  });
});
