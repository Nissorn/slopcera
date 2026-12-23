import type { APIRoute } from 'astro';
import { createAiClient, createJudge } from '~/ai';
import { failure } from '~/http';
import { checkDraftLesson } from '~/store';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, async ({ app, user, slug, lesson }) => {
    const result = await checkDraftLesson(app.db, createJudge(createAiClient(app)), user.id, slug, lesson, Date.now());
    switch (result.kind) {
      case 'checked':
        return { kind: 'ok' };
      case 'not-found':
        return result;
      case 'judge-unavailable':
        return failure(503, result.message);
    }
  });
