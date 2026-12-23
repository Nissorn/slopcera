import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, safeNext, signInPath } from '~/auth';
import { CourseSlug, PaceChoice, millis, paceFromChoice } from '~/domain';
import { appEnv } from '~/env';
import { failure, readForm, redirect } from '~/http';
import { enroll } from '~/store';

export const prerender = false;

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
};

export const POST: APIRoute = async ({ request }) => {
  const app = appEnv(env);
  const form = await readForm(request);
  if (!form) return failure(400, 'Send form data.');
  const slug = CourseSlug.safeParse(field(form, 'course'));
  if (!slug.success) return failure(400, 'Unknown course.');
  const next = safeNext(field(form, 'next'), new URL(request.url).origin, `/courses/${slug.data}/`);

  const user = await currentUser(app.db, request);
  if (!user) return redirect(signInPath(next), 303);

  const choice = PaceChoice.safeParse({ pace: field(form, 'pace'), lessons: field(form, 'lessons'), date: field(form, 'date') });
  if (!choice.success) return failure(400, 'Choose lessons per week from 1 to 21, or a target date.');
  const now = millis(Date.now());
  const pace = paceFromChoice(choice.data, now);
  if (!pace) return failure(400, 'The target date is in the past.');
  return (await enroll(app.db, user.id, slug.data, pace, now)) === 'enrolled' ? redirect(next, 303) : failure(404, 'Unknown course.');
};
