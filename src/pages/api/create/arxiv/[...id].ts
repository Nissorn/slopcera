import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { appEnv } from '~/env';
import { failure } from '~/http';

export const prerender = false;

const MAX_PDF_BYTES = 30 * 1024 * 1024;
// New style `2401.01234v2`, old style `hep-th/9901001` or `math.GT/0309136v1`.
const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/;

export const GET: APIRoute = async ({ request, params }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to fetch a paper.');
  const id = params.id ?? '';
  if (!ARXIV_ID.test(id)) return failure(400, 'That is not an arXiv id. Use 2401.01234v2 or hep-th/9901001.');

  let upstream: Response;
  try {
    upstream = await fetch(`https://arxiv.org/pdf/${id}`, { headers: { accept: 'application/pdf' } });
  } catch {
    return failure(502, 'arXiv could not be reached.');
  }
  const host = upstream.url ? new URL(upstream.url).hostname : 'arxiv.org';
  if (host !== 'arxiv.org' && !host.endsWith('.arxiv.org')) {
    void upstream.body?.cancel();
    return failure(502, 'arXiv sent us to another site.');
  }
  const type = upstream.headers.get('content-type') ?? '';
  if (!upstream.ok || !type.startsWith('application/pdf') || !upstream.body) {
    void upstream.body?.cancel();
    return failure(502, 'arXiv did not return a PDF for that id.');
  }
  const length = Number(upstream.headers.get('content-length'));
  if (length > MAX_PDF_BYTES) {
    void upstream.body.cancel();
    return failure(413, 'That paper is larger than 30 MB.');
  }
  const headers = new Headers({ 'content-type': 'application/pdf', 'cache-control': 'private, no-store' });
  if (Number.isInteger(length) && length > 0) headers.set('content-length', String(length));
  return new Response(upstream.body, { status: 200, headers });
};
