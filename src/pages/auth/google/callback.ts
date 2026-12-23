import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { finishSignIn } from '~/auth';
import { appEnv } from '~/env';

export const prerender = false;

export const GET: APIRoute = ({ request }) => finishSignIn(appEnv(env), request);
