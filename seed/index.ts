import { z } from 'zod';
import { VerifiedCourse } from '~/domain';
import { type Stmt, courseStatements } from '~/store';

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

export function seedCourse(slug: string): VerifiedCourse {
  const course = seedCourses().find((c) => c.meta.slug === slug);
  if (!course) throw new Error(`no seed course ${slug}`);
  return course;
}

export const SEED_VERSION = 1;
export const SEED_PUBLISHED_AT = Date.UTC(2026, 11, 23);

export function seedStatements(): Stmt[] {
  return seedCourses().flatMap((course) =>
    courseStatements({ kind: 'seed', course, version: SEED_VERSION, publishedAt: SEED_PUBLISHED_AT }),
  );
}
