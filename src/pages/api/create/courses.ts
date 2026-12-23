import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { appEnv } from '~/env';
import { failure, jsonResponse } from '~/http';
import { importDraft } from '~/store';
import { parseDraftCourse } from '~/verify';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure(415, 'Send application/json.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to import a course.');

  let raw: unknown;
  try {
    raw = JSON.parse(await request.text());
  } catch (e) {
    return jsonResponse(400, { errors: [{ path: '', message: `The body is not valid JSON: ${(e as Error).message}` }] });
  }
  const parsed = parseDraftCourse(raw);
  if (!parsed.ok) return jsonResponse(400, { errors: parsed.errors });

  const result = await importDraft(app.db, user.id, parsed.course, 'import');
  switch (result.kind) {
    case 'conflict':
      return jsonResponse(409, { errors: result.errors });
    case 'created':
    case 'replaced':
      return jsonResponse(result.kind === 'created' ? 201 : 200, { slug: result.slug, review: `/create/${result.slug}/` });
  }
};
