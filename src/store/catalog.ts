import { z } from 'zod';
import { Background, CourseSlug, VerificationCounts } from '~/domain';

/** Parsed from URL search params at the route boundary. It cannot fail: bad input just matches nothing. */
export const CatalogQuery = z.object({
  /** Free text. Matched against title, tags, and source titles via catalog_fts. */
  q: z
    .string()
    .optional()
    .transform((s) => s?.trim().slice(0, 120) ?? ''),
  /** Exact tag, from a tag chip. */
  tag: z.string().max(40).optional(),
});
export type CatalogQuery = z.infer<typeof CatalogQuery>;

/** What a course card shows. Also the MCP list_courses shape (#7). */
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
 * User text -> FTS5 MATCH expression. Never passes FTS syntax through: raw input such as `a-b`
 * or `"` is an FTS5 syntax error, which would be a 500. Each token is quoted and prefix-matched,
 * tokens are ANDed. "Raissi PINN" -> `"raissi"* AND "pinn"*`. Returns null when no token remains.
 */
export function toFtsMatch(q: string): string | null {
  const tokens = q
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
  return tokens.length === 0 ? null : tokens.map((t) => `"${t}"*`).join(' AND ');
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

/** Published courses, optionally filtered by search and tag. One SQL query either way. */
export async function listCourses(db: D1Database, query: CatalogQuery): Promise<CourseCard[]> {
  const match = toFtsMatch(query.q);
  const params: string[] = [];
  const bind = (v: string) => `?${params.push(v)}`;

  const join = match ? `JOIN catalog_fts ON catalog_fts.course_id = c.id AND catalog_fts MATCH ${bind(match)}` : '';
  const tag = query.tag ? `AND EXISTS (SELECT 1 FROM json_each(c.tags_json) WHERE value = ${bind(query.tag)})` : '';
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
        WHERE c.status = 'published' ${tag}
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
