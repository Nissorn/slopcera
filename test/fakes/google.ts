import { env } from 'cloudflare:workers';
import { vi } from 'vitest';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface Person {
  sub: string;
  email: string;
  name: string;
}

export interface Fault {
  rejected?: boolean;
  aud?: string;
  expiresIn?: number;
  emailVerified?: boolean;
}

export interface Exchange {
  code: string | null;
  clientId: string | null;
  clientSecret: string | null;
  redirectUri: string | null;
  grantType: string | null;
}

let counter = 0;

function segment(value: unknown): string {
  return btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

// The worker shares this test isolate, so the stub reaches the worker's own outbound call.
export function fakeGoogle() {
  const real = globalThis.fetch;
  const codes = new Map<string, Person & Fault>();
  const exchanges: Exchange[] = [];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== TOKEN_URL) return real(input, init);
    const form = new URLSearchParams(await request.text());
    const exchange: Exchange = {
      code: form.get('code'),
      clientId: form.get('client_id'),
      clientSecret: form.get('client_secret'),
      redirectUri: form.get('redirect_uri'),
      grantType: form.get('grant_type'),
    };
    exchanges.push(exchange);
    const who = exchange.code ? codes.get(exchange.code) : undefined;
    if (!who || who.rejected || exchange.clientSecret !== env.GOOGLE_CLIENT_SECRET || exchange.clientId !== env.GOOGLE_CLIENT_ID) {
      return Response.json({ error: 'invalid_grant' }, { status: 400 });
    }
    const claims = {
      iss: 'https://accounts.google.com',
      aud: who.aud ?? exchange.clientId,
      exp: Math.floor(Date.now() / 1000) + (who.expiresIn ?? 3600),
      sub: who.sub,
      email: who.email,
      email_verified: who.emailVerified ?? true,
      name: who.name,
    };
    return Response.json({ access_token: 'unused', id_token: `${segment({ alg: 'none' })}.${segment(claims)}.` });
  });

  return {
    exchanges,
    person(overrides: Partial<Person & Fault> = {}): Person & Fault & { code: string } {
      const n = ++counter;
      const who = { sub: `google-${n}`, email: `person${n}@example.com`, name: `Person ${n}`, ...overrides };
      const code = `code-${n}`;
      codes.set(code, who);
      return { ...who, code };
    },
  };
}
