import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ACTIVE_TOKENS, checkToken } from '~/auth';
import { millis } from '~/domain';
import { fakeGoogle } from '../fakes/google';
import { app, form, signIn } from '../support';
import { userIdOf } from './learner';
import { attr, page, scan } from './page';

let google: ReturnType<typeof fakeGoogle>;
beforeEach(() => {
  google = fakeGoogle();
});
afterEach(() => vi.unstubAllGlobals());

const create = (cookie: string | null, label: string) => form('/account/tokens', cookie, { label });

async function mint(cookie: string, label: string): Promise<string> {
  const res = await create(cookie, label);
  expect(res.status).toBe(200);
  const [secret] = await attr(await res.text(), '#secret', 'value');
  return secret!;
}

const account = (cookie: string) => page('/account', { headers: { cookie } });
const rows = async (cookie: string) => scan((await account(cookie)).html, '.token-row', []);
const rowIds = async (cookie: string) => attr((await account(cookie)).html, '.token-row input[name=id]', 'value');
const stored = async (sub: string) =>
  (await env.DB.prepare(`SELECT id, token_hash, revoked_at FROM mcp_token WHERE user_id = ?1`).bind(await userIdOf(sub)).all<{ id: string; token_hash: string; revoked_at: number | null }>())
    .results;

describe('creating a token', () => {
  it('shows the secret once, and lists the token as never used', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const res = await create(sid, 'Claude Code on my laptop');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const html = await res.text();
    const [secret] = await attr(html, '#secret', 'value');
    expect(secret).toMatch(/^slop_[A-Za-z0-9_-]{43}$/);
    expect(await attr(html, '#secret', 'readonly')).toEqual(['']);
    expect(html).toContain('will not be shown again');
    // HTMLRewriter hands text back undecoded
    expect((await scan(html, '#cmd'))[0]!.text.replaceAll('&quot;', '"')).toBe(`claude mcp add --transport http slopsera http://example.com/mcp --header "Authorization: Bearer ${secret}"`);
    expect(await attr(html, 'a[href="/account#tokens"]', 'href')).toEqual(['/account#tokens']);
    // The tool prompts for the token, so it is never in that command. Any agent gets the URL and the header.
    const text = async (id: string) => (await scan(html, id))[0]!.text;
    expect(await text('#tool-cmd')).toBe('node "$HOME/.slopsera/course.mjs" token --server http://example.com/mcp'.replaceAll('"', '&quot;'));
    expect(await text('#tool-cmd')).not.toContain(secret!);
    expect(await text('#mcp-url')).toBe('http://example.com/mcp');
    expect(await text('#mcp-header')).toBe(`Authorization: Bearer ${secret}`);

    const listed = await account(sid);
    expect(listed.html).not.toContain(secret!);
    const [row] = await scan(listed.html, '.token-row');
    expect(row!.text).toContain('Claude Code on my laptop');
    expect(row!.text).toContain('Last used Never');
    expect(await scan(listed.html, '#tokens')).toHaveLength(1);
    expect((await checkToken(env.DB, secret!, millis(Date.now()))).kind).toBe('valid');
  });

  it('keeps only a 64-hex hash of the secret in the database', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const secret = await mint(sid, 'laptop');
    const [row] = await stored(person.sub);
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(await stored(person.sub))).not.toContain(secret);
  });

  it('refuses a label that is empty, blank, or 61 characters, and accepts 60', async () => {
    const person = google.person();
    const sid = await signIn(person);
    for (const label of ['', '   ', 'x'.repeat(61)]) {
      const res = await create(sid, label);
      expect(res.status, JSON.stringify(label)).toBe(400);
      expect(await attr(await res.text(), '#secret', 'value')).toEqual([]);
    }
    expect(await stored(person.sub)).toEqual([]);
    expect((await create(sid, 'x'.repeat(60))).status).toBe(200);
    expect(await stored(person.sub)).toHaveLength(1);
  });

  it('refuses the eleventh active token and shows no secret', async () => {
    const person = google.person();
    const sid = await signIn(person);
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) await mint(sid, `token ${i}`);
    const res = await create(sid, 'one too many');
    expect(res.status).toBe(409);
    expect(await attr(await res.text(), '#secret', 'value')).toEqual([]);
    expect(await stored(person.sub)).toHaveLength(MAX_ACTIVE_TOKENS);
    expect(await scan((await account(sid)).html, 'form[action="/account/tokens"]')).toEqual([]);
  });

  it('sends a signed-out visitor to sign in and creates nothing', async () => {
    const before = await env.DB.prepare(`SELECT count(*) AS n FROM mcp_token`).first<{ n: number }>();
    const res = await create(null, 'laptop');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?next=%2Faccount');
    expect(await env.DB.prepare(`SELECT count(*) AS n FROM mcp_token`).first()).toEqual(before);
  });

  it('refuses a post from another site', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const res = await app('/account/tokens', {
      method: 'POST',
      headers: { origin: 'http://evil.example', cookie: sid, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'label=laptop',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await stored(person.sub)).toEqual([]);
  });

  it('sends a plain GET back to the account page', async () => {
    const res = await app('/account/tokens');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account#tokens');
  });
});

describe('revoking a token', () => {
  it('refuses a post from another site and revokes nothing', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const secret = await mint(sid, 'laptop');
    const [id] = await rowIds(sid);
    const before = await stored(person.sub);
    const res = await app('/account/tokens/revoke', {
      method: 'POST',
      headers: { origin: 'http://evil.example', cookie: sid, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id: id! }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await stored(person.sub)).toEqual(before);
    expect((await checkToken(env.DB, secret, millis(Date.now()))).kind).toBe('valid');
  });

  it('removes it from the list and stops the secret working', async () => {
    const person = google.person();
    const sid = await signIn(person);
    const secret = await mint(sid, 'laptop');
    const [id] = await rowIds(sid);

    const res = await form('/account/tokens/revoke', sid, { id: id! });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/account#tokens');
    expect(await rows(sid)).toEqual([]);
    expect((await checkToken(env.DB, secret, millis(Date.now()))).kind).toBe('revoked');
  });

  it('changes nothing when repeated', async () => {
    const person = google.person();
    const sid = await signIn(person);
    await mint(sid, 'laptop');
    const [id] = await rowIds(sid);
    await form('/account/tokens/revoke', sid, { id: id! });
    const once = await stored(person.sub);
    const again = await form('/account/tokens/revoke', sid, { id: id! });
    expect(again.status).toBe(303);
    expect(await stored(person.sub)).toEqual(once);
  });

  it('cannot reach another learner\u2019s token', async () => {
    const owner = google.person();
    const intruder = google.person();
    const ownerSid = await signIn(owner);
    const intruderSid = await signIn(intruder);
    const secret = await mint(ownerSid, 'laptop');
    const [id] = await rowIds(ownerSid);

    expect((await form('/account/tokens/revoke', intruderSid, { id: id! })).status).toBe(303);
    expect(await rowIds(ownerSid)).toEqual([id]);
    expect((await checkToken(env.DB, secret, millis(Date.now()))).kind).toBe('valid');
  });

  it('sends a signed-out visitor to sign in and revokes nothing', async () => {
    const person = google.person();
    const sid = await signIn(person);
    await mint(sid, 'laptop');
    const [id] = await rowIds(sid);
    const res = await form('/account/tokens/revoke', null, { id: id! });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/signin?next=%2Faccount%23tokens');
    expect(await rowIds(sid)).toEqual([id]);
  });

  it('frees a place under the limit', async () => {
    const person = google.person();
    const sid = await signIn(person);
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) await mint(sid, `token ${i}`);
    const [id] = await rowIds(sid);
    await form('/account/tokens/revoke', sid, { id: id! });
    expect((await create(sid, 'fits now')).status).toBe(200);
  });
});
