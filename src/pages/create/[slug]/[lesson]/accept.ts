import type { APIRoute } from 'astro';
import { field } from '~/http';
import { acceptClaim } from '~/store';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, ({ app, user, slug, lesson, form }) =>
    acceptClaim(app.db, user.id, slug, lesson, field(form, 'claim') ?? '', field(form, 'reason') ?? '', Date.now()),
  );
