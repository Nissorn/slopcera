import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { MAX_ACTIVE_TOKENS, checkToken, createToken, listTokens, revokeToken } from '~/auth';
import { type UserId, millis } from '~/domain';
import { upsertGoogleUser } from '~/store';

const T0 = millis(1_800_000_000_000);

async function owner(name = 'Owner'): Promise<{ id: UserId; email: string }> {
  const email = `${crypto.randomUUID()}@example.com`;
  const user = await upsertGoogleUser(env.DB, { sub: `tk-${crypto.randomUUID()}`, email, name }, millis(1));
  return { id: user.id, email };
}

async function minted(user: UserId, label = 'laptop', now = T0) {
  const made = await createToken(env.DB, user, label, now);
  if (made.kind !== 'created') throw new Error('expected a token');
  return made;
}

const lastUsed = async (user: UserId) => (await listTokens(env.DB, user))[0]!.lastUsedAt;

describe('checkToken', () => {
  it('names the learner behind a valid secret', async () => {
    const { id, email } = await owner('Ada');
    const { id: tokenId, secret } = await minted(id);
    expect(await checkToken(env.DB, secret, T0)).toEqual({
      kind: 'valid',
      tokenId,
      user: { id, displayName: 'Ada', email, background: null },
    });
  });

  it('does not know a secret nobody minted, whatever its shape', async () => {
    const { secret } = await minted((await owner()).id);
    const other = `${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`;
    for (const bad of [other, '', 'slop_', `${secret}x`, secret.slice(0, -1), secret.replace('slop_', 'sloq_'), secret.slice('slop_'.length)]) {
      expect(await checkToken(env.DB, bad, T0), JSON.stringify(bad)).toEqual({ kind: 'unknown' });
    }
  });

  it('says revoked for a revoked secret', async () => {
    const { id } = await owner();
    const made = await minted(id);
    await revokeToken(env.DB, id, made.id, T0);
    expect(await checkToken(env.DB, made.secret, T0)).toEqual({ kind: 'revoked' });
  });

  it('records the first use, then updates last used at most once a minute', async () => {
    const { id } = await owner();
    const { secret } = await minted(id);
    expect(await lastUsed(id)).toBeNull();

    await checkToken(env.DB, secret, millis(T0 + 1_000));
    expect(await lastUsed(id)).toBe(T0 + 1_000);

    await checkToken(env.DB, secret, millis(T0 + 30_000));
    expect(await lastUsed(id), 'within a minute').toBe(T0 + 1_000);

    await checkToken(env.DB, secret, millis(T0 + 61_000));
    expect(await lastUsed(id), 'a minute later').toBe(T0 + 61_000);
  });

  it('does not touch a revoked token', async () => {
    const { id } = await owner();
    const made = await minted(id);
    await checkToken(env.DB, made.secret, millis(T0 + 1_000));
    await revokeToken(env.DB, id, made.id, millis(T0 + 2_000));
    await checkToken(env.DB, made.secret, millis(T0 + 200_000));
    const row = await env.DB.prepare(`SELECT last_used_at, revoked_at FROM mcp_token WHERE id = ?1`).bind(made.id).first();
    expect(row).toEqual({ last_used_at: T0 + 1_000, revoked_at: T0 + 2_000 });
  });
});

describe('the token lifecycle', () => {
  it('lists active tokens newest first and drops revoked ones', async () => {
    const { id } = await owner();
    const first = await minted(id, 'first', T0);
    await minted(id, 'second', millis(T0 + 1));
    await revokeToken(env.DB, id, first.id, T0);
    expect((await listTokens(env.DB, id)).map((t) => t.label)).toEqual(['second']);
  });

  it('keeps the first revocation time when revoked again', async () => {
    const { id } = await owner();
    const made = await minted(id);
    await revokeToken(env.DB, id, made.id, millis(T0 + 5));
    await revokeToken(env.DB, id, made.id, millis(T0 + 99));
    const row = await env.DB.prepare(`SELECT revoked_at FROM mcp_token WHERE id = ?1`).bind(made.id).first();
    expect(row).toEqual({ revoked_at: T0 + 5 });
  });

  it('cannot revoke a token that belongs to someone else', async () => {
    const mine = await owner();
    const theirs = await owner();
    const made = await minted(theirs.id);
    await revokeToken(env.DB, mine.id, made.id, T0);
    expect((await checkToken(env.DB, made.secret, T0)).kind).toBe('valid');
  });

  it('refuses an eleventh active token, and allows one again after a revoke', async () => {
    const { id } = await owner();
    const made = [];
    for (let i = 0; i < MAX_ACTIVE_TOKENS; i++) made.push(await minted(id, `t${i}`));
    expect(await createToken(env.DB, id, 'one too many', T0)).toEqual({ kind: 'limit' });
    await revokeToken(env.DB, id, made[0]!.id, T0);
    expect((await createToken(env.DB, id, 'fits now', T0)).kind).toBe('created');
  });

  it('stores only the hash of the secret', async () => {
    const { id } = await owner();
    const { secret } = await minted(id);
    const rows = await env.DB.prepare(`SELECT token_hash FROM mcp_token WHERE user_id = ?1`).bind(id).all<{ token_hash: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows.results[0]!.token_hash).not.toContain(secret);
  });
});
