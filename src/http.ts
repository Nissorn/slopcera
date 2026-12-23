export function redirect(location: string, status: 302 | 303, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'private, no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(null, { status, headers });
}

export function failure(status: 400 | 401 | 404 | 409 | 415, message: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'private, no-store' });
  for (const c of cookies) headers.append('set-cookie', c);
  return new Response(message, { status, headers });
}

export async function readForm(request: Request): Promise<FormData | null> {
  return request.formData().catch(() => null);
}
