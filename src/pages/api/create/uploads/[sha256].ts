import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { currentUser } from '~/auth';
import { appEnv } from '~/env';
import { failure, jsonResponse, sameOrigin } from '~/http';

export const prerender = false;

const MAX_PDF_BYTES = 30 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/;

export const PUT: APIRoute = async ({ request, params }) => {
  const app = appEnv(env);
  const user = await currentUser(app.db, request);
  if (!user) return failure(401, 'Sign in to upload a PDF.');
  if (!sameOrigin(request)) return failure(400, 'Send this upload from Slopsera.');
  const sha256 = params.sha256 ?? '';
  if (!SHA256.test(sha256)) return failure(400, 'The address must end in the 64 hex characters of the PDF SHA-256.');
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/pdf') return failure(415, 'Send application/pdf.');
  const length = Number(request.headers.get('content-length'));
  if (!request.headers.has('content-length') || !Number.isInteger(length) || length < 1) return failure(411, 'Send a Content-Length header.');
  if (length > MAX_PDF_BYTES) return failure(413, 'A PDF can be at most 30 MB.');
  if (!request.body) return failure(400, 'The upload has no body.');

  const key = `pdf/${sha256}`;
  if (await app.bucket.head(key)) return jsonResponse(200, { sha256 });
  try {
    await app.bucket.put(key, request.body, { sha256, httpMetadata: { contentType: 'application/pdf' } });
  } catch (e) {
    // R2 rejects a body whose SHA-256 differs from the one the address names.
    if (/checksum|10037/i.test((e as Error).message)) return failure(400, 'The file does not match the SHA-256 in the address.');
    throw e;
  }
  return jsonResponse(200, { sha256 });
};
