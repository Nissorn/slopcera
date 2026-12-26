import type { APIRoute } from 'astro';
import { GUIDES } from '~/agent/setup';

export const prerender = false;

/** The page text depends on the host it is read from, so it is built per request, not at build time. */
export const GET: APIRoute = ({ params, request }) => {
  if (!Object.hasOwn(GUIDES, params.guide!)) return new Response('Not found.', { status: 404 });
  const guide = GUIDES[params.guide as keyof typeof GUIDES];
  return new Response(guide(new URL(request.url).origin), {
    headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' },
  });
};
