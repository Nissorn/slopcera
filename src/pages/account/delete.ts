import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, endSession, signInPath } from '~/auth';
import { appEnv } from '~/env';
import { failure, readForm, redirect } from '~/http';
import { deleteUser } from '~/store';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return redirect(signInPath('/account'), 303);
  const form = await readForm(request);
  if (!form) return failure(400, 'Send form data.');
  if (form.get('confirm') !== 'delete') return failure(400, 'Type delete to confirm.');
  await deleteUser(app.db, user.id);
  return redirect('/?deleted=1', 303, [await endSession(app.db, request)]);
};
