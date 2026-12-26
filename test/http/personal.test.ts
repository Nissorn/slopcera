import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type PersonalItem, type VerifiedCourse, lessonRowId } from '~/domain';
import { courseStatements, runStatements } from '~/store';
import { SEED_PUBLISHED_AT, seedCourse } from '../../seed';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { STEM, get, html, importAs, lessonStates, publishCourse } from './creator';
import { lessonId, lessonUrl, userIdOf } from './learner';
import { attr, page, scan } from './page';
import { app, form, json, signIn } from '../support';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(async () => {
  google = fakeGoogle();
  fakeDecisions().script.quizzes.set(STEM, 'A');
  await env.DB.prepare(`DELETE FROM ai_cache`).run();
});
afterEach(() => vi.unstubAllGlobals());

type Note = { kind: 'note'; lesson: string; block: string; md: string };
const note = (lesson: string, block: string, md = 'My note.'): Note => ({ kind: 'note', lesson, block, md });
const add = (cookie: string | null, body: unknown) => json('/api/personal', cookie, body);
const addOk = async (cookie: string, body: unknown): Promise<PersonalItem> => {
  const res = await add(cookie, body);
  expect(res.status).toBe(201);
  return ((await res.json()) as { item: PersonalItem }).item;
};
const items = async (cookie: string | null, lesson: string): Promise<PersonalItem[]> => {
  const res = await app(`/api/personal?lesson=${encodeURIComponent(lesson)}`, cookie ? { headers: { cookie } } : undefined);
  expect(res.status).toBe(200);
  return ((await res.json()) as { items: PersonalItem[] }).items;
};
const remove = (cookie: string | null, id: string) => app(`/api/personal/${id}`, { method: 'DELETE', headers: cookie ? { cookie } : {} });
const suggest = (cookie: string | null, id: string, body: unknown) => json(`/api/personal/${id}/suggest`, cookie, body);
const decide = (cookie: string | null, slug: string, id: string, decision: string) => form(`/api/create/suggestions/${id}`, cookie, { course: slug, decision });

const seedRows = async () => {
  const rows = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM lesson ORDER BY id`),
    env.DB.prepare(`SELECT * FROM quiz_item ORDER BY id`),
    env.DB.prepare(`SELECT * FROM course_version ORDER BY course_id, version`),
  ]);
  return JSON.stringify(rows.map((r) => r.results));
};

describe('personal items', () => {
  it('adds a note anchored to a block and lists it for its author only, without enrollment', async () => {
    const sid = await signIn(google.person());
    const item = await addOk(sid, note(lessonId(0), 'rule', 'Remember the minus sign.'));
    expect(item).toMatchObject({ kind: 'note', source: 'web', block: 'rule', md: 'Remember the minus sign.', quote: null, cites: [], suggestion: 'none', orphan: false, version: 1 });
    expect(await items(sid, lessonId(0))).toEqual([item]);
    expect(await items(sid, lessonId(1)), 'another lesson').toEqual([]);

    const other = await signIn(google.person());
    expect(await items(other, lessonId(0))).toEqual([]);
    expect(await remove(other, item.id)).toHaveProperty('status', 204);
    expect(await items(sid, lessonId(0)), 'someone else cannot delete it').toEqual([item]);
  });

  it('keeps the quote and cites of a saved explanation, and lists items oldest first', async () => {
    const sid = await signIn(google.person());
    const first = await addOk(sid, note(lessonId(0), 'intro', 'First.'));
    const saved = await addOk(sid, {
      kind: 'saved_explanation', lesson: lessonId(0), block: 'eta', md: 'It is the step size.', quote: 'the learning rate', cites: ['ddc9c6f3-p1-c0'],
    });
    expect(saved).toMatchObject({ kind: 'saved_explanation', quote: 'the learning rate', cites: ['ddc9c6f3-p1-c0'] });
    expect((await items(sid, lessonId(0))).map((i) => i.id)).toEqual([first.id, saved.id]);
  });

  it('answers 401 signed out, 415 for a form, 400 for a bad item, and 404 for a lesson or block that is not published', async () => {
    const sid = await signIn(google.person());
    expect((await add(null, note(lessonId(0), 'rule'))).status).toBe(401);
    expect((await app(`/api/personal?lesson=${lessonId(0)}`)).status).toBe(401);
    expect((await json('/api/personal', sid, 'kind=note', 'application/x-www-form-urlencoded')).status).toBe(415);
    for (const bad of [{}, note(lessonId(0), 'rule', ''), note(lessonId(0), 'rule', 'x'.repeat(4001)), { ...note(lessonId(0), 'rule'), kind: 'agent_addition' }, note('not a ref', 'rule')]) {
      expect((await add(sid, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await app('/api/personal?lesson=nonsense', { headers: { cookie: sid } })).status).toBe(400);
    expect((await add(sid, note(lessonId(0), 'no-such-block'))).status).toBe(404);
    expect((await add(sid, note('gradient-descent-primer/v1/no-such-lesson', 'rule'))).status).toBe(404);
    expect((await add(sid, note('gradient-descent-primer/v9/step-size', 'rule'))).status).toBe(404);
    expect(await items(sid, lessonId(0))).toEqual([]);
  });

  it('refuses a note on a lesson that is only a draft', async () => {
    const creator = await signIn(google.person());
    await importAs(creator, 'personal-draft');
    expect((await add(creator, note('personal-draft/v1/one', 'intro'))).status).toBe(404);
  });

  it('deletes an item, and deleting it again is not an error', async () => {
    const sid = await signIn(google.person());
    const item = await addOk(sid, note(lessonId(0), 'rule'));
    expect((await remove(sid, item.id)).status).toBe(204);
    expect(await items(sid, lessonId(0))).toEqual([]);
    expect((await remove(sid, item.id)).status).toBe(204);
    expect((await remove(null, item.id)).status).toBe(401);
  });

  it('never changes a lesson row or the lesson page, on the seed course or a community course', async () => {
    const creator = await publishCourse(await signIn(google.person()), 'personal-pages');
    const sid = await signIn(google.person());
    const beforeRows = await seedRows();
    const seedPage = await page(lessonUrl(0));
    const communityPage = await page('/courses/personal-pages/one/');

    const a = await addOk(sid, note(lessonId(0), 'rule'));
    const b = await addOk(sid, note('personal-pages/v1/one', 'intro', 'Mine.'));
    expect((await suggest(sid, b.id, { suggest: true })).status).toBe(204);
    expect((await suggest(sid, a.id, { suggest: true })).status).toBe(204);
    await decide(creator, 'personal-pages', b.id, 'used');
    expect((await suggest(sid, a.id, { suggest: false })).status).toBe(204);
    await remove(sid, a.id);

    expect(await seedRows()).toBe(beforeRows);
    expect((await page(lessonUrl(0))).html).toBe(seedPage.html);
    expect((await page('/courses/personal-pages/one/')).html).toBe(communityPage.html);
    expect((await page('/courses/personal-pages/one/', { headers: { cookie: sid } })).html).toBe(communityPage.html);
  });
});

describe('items across versions', () => {
  const SLUG = 'personal-versions';
  const base = seedCourse('gradient-descent-primer');
  const lesson = (slug: string) => base!.lessons.find((l) => l.slug === slug)!;
  const verdicts = (slug: string) => base!.verification.lessons.find((l) => l.lesson === slug)!;

  function build(dropBlock: string | null): VerifiedCourse {
    const slugs = ['what-is-gradient-descent', 'step-size'];
    return {
      ...base!,
      meta: { ...base!.meta, slug: SLUG as never, title: 'Personal versions' },
      lessons: slugs.map((s) => ({ ...lesson(s), prerequisites: [], blocks: lesson(s).blocks.filter((b) => b.id !== dropBlock) })),
      verification: { ...base!.verification, lessons: slugs.map((s) => verdicts(s)) },
    };
  }
  const publish = (course: VerifiedCourse, version: number) =>
    runStatements(env.DB, courseStatements({ kind: 'seed', course, version, publishedAt: SEED_PUBLISHED_AT + version }));
  const id = (version: number, slug = 'what-is-gradient-descent') => lessonRowId(SLUG as never, version, slug as never);

  it('shows an item written on version 1 on version 2 by slug, and marks it orphaned when its block is gone', async () => {
    await publish(build(null), 1);
    const sid = await signIn(google.person());
    const kept = await addOk(sid, note(id(1), 'intro', 'Kept.'));
    const lost = await addOk(sid, note(id(1), 'aside', 'Lost.'));
    expect(kept.version).toBe(1);

    await publish(build('aside'), 2);
    const onTwo = await items(sid, id(2));
    expect(onTwo.map((i) => [i.md, i.version, i.orphan])).toEqual([['Kept.', 1, false], ['Lost.', 1, true]]);
    expect((await items(sid, id(1))).map((i) => i.orphan), 'version 1 still has both blocks').toEqual([false, false]);

    const mine = await addOk(sid, note(id(2), 'eta', 'On two.'));
    expect(mine.version).toBe(2);
    expect((await items(sid, id(1))).map((i) => i.md), 'listed by slug from either version').toEqual(['Kept.', 'Lost.', 'On two.']);
    expect(await items(sid, id(2, 'step-size'))).toEqual([]);
    expect(lost.block).toBe('aside');
  });
});

describe('suggesting an item to the creator', () => {
  async function setup(slug: string) {
    const creator = await publishCourse(await signIn(google.person()), slug);
    const person = google.person();
    const learner = await signIn(person);
    const item = await addOk(learner, note(`${slug}/v1/one`, 'intro', 'Add a picture of a hill.'));
    return { creator, learner, person, item };
  }
  const inbox = async (cookie: string, slug: string) =>
    (await scan(await html(`/create/${slug}/`, cookie), '#inbox [data-suggestion-id]', ['data-suggestion-id', 'data-state'])).map((r) => ({ id: r.attrs['data-suggestion-id'], state: r.attrs['data-state'], text: r.text }));

  it('shows the suggestion to the course owner with its author and words, and withdraws it again', async () => {
    const { creator, learner, person, item } = await setup('suggest-flow');
    expect(await inbox(creator, 'suggest-flow')).toEqual([]);

    expect((await suggest(learner, item.id, { suggest: true })).status).toBe(204);
    const [row, ...rest] = await inbox(creator, 'suggest-flow');
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ id: item.id, state: 'open' });
    expect(row!.text).toContain('Add a picture of a hill.');
    expect(row!.text).toContain(person.name);
    expect(row!.text).toContain('One');
    expect(await attr(await html('/create/suggest-flow/', creator), `#inbox [data-suggestion-id="${item.id}"] button[name="decision"]`, 'value')).toEqual(['used', 'dismissed']);
    expect((await items(learner, 'suggest-flow/v1/one'))[0]).toMatchObject({ suggestion: 'open' });

    expect((await suggest(learner, item.id, { suggest: false })).status).toBe(204);
    expect(await inbox(creator, 'suggest-flow')).toEqual([]);
    expect((await items(learner, 'suggest-flow/v1/one'))[0]).toMatchObject({ suggestion: 'none' });
  });

  it('repeats safely and keeps the time of the first suggestion', async () => {
    const { learner, item } = await setup('suggest-repeat');
    const at = () => env.DB.prepare(`SELECT suggested_at FROM personal_item WHERE id = ?1`).bind(item.id).first<{ suggested_at: number | null }>();
    expect((await suggest(learner, item.id, { suggest: true })).status).toBe(204);
    const first = await at();
    expect(first!.suggested_at).toEqual(expect.any(Number));
    await new Promise((r) => setTimeout(r, 5));
    expect((await suggest(learner, item.id, { suggest: true })).status).toBe(204);
    expect(await at()).toEqual(first);
    expect((await suggest(learner, item.id, { suggest: false })).status).toBe(204);
    expect((await suggest(learner, item.id, { suggest: false })).status).toBe(204);
  });

  it('hides the suggestion from every other account and refuses a non-owner decision with 404', async () => {
    const { creator, learner, item } = await setup('suggest-private');
    await suggest(learner, item.id, { suggest: true });
    const rival = await signIn(google.person());
    expect((await get('/create/suggest-private/', rival)).status).toBe(404);
    expect((await decide(rival, 'suggest-private', item.id, 'dismissed')).status).toBe(404);
    expect((await decide(learner, 'suggest-private', item.id, 'used')).status).toBe(404);
    expect((await suggest(rival, item.id, { suggest: true })).status, "someone else's item").toBe(404);
    expect((await suggest(rival, item.id, { suggest: false })).status).toBe(404);
    expect(await inbox(creator, 'suggest-private')).toHaveLength(1);
    expect((await items(learner, 'suggest-private/v1/one'))[0]).toMatchObject({ suggestion: 'open' });
  });

  it('answers 401 signed out and 400 for a body that is not a suggestion', async () => {
    const { learner, item } = await setup('suggest-bad');
    expect((await suggest(null, item.id, { suggest: true })).status).toBe(401);
    for (const bad of [{}, { suggest: 'yes' }, { suggest: true, extra: 1 }]) {
      expect((await suggest(learner, item.id, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await suggest(learner, 'no-such-item', { suggest: true })).status).toBe(404);
  });

  it.each(['used', 'dismissed'] as const)('shows the learner "%s" after the creator decides, and then locks the suggestion', async (decision) => {
    const { creator, learner, item } = await setup(`suggest-${decision}`);
    const slug = `suggest-${decision}`;
    await suggest(learner, item.id, { suggest: true });
    const res = await decide(creator, slug, item.id, decision);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/create/${slug}/#inbox`);
    expect(await inbox(creator, slug)).toEqual([expect.objectContaining({ id: item.id, state: decision })]);
    expect((await items(learner, `${slug}/v1/one`))[0]).toMatchObject({ suggestion: decision, md: 'Add a picture of a hill.' });
    expect((await suggest(learner, item.id, { suggest: true })).status).toBe(409);
    expect((await suggest(learner, item.id, { suggest: false })).status).toBe(409);
    expect((await items(learner, `${slug}/v1/one`))[0]).toMatchObject({ suggestion: decision });
    expect(await lessonStates(creator, slug), 'a suggestion never edits or reopens the course').toEqual({ one: 'fresh', two: 'fresh' });
  });

  it('refuses a decision on an item that was never suggested or was withdrawn, and an unknown decision', async () => {
    const { creator, learner, item } = await setup('suggest-order');
    expect((await decide(creator, 'suggest-order', item.id, 'used')).status).toBe(404);
    await suggest(learner, item.id, { suggest: true });
    expect((await decide(creator, 'suggest-order', item.id, 'applauded')).status).toBe(400);
    await suggest(learner, item.id, { suggest: false });
    expect((await decide(creator, 'suggest-order', item.id, 'used')).status).toBe(404);
    expect((await items(learner, 'suggest-order/v1/one'))[0]).toMatchObject({ suggestion: 'none' });
  });

  it('leaves the lesson text and the check state of the course unchanged', async () => {
    const { creator, learner, item } = await setup('suggest-readonly');
    const rows = () => env.DB.prepare(`SELECT blocks_json FROM lesson WHERE course_id = 'suggest-readonly' ORDER BY id`).all().then((r) => r.results);
    const before = await rows();
    await suggest(learner, item.id, { suggest: true });
    await decide(creator, 'suggest-readonly', item.id, 'used');
    expect(await rows()).toEqual(before);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM course_version WHERE course_id = 'suggest-readonly'`).first()).toEqual({ n: 1 });
  });

  it('removes the learner items when the account is deleted', async () => {
    const { learner, person, item } = await setup('suggest-account');
    const user = await userIdOf(person.sub);
    await suggest(learner, item.id, { suggest: true });
    expect((await form('/account/delete', learner, { confirm: 'delete' })).status).toBe(303);
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM personal_item WHERE user_id = ?1`).bind(user).first()).toEqual({ n: 0 });
  });
});
