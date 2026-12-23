import { z } from 'zod';
import type { GoogleIdentity } from '~/domain';
import { fromBase64url } from './session';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `${AUTHORIZE_URL}?${q}`;
}

const TokenResponse = z.object({ id_token: z.string() });

const Claims = z.object({
  iss: z.enum(['accounts.google.com', 'https://accounts.google.com']),
  aud: z.string(),
  exp: z.number(),
  sub: z.string().min(1),
  email: z.string().min(1),
  email_verified: z.union([z.boolean(), z.literal('true')]),
  name: z.string().optional(),
});

/**
 * Trades the code for the signed-in Google account, or returns null for any failure.
 * The ID token is not signature-checked: it arrives straight from Google's token endpoint over TLS,
 * which OpenID Connect Core 3.1.3.7 accepts in place of a signature check and spares a JWKS fetch and RSA verification.
 */
export async function exchangeCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  now: number;
}): Promise<GoogleIdentity | null> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: input.code,
      client_id: input.clientId,
      client_secret: input.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  if (!res.ok) return null;
  const token = TokenResponse.safeParse(await res.json().catch(() => null));
  const payload = token.data?.id_token.split('.')[1];
  if (!payload) return null;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
  } catch {
    return null;
  }
  const claims = Claims.safeParse(json);
  if (!claims.success) return null;
  const c = claims.data;
  if (c.aud !== input.clientId || c.exp * 1000 <= input.now || (c.email_verified !== true && c.email_verified !== 'true')) return null;
  return { sub: c.sub, email: c.email, name: c.name?.trim() || c.email.split('@')[0]! };
}
