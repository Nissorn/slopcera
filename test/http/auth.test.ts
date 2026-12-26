import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedCourse } from '../../seed';
import { fakeGoogle } from '../fakes/google';
import { app, form, setCookies, signIn } from '../support';
import { page } from './page';

const fixture = seedCourse('gradient-descent-primer');
const slug = fixture!.meta.slug;

afterEach(() => vi.unstubAllGlobals());

async function begin(next = '/learning') {
  const res = await app(`/signin?next=${encodeURIComponent(next)}`);
  const state = new URL(res.headers.get('location')!).searchParams.get('state')!;
  return { state, cookie: `oauth=${setCookies(res).oauth}` };
}

const finish = (code: string, started: { state: string; cookie: string }, state = started.state) =>
  app(`/auth/google/callback?code=${code}&state=${state}`, { headers: { cookie: started.cookie } });

const countRows = async (sql: string, ...params: string[]) =>
  (await env.DB.prepare(sql).bind(...params).first<{ n: number }>())!.n;

describe('signing in with Google', () => {
  it('sends a signed-out visitor to Google with the client id, the callback address, and a state', async () => {
    fakeGoogle();
    const res = await app('/signin?next=/learning');
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('location')!);
    expect(`${to.origin}${to.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(to.searchParams.get('client_id')).toBe(env.GOOGLE_CLIENT_ID);
    expect(to.searchParams.get('redirect_uri')).toBe('http://example.com/auth/google/callback');
    expect(to.searchParams.get('response_type')).toBe('code');
    expect(to.searchParams.get('scope')).toContain('openid');
    expect(to.searchParams.get('state')?.length).toBeGreaterThan(10);
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('oauth='))!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('exchanges the code with the client secret, then sets a session cookie and lands on the page the learner came from', async () => {
    const google = fakeGoogle();
    const ada = google.person({ name: 'Ada Lovelace' });
    const res = await finish(ada.code, await begin(`/courses/${slug}/`));

    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`/courses/${slug}/`);
    expect(google.exchanges).toEqual([
      {
        code: ada.code,
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        redirectUri: 'http://example.com/auth/google/callback',
        grantType: 'authorization_code',
      },
    ]);
    const sid = res.headers.getSetCookie().find((c) => c.startsWith('sid='))!;
    expect(sid).toContain('HttpOnly');
    expect(sid).toContain('SameSite=Lax');
    expect(sid).toContain('Path=/');
    expect(sid).toContain('Max-Age=2592000');
  });

  it('keeps the session in D1 as a hash of the cookie value, never the value itself', async () => {
    const google = fakeGoogle();
    const cookie = await signIn(google.person());
    const token = cookie.slice('sid='.length);
    const rows = await env.DB.prepare(`SELECT id_hash, expires_at FROM session ORDER BY created_at DESC LIMIT 1`).all<{ id_hash: string; expires_at: number }>();
    expect(rows.results[0]!.id_hash).not.toContain(token);
    expect(rows.results[0]!.expires_at).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const back = await app('/signin?next=/learning', { headers: { cookie } });
    expect(back.status, 'the cookie still identifies the learner').toBe(303);
  });

  it('gives one account to one Google identity, however many times it signs in', async () => {
    const google = fakeGoogle();
    const grace = google.person();
    await signIn(grace);
    const first = await countRows(`SELECT count(*) AS n FROM user WHERE google_sub = ?1`, grace.sub);
    const second = google.person({ sub: grace.sub, name: 'Grace Hopper' });
    await signIn(second);
    expect(first).toBe(1);
    expect(await countRows(`SELECT count(*) AS n FROM user WHERE google_sub = ?1`, grace.sub)).toBe(1);
    expect(await countRows(`SELECT count(*) AS n FROM session s JOIN user u ON u.id = s.user_id WHERE u.google_sub = ?1`, grace.sub), 'one session per device').toBe(2);
    const name = await env.DB.prepare(`SELECT display_name FROM user WHERE google_sub = ?1`).bind(grace.sub).first<{ display_name: string }>();
    expect(name?.display_name).toBe('Grace Hopper');
  });

  it('refuses a callback that fails any check, and creates no user or session', async () => {
    const google = fakeGoogle();
    const cases: [string, ReturnType<typeof google.person>][] = [
      ['a token for another client', google.person({ aud: 'someone-else' })],
      ['an expired token', google.person({ expiresIn: -60 })],
      ['an unverified email', google.person({ emailVerified: false })],
      ['a code Google rejects', google.person({ rejected: true })],
    ];
    for (const [label, person] of cases) {
      const res = await finish(person.code, await begin());
      expect(res.status, label).toBe(400);
      expect(setCookies(res).sid, label).toBeUndefined();
      expect(await countRows(`SELECT count(*) AS n FROM user WHERE google_sub = ?1`, person.sub), label).toBe(0);
    }

    const stranger = google.person();
    const started = await begin();
    expect((await finish(stranger.code, started, 'forged-state')).status, 'a state that is not the one in the cookie').toBe(400);
    expect((await app(`/auth/google/callback?code=${stranger.code}&state=x`)).status, 'no oauth cookie at all').toBe(400);
    expect(google.exchanges.map((e) => e.code), 'a bad state never reaches Google').not.toContain(stranger.code);
    expect(await countRows(`SELECT count(*) AS n FROM user WHERE google_sub = ?1`, stranger.sub)).toBe(0);
  });

  it('answers the sign-in failed page, and creates no user, when the oauth cookie is not what the sign-in set', async () => {
    const google = fakeGoogle();
    const person = google.person();
    const started = await begin();
    const state = started.state;
    for (const packed of [`${state}.***`, `${state}.a`]) {
      const res = await finish(person.code, { state, cookie: `oauth=${packed}` });
      expect(res.status, packed).toBe(400);
      expect(setCookies(res).sid, packed).toBeUndefined();
    }
    expect(await countRows(`SELECT count(*) AS n FROM user WHERE google_sub = ?1`, person.sub)).toBe(0);
  });

  it('lands on the default page when next points off the site', async () => {
    const google = fakeGoogle();
    for (const next of ['//evil.example', 'https://evil.example/', '/\\evil.example', '/\t/evil.example']) {
      const res = await finish(google.person().code, await begin(next));
      expect(res.headers.get('location'), JSON.stringify(next)).toBe('/learning');
    }
  });

  it('sends a learner who is already signed in straight to next, without visiting Google', async () => {
    const google = fakeGoogle();
    const cookie = await signIn(google.person());
    const res = await app('/signin?next=//evil.example', { headers: { cookie } });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/learning');
    expect(google.exchanges).toHaveLength(1);
  });
});

describe('ending a session', () => {
  it('signs out: the cookie is cleared and the old cookie no longer works', async () => {
    const google = fakeGoogle();
    const cookie = await signIn(google.person());
    const res = await form('/signout', cookie, {});
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/');
    expect(res.headers.getSetCookie().find((c) => c.startsWith('sid='))).toContain('Max-Age=0');
    const after = await app('/signin?next=/learning', { headers: { cookie } });
    expect(after.status, 'back to Google').toBe(302);
  });

  it('does not accept a session whose time is up', async () => {
    const google = fakeGoogle();
    const cookie = await signIn(google.person());
    await env.DB.prepare(`UPDATE session SET expires_at = ?1`).bind(Date.now() - 1000).run();
    expect((await app('/signin?next=/learning', { headers: { cookie } })).status).toBe(302);
  });

  it('refuses a sign-out posted from another site', async () => {
    const google = fakeGoogle();
    const cookie = await signIn(google.person());
    const res = await app('/signout', {
      method: 'POST',
      headers: { origin: 'http://evil.example', cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: '',
    });
    expect(res.status).toBe(403);
    expect((await app('/signin?next=/learning', { headers: { cookie } })).status, 'still signed in').toBe(303);
  });
});

describe('browsing without an account', () => {
  it('serves the catalog, a course, and a lesson with no cookie', async () => {
    fakeGoogle();
    for (const path of ['/', `/courses/${slug}/`, `/courses/${slug}/${fixture!.lessons[0]!.slug}/`]) {
      expect((await page(path)).status, path).toBe(200);
    }
  });
});
