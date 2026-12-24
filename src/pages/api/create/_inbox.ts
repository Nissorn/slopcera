import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, signInPath } from '~/auth';
import { CourseSlug, type User } from '~/domain';
import { type AppEnv, appEnv } from '~/env';
import { failure, field, readForm, redirect, sameOrigin } from '~/http';

export interface InboxPost<D extends string> {
  app: AppEnv;
  user: User;
  course: string;
  id: string;
  decision: D;
  note: string | null;
}

const NOTE_MAX = 1000;

export async function inboxPost<D extends string>(
  ctx: APIContext,
  decisions: readonly D[],
  run: (p: InboxPost<D>) => Promise<'ok' | 'not-found'>,
): Promise<Response> {
  if (!sameOrigin(ctx.request)) return failure(400, 'Send this form from Slopsera.');
  const app = appEnv(env);
  const user = await currentUser(app.db, ctx.request);
  if (!user) return redirect(signInPath('/create/'), 303);
  const form = await readForm(ctx.request);
  if (!form) return failure(400, 'Send form data.');
  const course = CourseSlug.safeParse(field(form, 'course'));
  const posted = field(form, 'decision');
  const decision = decisions.find((d) => d === posted);
  const note = field(form, 'note')?.trim() || null;
  if (!course.success || decision === undefined) return failure(400, 'Choose a decision.');
  if (note !== null && note.length > NOTE_MAX) return failure(400, `Keep the note under ${NOTE_MAX} characters.`);
  const result = await run({ app, user, course: course.data, id: ctx.params.id!, decision, note });
  return result === 'ok' ? redirect(`/create/${encodeURIComponent(course.data)}/#inbox`, 303) : failure(404, 'No such flag or suggestion in a course of yours.');
}
