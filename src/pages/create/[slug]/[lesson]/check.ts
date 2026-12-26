import type { APIRoute } from 'astro';
import { createJudge } from '~/ai';
import { failure } from '~/http';
import { checkDraftLesson } from '~/store';
import { meteredJudge } from '~/verify/metered-judge';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, async ({ app, user, slug, lesson }) => {
    const meter = meteredJudge(app, user.id);
    const result = await checkDraftLesson(app.db, createJudge(meter.ai), user.id, slug, lesson, Date.now());
    switch (result.kind) {
      case 'checked':
        return { kind: 'ok' };
      case 'not-found':
        return result;
      case 'judge-unavailable': {
        const refusal = meter.refusal();
        return refusal ? failure(429, refusal) : failure(503, result.message);
      }
    }
  });
