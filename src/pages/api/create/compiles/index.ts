import type { APIRoute } from 'astro';
import { env, exports } from 'cloudflare:workers';
import { COMPILE_OFFLINE_MESSAGE } from '~/ai';
import { currentUser } from '~/auth';
import { CompileRequest } from '~/domain';
import { appEnv } from '~/env';
import { failure, jsonResponse, sameOrigin } from '~/http';
import { failCompileJob, startCompileJob } from '~/store';

export const prerender = false;

// Parsing and validating page text costs CPU, and a Worker request has 10 ms on the free plan.
const MAX_BODY_BYTES = 4 * 1024 * 1024;

export const POST: APIRoute = async ({ request }) => {
  if (!request.headers.get('content-type')?.startsWith('application/json')) return failure(415, 'Send application/json.');
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to compile a course.');
  if (!sameOrigin(request)) return failure(400, 'Send this request from Slopsera.');
  if (app.demoMode) return jsonResponse(503, { errors: [{ path: '', message: COMPILE_OFFLINE_MESSAGE }] });
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.has('content-length') || !Number.isInteger(length) || length < 1) return failure(411, 'Send a Content-Length header.');
  if (length > MAX_BODY_BYTES) return failure(413, 'The page text of these PDFs is too large to compile.');

  let raw: unknown;
  try {
    raw = JSON.parse(await request.text());
  } catch (e) {
    return jsonResponse(400, { errors: [{ path: '', message: `The body is not valid JSON: ${(e as Error).message}` }] });
  }
  const parsed = CompileRequest.safeParse(raw);
  if (!parsed.success) return jsonResponse(400, { errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  const { sources, ...rest } = parsed.data;
  const shas = new Set(sources.map((s) => s.sha256));
  if (shas.size !== sources.length) return jsonResponse(400, { errors: [{ path: 'sources', message: 'Each source must be a different PDF.' }] });

  const uploaded = await Promise.all(sources.map((s) => app.bucket.head(`pdf/${s.sha256}`)));
  const missing = sources.flatMap((_, i) => (uploaded[i] ? [] : [{ path: `sources.${i}.sha256`, message: 'Upload this PDF before you start the compile.' }]));
  if (missing.length > 0) return jsonResponse(409, { errors: missing });

  const id = crypto.randomUUID();
  const started = await startCompileJob(app.db, {
    id,
    owner: user.id,
    kind: 'course',
    input: { ...rest, sources: sources.map(({ pages, ...source }) => ({ ...source, pageCount: pages.length })) },
    cap: app.registry.limits.compilesPerCreatorPerDay,
    now: Date.now(),
  });
  if (started.kind === 'capped') return jsonResponse(429, { remaining: 0 });

  try {
    await Promise.all(
      sources.map((s) => app.bucket.put(`pages/${id}/${s.sha256}.json`, JSON.stringify(s.pages), { httpMetadata: { contentType: 'application/json' } })),
    );
    await exports.CompileWorkflow.create({ id, params: { jobId: id } });
  } catch (e) {
    console.error('compile did not start', e);
    await failCompileJob(app.db, id, 'The compile could not be started. Try again in a minute.', Date.now());
    return failure(503, 'The compile could not be started. Try again in a minute.');
  }
  return jsonResponse(201, { id, status: `/create/compiles/${id}` });
};
