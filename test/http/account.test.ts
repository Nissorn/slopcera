import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKGROUND_LABELS } from '~/domain';
import { fakeGoogle } from '../fakes/google';
import { app, form, signIn } from '../support';
import { enrollForm, enrolledCourse, lessonId, quizItem, report, slug, snapshot, userIdOf } from './learner';
import { attr, page, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const background = async (sub: string) =>
  (await env.DB.prepare(`SELECT background FROM user WHERE google_sub = ?1`).bind(sub).first<{ background: string | null }>())?.background;

describe('a form route given something that is not form data', () => {
  it('answers 400 instead of failing, and changes nothing', async () => {
    const person = google.person();
    const sid = await signIn(person);
    await enrollForm(sid);
    for (const path of ['/learning/enroll', '/account/background', '/account/delete']) {
      const res = await app(path, {
        method: 'POST',
        headers: { origin: 'http://example.com', cookie: sid, 'content-type': 'application/json' },
        body: JSON.stringify({ course: slug, background: 'cs', confirm: 'delete' }),
      });
      expect(res.status, path).toBe(400);
    }
    expect(await background(person.sub)).toBeNull();
    expect((await snapshot(sid)).signedIn, 'the account is still there').toBe(true);
  });
});

describe('background', () => {
  it('is chosen from a fixed list, shown on the account page, and can be changed', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const before = await page('/account', { headers: { cookie: sid } });
    expect(await attr(before.html, 'input[name=background]', 'value')).toEqual(Object.keys(BACKGROUND_LABELS));
    expect(await scan(before.html, 'input[name=background][checked]')).toEqual([]);

    const first = await form('/account/background', sid, { background: 'physics' });
    expect(first.status).toBe(303);
    expect(first.headers.get('location')).toBe('/account');
    expect(await attr((await page('/account', { headers: { cookie: sid } })).html, 'input[name=background][checked]', 'value')).toEqual(['physics']);

    await form('/account/background', sid, { background: 'finance' });
    expect(await background(person.sub)).toBe('finance');
  });

  it('refuses anything outside the list and keeps the old value', async () => {
    const person = google.person();
    const sid = await signIn(person);
    await form('/account/background', sid, { background: 'biology' });
    for (const value of ['astrophysics', '', 'CS']) {
      expect((await form('/account/background', sid, { background: value })).status, JSON.stringify(value)).toBe(400);
    }
    expect(await background(person.sub)).toBe('biology');
  });

  it('sends a signed-out visitor to sign in', async () => {
    expect((await app('/account')).headers.get('location')).toBe('/signin?next=%2Faccount');
    const res = await form('/account/background', null, { background: 'cs' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?next=%2Faccount');
  });
});

describe('deleting an account', () => {
  const userFks = async () =>
    (
      await env.DB.prepare(
        `SELECT m.name AS tbl, f."from" AS col, f.on_delete AS action
           FROM sqlite_schema m, pragma_foreign_key_list(m.name) f
          WHERE m.type = 'table' AND f."table" = 'user'`,
      ).all<{ tbl: string; col: string; action: string }>()
    ).results;

  async function fillEveryTableAbout(sub: string, sid: string) {
    await enrollForm(sid);
    await report(sid, 0, { kind: 'read', block: 'rule' });
    await report(sid, 0, { kind: 'complete' });
    await report(sid, 0, { kind: 'attempt', attemptId: crypto.randomUUID(), item: quizItem(0).id, chosen: 'A' });
    const user = await userIdOf(sub);
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO mcp_token (id, user_id, token_hash, label, created_at) VALUES (?1, ?2, ?1, 'laptop', ?3)`).bind(`t-${user}`, user, now),
      env.DB
        .prepare(`INSERT INTO personal_item (id, user_id, lesson_id, anchor_block_id, kind, md, source, created_at) VALUES (?1, ?2, ?3, 'rule', 'note', 'my note', 'web', ?4)`)
        .bind(`n-${user}`, user, lessonId(0), now),
      env.DB.prepare(`INSERT INTO explain_call (user_id, at, day) VALUES (?1, ?2, 0)`).bind(user, now),
      env.DB.prepare(`INSERT INTO source_doc (id, title, sha256, page_count, license, ingest, supplied_by) VALUES (?1, 'Mine', ?1, 1, 'CC0-1.0', 'hand-written', ?2)`).bind(`d-${user}`, user),
      env.DB.prepare(`INSERT INTO judge_call (user_id, day) VALUES (?1, 0)`).bind(user),
      env.DB.prepare(`INSERT INTO flag (id, lesson_id, kind, note, reporter_user_id, created_at) VALUES (?1, ?2, 'other', 'typo', ?3, ?4)`).bind(`f-${user}`, lessonId(0), user, now),
      env.DB
        .prepare(`INSERT INTO compile_job (id, owner_user_id, kind, input_json, status, step_json, created_at, updated_at) VALUES (?1, ?2, 'course', '{}', 'running', '{"phase":"outline"}', ?3, ?3)`)
        .bind(`c-${user}`, user, now),
    ]);
    return user;
  }

  it('removes every row that points at the learner, found through the schema rather than a list', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const user = await fillEveryTableAbout(person.sub, sid);
    const fks = await userFks();
    expect(fks.map((f) => f.tbl).sort(), 'the schema this test walks').toEqual(
      ['compile_job', 'course', 'enrollment', 'explain_call', 'flag', 'judge_call', 'mcp_token', 'personal_item', 'progress', 'quiz_attempt', 'session', 'source_doc'].sort(),
    );

    const res = await form('/account/delete', sid, { confirm: 'delete' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/?deleted=1');
    expect(res.headers.getSetCookie().find((c) => c.startsWith('sid='))).toContain('Max-Age=0');

    for (const { tbl, col } of fks) {
      const left = await env.DB.prepare(`SELECT count(*) AS n FROM ${tbl} WHERE ${col} = ?1`).bind(user).first<{ n: number }>();
      expect(left?.n, `${tbl}.${col}`).toBe(0);
    }
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM user WHERE id = ?1`).bind(user).first<{ n: number }>()).toEqual({ n: 0 });
    const flag = await env.DB.prepare(`SELECT reporter_user_id FROM flag WHERE id = ?1`).bind(`f-${user}`).first<{ reporter_user_id: string | null }>();
    expect(flag, 'a flag stays for the creator, detached from the learner').toEqual({ reporter_user_id: null });
  });

  it('signs the learner out everywhere and lets the same Google account start again with nothing', async () => {
    const person = google.person();
    const laptop = await signIn(person);
    const phone = await signIn(google.person({ sub: person.sub, email: person.email, name: person.name }));
    await fillEveryTableAbout(person.sub, laptop);
    const stale = await form('/account/delete', laptop, { confirm: 'delete' });
    expect(stale.status).toBe(303);

    for (const cookie of [laptop, phone]) expect(await snapshot(cookie), cookie).toEqual({ signedIn: false });
    expect((await app('/learning', { headers: { cookie: phone } })).headers.get('location')).toBe('/signin?next=%2Flearning');

    const again = await signIn(person);
    expect(again).not.toBe(laptop);
    expect(await snapshot(again)).toMatchObject({ signedIn: true, course: null });
    expect(await userIdOf(person.sub)).toBeTruthy();
  });

  it('leaves other learners alone', async () => {
    const leaving = google.person();
    const staying = google.person();
    const leaver = await signIn(leaving);
    const stayer = await signIn(staying);
    await fillEveryTableAbout(leaving.sub, leaver);
    await fillEveryTableAbout(staying.sub, stayer);
    await form('/account/delete', leaver, { confirm: 'delete' });
    const view = await enrolledCourse(stayer);
    expect(view.lessons[0]!.state).toBe('complete');
    expect(view.quizLabel).toBe('Quiz 100%');
  });

  it('deletes nothing without the confirmation word, and nothing when posted from another site', async () => {
    const person = google.person();
    const sid = await signIn(person);
    expect((await form('/account/delete', sid, {})).status).toBe(400);
    expect((await form('/account/delete', sid, { confirm: 'yes' })).status).toBe(400);
    const cross = await app('/account/delete', {
      method: 'POST',
      headers: { origin: 'http://evil.example', cookie: sid, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'confirm=delete',
    });
    expect(cross.status).toBe(403);
    expect(await snapshot(sid)).toMatchObject({ signedIn: true });
  });

  it('tells the visitor it happened on the home page', async () => {
    const { html } = await page('/?deleted=1');
    expect((await scan(html, '[role=status]'))[0]?.text).toContain('deleted');
  });
});
