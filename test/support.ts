import { exports } from 'cloudflare:workers';

/** Send a request to the built Astro worker (the default export of the bundle). */
export function app(path: string, init?: RequestInit): Promise<Response> {
  const handler = exports.default;
  if (!handler) throw new Error('worker has no default export');
  return handler.fetch(new Request(new URL(path, 'http://example.com'), init));
}
