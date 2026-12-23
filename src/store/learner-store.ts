import { Background, type GoogleIdentity, type Millis, type User, UserId } from '~/domain';

interface UserRow {
  id: string;
  display_name: string;
  email: string;
  background: string | null;
}

function toUser(r: UserRow): User {
  return {
    id: UserId.parse(r.id),
    displayName: r.display_name,
    email: r.email,
    background: r.background === null ? null : Background.parse(r.background),
  };
}

/** Inserts or updates by `google_sub`, so one Google account is always one user. */
export async function upsertGoogleUser(db: D1Database, who: GoogleIdentity, now: Millis): Promise<User> {
  const row = await db
    .prepare(
      `INSERT INTO user (id, display_name, google_sub, email, background, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5)
       ON CONFLICT(google_sub) DO UPDATE SET display_name = excluded.display_name, email = excluded.email
       RETURNING id, display_name, email, background`,
    )
    .bind(crypto.randomUUID(), who.name, who.sub, who.email, now)
    .first<UserRow>();
  if (!row) throw new Error('user upsert returned no row');
  return toUser(row);
}

export async function createSession(db: D1Database, idHash: string, user: UserId, now: Millis, expiresAt: Millis): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM session WHERE user_id = ?1 AND expires_at <= ?2`).bind(user, now),
    db.prepare(`INSERT INTO session (id_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`).bind(idHash, user, now, expiresAt),
  ]);
}

export async function sessionUser(db: D1Database, idHash: string, now: Millis): Promise<User | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.display_name, u.email, u.background
         FROM session s JOIN user u ON u.id = s.user_id
        WHERE s.id_hash = ?1 AND s.expires_at > ?2`,
    )
    .bind(idHash, now)
    .first<UserRow>();
  return row ? toUser(row) : null;
}

export async function deleteSession(db: D1Database, idHash: string): Promise<void> {
  await db.prepare(`DELETE FROM session WHERE id_hash = ?1`).bind(idHash).run();
}
