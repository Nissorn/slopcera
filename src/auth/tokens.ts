import { z } from 'zod';
import { type Millis, type User, type UserId, millis } from '~/domain';
import { type UserRow, toUser } from '~/store';
import { hashToken, randomToken } from './session';

export const TOKEN_PREFIX = 'slop_';
export const MAX_ACTIVE_TOKENS = 10;
const SECRET_BYTES = 32;
const SECRET_SHAPE = new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{${Math.ceil((SECRET_BYTES * 4) / 3)}}$`);
const TOUCH_EVERY_MS = 60_000;

export const TokenLabel = z.string().trim().min(1).max(60);

/** The plaintext exists only in the `createToken` result. The database holds `hashToken(secret)`. */
export type TokenSecret = string & { readonly __brand: 'TokenSecret' };

export interface TokenListing {
  id: string;
  label: string;
  createdAt: Millis;
  lastUsedAt: Millis | null;
}

export type TokenCheck = { kind: 'valid'; user: User; tokenId: string } | { kind: 'revoked' } | { kind: 'unknown' };

export async function createToken(
  db: D1Database,
  user: UserId,
  label: string,
  now: Millis,
): Promise<{ kind: 'created'; id: string; secret: TokenSecret } | { kind: 'limit' }> {
  const secret = `${TOKEN_PREFIX}${randomToken(SECRET_BYTES)}` as TokenSecret;
  const id = crypto.randomUUID();
  const { meta } = await db
    .prepare(
      `INSERT INTO mcp_token (id, user_id, token_hash, label, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5
        WHERE (SELECT count(*) FROM mcp_token WHERE user_id = ?2 AND revoked_at IS NULL) < ?6`,
    )
    .bind(id, user, await hashToken(secret), label, now, MAX_ACTIVE_TOKENS)
    .run();
  return meta.changes > 0 ? { kind: 'created', id, secret } : { kind: 'limit' };
}

/** Active tokens, newest first. */
export async function listTokens(db: D1Database, user: UserId): Promise<TokenListing[]> {
  const { results } = await db
    .prepare(
      `SELECT id, label, created_at, last_used_at FROM mcp_token
        WHERE user_id = ?1 AND revoked_at IS NULL ORDER BY created_at DESC, rowid DESC`,
    )
    .bind(user)
    .all<{ id: string; label: string; created_at: number; last_used_at: number | null }>();
  return results.map((r) => ({
    id: r.id,
    label: r.label,
    createdAt: millis(r.created_at),
    lastUsedAt: r.last_used_at === null ? null : millis(r.last_used_at),
  }));
}

/** Idempotent and owner-scoped: revoking twice, or another user's id, changes nothing. */
export async function revokeToken(db: D1Database, user: UserId, id: string, now: Millis): Promise<void> {
  await db.prepare(`UPDATE mcp_token SET revoked_at = COALESCE(revoked_at, ?3) WHERE id = ?1 AND user_id = ?2`).bind(id, user, now).run();
}

interface CheckRow extends UserRow {
  token_id: string;
  revoked_at: number | null;
  last_used_at: number | null;
}

export async function checkToken(db: D1Database, secret: string, now: Millis): Promise<TokenCheck> {
  if (!SECRET_SHAPE.test(secret)) return { kind: 'unknown' };
  const row = await db
    .prepare(
      `SELECT t.id AS token_id, t.revoked_at, t.last_used_at, u.id, u.display_name, u.email, u.background
         FROM mcp_token t JOIN user u ON u.id = t.user_id WHERE t.token_hash = ?1`,
    )
    .bind(await hashToken(secret))
    .first<CheckRow>();
  if (!row) return { kind: 'unknown' };
  if (row.revoked_at !== null) return { kind: 'revoked' };
  if (row.last_used_at === null || row.last_used_at <= now - TOUCH_EVERY_MS) {
    await db.prepare(`UPDATE mcp_token SET last_used_at = ?2 WHERE id = ?1 AND revoked_at IS NULL`).bind(row.token_id, now).run();
  }
  return { kind: 'valid', tokenId: row.token_id, user: toUser(row) };
}
