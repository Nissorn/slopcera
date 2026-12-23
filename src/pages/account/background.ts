import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, signInPath } from '~/auth';
import { Background } from '~/domain';
import { appEnv } from '~/env';
import { failure, readForm, redirect } from '~/http';
import { setBackground } from '~/store';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return redirect(signInPath('/account'), 303);
  const form = await readForm(request);
  if (!form) return failure(400, 'Send form data.');
  const background = Background.safeParse(form.get('background'));
  if (!background.success) return failure(400, 'Choose a background from the list.');
  await setBackground(app.db, user.id, background.data);
  return redirect('/account', 303);
};
