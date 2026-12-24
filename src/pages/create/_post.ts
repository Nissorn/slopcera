import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser, signInPath } from '~/auth';
import { LessonSlug, type User } from '~/domain';
import { type AppEnv, appEnv } from '~/env';
import { failure, readForm, redirect, sameOrigin } from '~/http';
import type { EditResult } from '~/store';

export const REFUSAL_COOKIE = 'refused';

// A cookie rather than a query parameter, so a crafted link cannot put words on a creator's page.
function refusalCookie(path: string, message: string, request: Request): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${REFUSAL_COOKIE}=${encodeURIComponent(message)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=60${secure}`;
}

export interface LessonPost {
  app: AppEnv;
  user: User;
  slug: string;
  lesson: LessonSlug;
  form: FormData;
}

export async function lessonPost(ctx: APIContext, run: (p: LessonPost) => Promise<EditResult | Response>): Promise<Response> {
  const { slug, lesson: rawLesson } = ctx.params as { slug: string; lesson: string };
  const back = `/create/${slug}/${rawLesson}/`;
  if (!sameOrigin(ctx.request)) return failure(400, 'Send this form from Slopsera.');
  const app = appEnv(env);
  const user = await currentUser(app.db, ctx.request);
  if (!user) return redirect(signInPath(back), 303);
  const lesson = LessonSlug.safeParse(rawLesson);
  if (!lesson.success) return failure(404, 'No such lesson or block in a course of yours.');
  const form = (await readForm(ctx.request)) ?? new FormData();
  const result = await run({ app, user, slug, lesson: lesson.data, form });
  if (result instanceof Response) return result;
  switch (result.kind) {
    case 'ok':
      return ctx.request.headers.get('accept')?.includes('application/json') ? new Response(null, { status: 204 }) : redirect(back, 303);
    case 'not-found':
      return failure(404, 'No such lesson or block in a course of yours.');
    case 'invalid':
      return ctx.request.headers.get('accept')?.includes('application/json')
        ? failure(400, result.message)
        : redirect(back, 303, [refusalCookie(back, result.message, ctx.request)]);
  }
}
