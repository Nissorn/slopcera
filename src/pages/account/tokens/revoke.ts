import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, revokeToken, signInPath } from '~/auth';
import { millis } from '~/domain';
import { appEnv } from '~/env';
import { failure, field, readForm, redirect, sameOrigin } from '~/http';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!sameOrigin(request)) return new Response('Send this form from Slopsera.', { status: 400 });
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return redirect(signInPath('/account#tokens'), 303);
  const form = await readForm(request);
  const id = form && field(form, 'id');
  if (!id) return failure(400, 'Name the token to revoke.');
  await revokeToken(app.db, user.id, id, millis(Date.now()));
  return redirect('/account#tokens', 303);
};
