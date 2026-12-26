export function redirect(location: string, status: 302 | 303, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'private, no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status, headers });
}

export function failure(status: 400 | 401 | 404 | 409 | 411 | 413 | 415 | 429 | 502 | 503, message: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(message, { status, headers });
}

export async function readForm(request: Request): Promise<FormData | null> {
  return request.formData().catch(() => null);
}

export function jsonResponse(status: 200 | 201 | 400 | 409 | 429 | 503, body: unknown): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });
}

export function field(form: FormData, name: string): string | undefined {
  const v = form.get(name);
  return typeof v === 'string' ? v : undefined;
}

/** Astro checks the origin of form posts only; creator routes also take fetch posts with no body. */
export function sameOrigin(request: Request): boolean {
  return request.headers.get('origin') === new URL(request.url).origin;
}
