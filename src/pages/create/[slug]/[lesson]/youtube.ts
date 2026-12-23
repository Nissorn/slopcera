import type { APIRoute } from 'astro';
import { field } from '~/http';
import { setYoutube } from '~/store';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, ({ app, user, slug, lesson, form }) => setYoutube(app.db, user.id, slug, lesson, field(form, 'url') ?? ''));
