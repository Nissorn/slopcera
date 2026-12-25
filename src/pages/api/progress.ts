import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { ProgressWrite, millis } from '~/domain';
import { appEnv } from '~/env';
import { failure } from '~/http';
import { recordProgress } from '~/store';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure(415, 'Send application/json.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to save progress.');
  const write = ProgressWrite.safeParse(await request.json().catch(() => null));
  if (!write.success) return failure(400, 'Not a progress event.');

  const result = await recordProgress(app.db, user.id, write.data, millis(Date.now()), 'web');
  if (result === 'not_found') return failure(404, 'No such lesson, block, or question.');
  if (result === 'not_enrolled') return failure(409, 'Enroll in the course first.');
  return new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } });
};
