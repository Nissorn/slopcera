import type { APIRoute } from 'astro';
import { z } from 'zod';
import { DraftCourse } from '~/domain';

export const prerender = true;

/** What POST /api/create/courses accepts. Cross-field rules (prerequisite order, chunk ids) are reported by the import. */
export const GET: APIRoute = () =>
  new Response(
    JSON.stringify(z.toJSONSchema(DraftCourse, { io: 'input', unrepresentable: 'any' }), null, 2),
    { headers: { 'content-type': 'application/schema+json; charset=utf-8' } },
  );
