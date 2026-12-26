import type { APIRoute } from 'astro';
import { setupGuide } from '~/agent/setup';

export const prerender = false;

/** The page text depends on the host it is read from, so it is built per request, not at build time. */
export const GET: APIRoute = ({ request }) =>
  new Response(setupGuide(new URL(request.url).origin), {
    headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' },
  });
