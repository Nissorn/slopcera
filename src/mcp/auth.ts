import { checkToken } from '~/auth';
import type { Millis, User } from '~/domain';

export type Caller = { kind: 'anonymous' } | { kind: 'user'; user: User; tokenId: string };

/** A presented credential that cannot act. Never downgraded to anonymous, so a client with a dead token fails loudly. */
export interface Rejection {
  kind: 'rejected';
  description: 'Unknown token.' | 'This token was revoked.' | 'Use Authorization: Bearer <token>.';
}

const BEARER = /^Bearer +(\S+)$/i;

export async function resolveCaller(db: D1Database, authorization: string | null, now: Millis): Promise<Caller | Rejection> {
  if (authorization === null) return { kind: 'anonymous' };
  const secret = BEARER.exec(authorization)?.[1];
  if (!secret) return { kind: 'rejected', description: 'Use Authorization: Bearer <token>.' };
  const checked = await checkToken(db, secret, now);
  switch (checked.kind) {
    case 'valid':
      return { kind: 'user', user: checked.user, tokenId: checked.tokenId };
    case 'revoked':
      return { kind: 'rejected', description: 'This token was revoked.' };
    case 'unknown':
      return { kind: 'rejected', description: 'Unknown token.' };
  }
}
