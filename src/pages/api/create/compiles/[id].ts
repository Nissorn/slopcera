import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { appEnv } from '~/env';
import { failure, jsonResponse } from '~/http';
import { readCompileJob } from '~/store';

export const prerender = false;

export const GET: APIRoute = async ({ request, params }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to see a compile.');
  const job = await readCompileJob(app.db, user.id, params.id ?? '');
  return job ? jsonResponse(200, job) : failure(404, 'No such compile of yours.');
};
