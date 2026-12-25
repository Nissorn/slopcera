import { z } from 'zod';
import { Background, CourseSlug, VerificationCounts } from '~/domain';

export const CatalogQuery = z.object({
  q: z
    .string()
    .optional()
    .transform((s) => s?.trim().slice(0, 120) ?? ''),
  tag: z.string().max(40).optional(),
  verified: z
    .string()
    .optional()
    .transform((v) => v === '1'),
});
export type CatalogQuery = z.infer<typeof CatalogQuery>;

export const CourseCard = z.object({
  slug: CourseSlug,
  title: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  targetBackground: Background,
  sources: z.array(z.object({ title: z.string(), url: z.string().nullable() })),
  lessonCount: z.number().int(),
  counts: VerificationCounts,
  version: z.number().int(),
});
export type CourseCard = z.infer<typeof CourseCard>;

/**
 * FTS5 treats `-` and `"` as syntax, so every token is quoted. The default ANDs prefix terms for the catalog's
 * type-ahead; `any` ORs whole words, so a natural-language question matches on the words that do appear.
 */
export function toFtsMatch(q: string, opts: { any?: boolean } = {}): string | null {
  const tokens = q
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, opts.any ? 12 : 8);
  if (tokens.length === 0) return null;
  return opts.any ? tokens.map((t) => `"${t}"`).join(' OR ') : tokens.map((t) => `"${t}"*`).join(' AND ');
}

interface CardRow {
  slug: string;
  title: string;
  summary: string;
  tags_json: string;
  target_background: string;
  version: number;
  n_supported: number;
  n_unsupported: number;
  n_contradicted: number;
  n_unverified_equations: number;
  n_quiz_disagreements: number;
  sources_json: string;
  lesson_count: number;
}

export async function listCourses(db: D1Database, query: CatalogQuery): Promise<CourseCard[]> {
  const match = toFtsMatch(query.q);
  const params: string[] = [];
  const bind = (v: string) => `?${params.push(v)}`;

  const join = match ? `JOIN catalog_fts ON catalog_fts.course_id = c.id AND catalog_fts MATCH ${bind(match)}` : '';
  const tag = query.tag ? `AND EXISTS (SELECT 1 FROM json_each(c.tags_json) WHERE value = ${bind(query.tag)})` : '';
  const verified = query.verified ? 'AND v.n_contradicted = 0' : '';
  const order = match ? 'bm25(catalog_fts), ' : '';

  const { results } = await db
    .prepare(
      `SELECT c.slug, c.title, c.summary, c.tags_json, c.target_background, v.version,
              v.n_supported, v.n_unsupported, v.n_contradicted, v.n_unverified_equations, v.n_quiz_disagreements,
              (SELECT json_group_array(json_object('title', s.title, 'url', s.url))
                 FROM (SELECT d.title, d.url FROM course_source cs JOIN source_doc d ON d.id = cs.doc_id
                        WHERE cs.course_id = c.id ORDER BY cs.position) s) AS sources_json,
              (SELECT count(*) FROM lesson l WHERE l.course_id = c.id AND l.version = v.version) AS lesson_count
         FROM course c
         JOIN course_version v ON v.course_id = c.id AND v.version = c.current_version
         ${join}
        WHERE c.status = 'published' ${tag} ${verified}
        ORDER BY ${order}v.published_at DESC, c.title
        LIMIT 50`,
    )
    .bind(...params)
    .all<CardRow>();

  return results.map((r) =>
    CourseCard.parse({
      slug: r.slug,
      title: r.title,
      summary: r.summary,
      tags: JSON.parse(r.tags_json),
      targetBackground: r.target_background,
      sources: JSON.parse(r.sources_json),
      lessonCount: r.lesson_count,
      version: r.version,
      counts: {
        supported: r.n_supported,
        unsupported: r.n_unsupported,
        contradicted: r.n_contradicted,
        unverifiedEquations: r.n_unverified_equations,
        quizDisagreements: r.n_quiz_disagreements,
      },
    }),
  );
}
