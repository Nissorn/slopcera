import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { appEnv } from '~/env';
import { failure, jsonResponse } from '~/http';
import { courseFlags } from '~/store';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
  const flags = await courseFlags(appEnv(env).db, params.slug!);
  return flags ? jsonResponse(200, { flags }) : failure(404, 'No such course.');
};
