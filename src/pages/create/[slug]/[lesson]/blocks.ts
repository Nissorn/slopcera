import type { APIRoute } from 'astro';
import { field } from '~/http';
import { editBlock } from '~/store';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, ({ app, user, slug, lesson, form }) =>
    editBlock(app.db, user.id, slug, lesson, field(form, 'block') ?? '', field(form, 'text') ?? ''),
  );
