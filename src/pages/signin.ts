import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { beginSignIn, currentUser, safeNext } from '~/auth';
import { appEnv } from '~/env';
import { redirect } from '~/http';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const app = appEnv(env);
  if (await currentUser(app.db, request)) {
    const url = new URL(request.url);
    return redirect(safeNext(url.searchParams.get('next'), url.origin), 303);
  }
  return beginSignIn(app, request);
};
