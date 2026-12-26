import type { APIRoute } from 'astro';
import { exports } from 'cloudflare:workers';
import { COMPILE_OFFLINE_MESSAGE } from '~/ai';
import { failure, redirect } from '~/http';
import { draftLessonContext, failCompileJob, startCompileJob } from '~/store';
import { lessonPost } from '../../_post';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  lessonPost(ctx, async ({ app, user, slug, lesson }) => {
    if (app.demoMode) return failure(503, COMPILE_OFFLINE_MESSAGE);
    if (!(await draftLessonContext(app.db, user.id, slug, lesson))) return { kind: 'not-found' };
    const id = crypto.randomUUID();
    const started = await startCompileJob(app.db, {
      id,
      owner: user.id,
      kind: 'lesson',
      courseId: slug,
      lessonSlug: lesson,
      cap: app.registry.limits.recompilesPerCreatorPerDay,
      now: Date.now(),
    });
    if (started.kind === 'capped') return failure(429, 'You have used all of your lesson recompiles for today.');
    try {
      await exports.CompileWorkflow.create({ id, params: { jobId: id } });
    } catch (e) {
      console.error('recompile did not start', e);
      await failCompileJob(app.db, id, 'The recompile could not be started.', Date.now());
      return failure(503, 'The recompile could not be started. Try again in a minute.');
    }
    return redirect(`/create/compiles/${id}`, 303);
  });
