import type { AppEnv } from '~/env';
import { type User, millis } from '~/domain';
import { redirect } from '~/http';
import { createSession, deleteSession, sessionUser, upsertGoogleUser } from '~/store';
import { authorizeUrl, exchangeCode } from './google';
import {
  SESSION_MS,
  base64url,
  clearOauthCookie,
  clearSessionCookie,
  fromBase64url,
  hashToken,
  oauthCookie,
  randomToken,
  readOauthCookie,
  readSessionToken,
  sessionCookie,
} from './session';

export const CALLBACK_PATH = '/auth/google/callback';
const DEFAULT_NEXT = '/learning';

/**
 * A same-origin path, or `fallback`. Rejects `//host`, `/\host`, and anything else that resolves to another origin.
 * Returns the parsed path, so the result is safe to put in a Location header.
 */
export function safeNext(next: string | null | undefined, origin: string, fallback: string = DEFAULT_NEXT): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  try {
    const u = new URL(next, origin);
    return u.origin === origin ? `${u.pathname}${u.search}${u.hash}` : fallback;
  } catch {
    return fallback;
  }
}

export function signInPath(next: string): string {
  return `/signin?next=${encodeURIComponent(next)}`;
}

/** Sends the browser to Google. The `oauth` cookie carries the state and the validated `next` path to the callback. */
export function beginSignIn(app: AppEnv, request: Request): Response {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get('next'), url.origin);
  const state = randomToken(16);
  const target = authorizeUrl(app.secret('GOOGLE_CLIENT_ID'), `${url.origin}${CALLBACK_PATH}`, state);
  const packed = `${state}.${base64url(new TextEncoder().encode(next))}`;
  return redirect(target, 302, [oauthCookie(packed, request)]);
}

function refused(request: Request): Response {
  const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' });
  headers.append('set-cookie', clearOauthCookie(request));
  return new Response('<!doctype html><title>Sign-in failed</title><p>Sign-in with Google did not complete. <a href="/">Back to Slopsera</a></p>', {
    status: 400,
    headers,
  });
}

/** Completes the Google redirect: 303 to `next` with a session cookie, or 400 for any failed check. */
export async function finishSignIn(app: AppEnv, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const [cookieState, packedNext] = (readOauthCookie(request) ?? '').split('.');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!cookieState || !packedNext || !code || state !== cookieState) return refused(request);

  const now = Date.now();
  const who = await exchangeCode({
    code,
    clientId: app.secret('GOOGLE_CLIENT_ID'),
    clientSecret: app.secret('GOOGLE_CLIENT_SECRET'),
    redirectUri: `${url.origin}${CALLBACK_PATH}`,
    now,
  });
  if (!who) return refused(request);

  const user = await upsertGoogleUser(app.db, who, millis(now));
  const token = randomToken(32);
  await createSession(app.db, await hashToken(token), user.id, millis(now), millis(now + SESSION_MS));
  const next = safeNext(new TextDecoder().decode(fromBase64url(packedNext)), url.origin);
  return redirect(next, 303, [sessionCookie(token, request), clearOauthCookie(request)]);
}

/** The signed-in user, or null for no cookie, an unknown session, or an expired one. */
export async function currentUser(db: D1Database, request: Request): Promise<User | null> {
  const token = readSessionToken(request);
  return token ? sessionUser(db, await hashToken(token), millis(Date.now())) : null;
}

/** Deletes this session and returns the `Set-Cookie` value that clears it. */
export async function endSession(db: D1Database, request: Request): Promise<string> {
  const token = readSessionToken(request);
  if (token) await deleteSession(db, await hashToken(token));
  return clearSessionCookie(request);
}
