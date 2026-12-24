import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { ARXIV_ID } from '~/domain';
import { appEnv } from '~/env';
import { failure } from '~/http';

export const prerender = false;

const MAX_PDF_BYTES = 30 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const ARXIV_HOSTS = new Set(['arxiv.org', 'export.arxiv.org']);

/** Follows redirects by hand, so a hop to any other host or to plain http is never requested. Null when a redirect is refused. */
async function fetchFromArxiv(first: string): Promise<Response | null> {
  let target = new URL(first);
  for (let hops = 0; ; hops++) {
    const res = await fetch(target, { redirect: 'manual', headers: { accept: 'application/pdf' } });
    if (res.status < 300 || res.status >= 400) return res;
    void res.body?.cancel();
    const location = res.headers.get('location');
    if (!location || hops >= MAX_REDIRECTS) return null;
    target = new URL(location, target);
    if (target.protocol !== 'https:' || !ARXIV_HOSTS.has(target.hostname)) return null;
  }
}

export const GET: APIRoute = async ({ request, params }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to fetch a paper.');
  const id = params.id ?? '';
  if (!ARXIV_ID.test(id)) return failure(400, 'That is not an arXiv id. Use 2401.01234v2 or hep-th/9901001.');

  let upstream: Response | null;
  try {
    upstream = await fetchFromArxiv(`https://arxiv.org/pdf/${id}`);
  } catch {
    return failure(502, 'arXiv could not be reached.');
  }
  if (!upstream) return failure(502, 'arXiv sent us to another site.');
  const type = upstream.headers.get('content-type') ?? '';
  if (!upstream.ok || !type.startsWith('application/pdf') || !upstream.body) {
    void upstream.body?.cancel();
    return failure(502, 'arXiv did not return a PDF for that id.');
  }
  const length = Number(upstream.headers.get('content-length'));
  if (!upstream.headers.has('content-length') || !Number.isInteger(length) || length < 1 || length > MAX_PDF_BYTES) {
    void upstream.body.cancel();
    return failure(502, 'arXiv did not say that the PDF is under 30 MB.');
  }
  return new Response(upstream.body, {
    status: 200,
    headers: { 'content-type': 'application/pdf', 'content-length': String(length), 'cache-control': 'private, no-store' },
  });
};
