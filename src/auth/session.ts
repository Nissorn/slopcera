const COOKIE_SESSION = 'sid';
const COOKIE_OAUTH = 'oauth';
export const SESSION_MS = 30 * 86_400_000;
const OAUTH_SECONDS = 600;

export function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function fromBase64url(s: string): Uint8Array {
  const b = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export function randomToken(bytes: number): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The database keeps only this hash, so a leaked table cannot be replayed as cookies. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

function cookie(name: string, value: string, request: Request, maxAgeSeconds: number): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export const sessionCookie = (token: string, request: Request) => cookie(COOKIE_SESSION, token, request, SESSION_MS / 1000);
export const clearSessionCookie = (request: Request) => cookie(COOKIE_SESSION, '', request, 0);
export const readSessionToken = (request: Request) => readCookie(request, COOKIE_SESSION);

export const oauthCookie = (value: string, request: Request) => cookie(COOKIE_OAUTH, value, request, OAUTH_SECONDS);
export const clearOauthCookie = (request: Request) => cookie(COOKIE_OAUTH, '', request, 0);
export const readOauthCookie = (request: Request) => readCookie(request, COOKIE_OAUTH);
