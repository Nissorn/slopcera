import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { endSession } from '~/auth';
import { appEnv } from '~/env';
import { redirect } from '~/http';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => redirect('/', 303, [await endSession(appEnv(env).db, request)]);
