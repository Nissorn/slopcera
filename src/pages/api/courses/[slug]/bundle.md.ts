import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { bundleFilename, renderBundle } from '~/agent/bundle';
import { CourseSlug } from '~/domain';
import { appEnv } from '~/env';
import { failure } from '~/http';
import { publishedContent, publishedVersion } from '~/store';

export const prerender = false;

const CACHE = 'public, max-age=300';

const matches = (header: string | null, etag: string) =>
  header !== null && header.split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);

/** A published version never changes, so slug and version name the exact bytes. */
export const GET: APIRoute = async ({ request, params }) => {
  const slug = CourseSlug.safeParse(params.slug);
  if (!slug.success) return failure(404, 'No such course.');
  const db = appEnv(env).db;

  const version = await publishedVersion(db, slug.data);
  if (version === null) return failure(404, 'No such course.');
  const etag = `"${slug.data}-v${version}"`;
  if (matches(request.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers: { etag, 'cache-control': CACHE } });

  const content = await publishedContent(db, slug.data);
  if (!content) return failure(404, 'No such course.');
  return new Response(renderBundle(content, new URL(request.url).origin), {
    headers: {
      'content-type': 'text/markdown; charset=utf-8',
      'content-disposition': `attachment; filename="${bundleFilename(content)}"`,
      etag: `"${content.course.slug}-v${content.course.version}"`,
      'cache-control': CACHE,
    },
  });
};
