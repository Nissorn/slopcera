import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { ExplainRequest } from '~/domain';
import { appEnv } from '~/env';
import { failure, jsonResponse } from '~/http';
import { explainSelection } from '~/study/explain';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure(415, 'Send application/json.');
  const req = ExplainRequest.safeParse(await request.json().catch(() => null));
  if (!req.success) return failure(400, 'Not an explain request.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);

  const res = await explainSelection(app, user, req.data, Date.now());
  if (res.kind === 'not-found') return failure(404, 'No such published lesson.');
  if (res.kind === 'refused') return failure(400, res.message);
  return jsonResponse(200, res);
};
