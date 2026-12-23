import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { CourseSlug, millis } from '~/domain';
import { appEnv } from '~/env';
import { failure } from '~/http';
import { learnerSnapshot } from '~/reader';
import { learnerCourses } from '~/store';

export const prerender = false;

export const GET: APIRoute = async ({ request, params }) => {
  const slug = CourseSlug.safeParse(params.slug);
  if (!slug.success) return failure(404, 'Unknown course.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  const now = Date.now();
  const [course] = user ? await learnerCourses(app.db, user.id, millis(now), slug.data) : [];
  return Response.json(learnerSnapshot(user, course, now), { headers: { 'cache-control': 'private, no-store', vary: 'Cookie' } });
};
