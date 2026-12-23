import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, safeNext, signInPath } from '~/auth';
import { CourseSlug, type Pace, PaceChoice, isoDay, millis } from '~/domain';
import { appEnv } from '~/env';
import { failure, redirect } from '~/http';
import { enroll } from '~/store';

export const prerender = false;

const field = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
};

export const POST: APIRoute = async ({ request }) => {
  const app = appEnv(env);
  const form = await request.formData();
  const slug = CourseSlug.safeParse(field(form, 'course'));
  if (!slug.success) return failure(400, 'Unknown course.');
  const next = safeNext(field(form, 'next'), new URL(request.url).origin, `/courses/${slug.data}/`);

  const user = await currentUser(app.db, request);
  if (!user) return redirect(signInPath(next), 303);

  const choice = PaceChoice.safeParse({ pace: field(form, 'pace'), lessons: field(form, 'lessons'), date: field(form, 'date') });
  if (!choice.success) return failure(400, 'Choose lessons per week from 1 to 21, or a target date.');
  const now = Date.now();
  if (choice.data.pace === 'target' && choice.data.date < isoDay(now)) return failure(400, 'The target date is in the past.');

  const setAt = millis(now);
  const pace: Pace = choice.data.pace === 'per-week' ? { kind: 'per-week', lessons: choice.data.lessons, setAt } : { kind: 'target', date: choice.data.date, setAt };
  return (await enroll(app.db, user.id, slug.data, pace, setAt)) === 'enrolled' ? redirect(next, 303) : failure(404, 'Unknown course.');
};
