import { exports } from 'cloudflare:workers';
import type { Person } from './fakes/google';

const ORIGIN = 'http://example.com';

/** Send a request to the built Astro worker (the default export of the bundle). Redirects are returned, not followed. */
export function app(path: string, init?: RequestInit): Promise<Response> {
  const handler = exports.default;
  if (!handler) throw new Error('worker has no default export');
  return handler.fetch(new Request(new URL(path, ORIGIN), { redirect: 'manual', ...init }));
}

/** The `name=value` pairs a browser would store from a response's Set-Cookie headers. */
export function setCookies(res: Response): Record<string, string> {
  return Object.fromEntries(
    res.headers.getSetCookie().map((c) => {
      const [pair] = c.split(';');
      const eq = pair!.indexOf('=');
      return [pair!.slice(0, eq), pair!.slice(eq + 1)];
    }),
  );
}

/** Drive the real sign-in flow for a faked Google account. Returns the `cookie` header value of the new session. */
export async function signIn(person: Person & { code: string }, next = '/learning'): Promise<string> {
  const start = await app(`/signin?next=${encodeURIComponent(next)}`);
  const state = new URL(start.headers.get('location')!).searchParams.get('state');
  const oauth = setCookies(start).oauth;
  const done = await app(`/auth/google/callback?code=${person.code}&state=${state}`, { headers: { cookie: `oauth=${oauth}` } });
  const sid = setCookies(done).sid;
  if (done.status !== 303 || !sid) throw new Error(`sign-in failed with ${done.status}`);
  return `sid=${sid}`;
}

/** POST a same-origin HTML form, as a browser would. */
export function form(path: string, cookie: string | null, fields: Record<string, string>): Promise<Response> {
  return app(path, {
    method: 'POST',
    headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
}

/** POST a JSON body, as the lesson page script does. */
export function json(path: string, cookie: string | null, body: unknown, contentType = 'application/json'): Promise<Response> {
  return app(path, {
    method: 'POST',
    headers: { ...(cookie ? { cookie } : {}), 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
