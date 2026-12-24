import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import type { User } from '~/domain';
import { type AppEnv, appEnv } from '~/env';
import { failure } from '~/http';

export const noContent = () => new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } });

/** The shared front of the learner JSON routes: JSON content type, then a signed-in user, then the body. */
export async function learnerJson(request: Request, wants: { body: boolean }): Promise<{ app: AppEnv; user: User; body: unknown } | Response> {
  if (wants.body && !request.headers.get('content-type')?.startsWith('application/json')) return failure(415, 'Send application/json.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to use your notes and flags.');
  return { app, user, body: wants.body ? await request.json().catch(() => null) : null };
}
