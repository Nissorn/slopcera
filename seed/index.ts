import { z } from 'zod';
import { VerifiedCourse } from '~/domain';
import { type Stmt, courseStatements } from '~/store';

/**
 * The seed list is the directory. Adding a course = dropping a JSON file in seed/courses/.
 * Nothing else lists seeds: static paths, D1 rows, and tests all call seedCourses().
 *
 * import.meta.glob is a Vite feature, and every consumer runs under Vite: the Astro build
 * (getStaticPaths), the Workers test pool, and vite-node (scripts/seed-sql.ts).
 *
 * Parsing with VerifiedCourse runs the cross-checks (claim IDs match the splitter, cites resolve,
 * no contradicted claim), so a broken fixture fails `astro build` and `npm test`, not a visitor.
 */
const files = import.meta.glob<unknown>('./courses/*.json', { eager: true, import: 'default' });

let cache: readonly VerifiedCourse[] | undefined;

function parse(path: string, json: unknown): VerifiedCourse {
  const parsed = VerifiedCourse.safeParse(json);
  if (!parsed.success) throw new Error(`${path}:\n${z.prettifyError(parsed.error)}`);
  const file = path.replace(/^.*\//, '').replace(/\.json$/, '');
  if (file !== parsed.data.meta.slug) throw new Error(`${path}: file name must equal meta.slug "${parsed.data.meta.slug}"`);
  return parsed.data;
}

export function seedCourses(): readonly VerifiedCourse[] {
  cache ??= Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, json]) => parse(path, json));
  return cache;
}

/** Seeds are published version 1 at a fixed time, so the generated SQL is byte-stable across builds. */
export const SEED_VERSION = 1;
export const SEED_PUBLISHED_AT = Date.UTC(2026, 11, 23);

export function seedStatements(): Stmt[] {
  return seedCourses().flatMap((course) =>
    courseStatements({ kind: 'seed', course, version: SEED_VERSION, publishedAt: SEED_PUBLISHED_AT }),
  );
}
