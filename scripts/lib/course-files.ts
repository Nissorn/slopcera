import type { DraftCourse, Lesson } from '~/domain';
import { parseDraftCourse, lessonCheckInput, type SchemaError } from '~/verify';
import { proseSentences, runCodeChecks } from '~/verify/code-checks';

/** The parsed JSON of a course folder: meta.json, sources/*.json, lessons/{slug}.json, quizzes/{slug}.json. */
export interface CourseFiles {
  meta: unknown;
  sources: Record<string, unknown>;
  lessons: Record<string, unknown>;
  quizzes: Record<string, unknown>;
}

export type Assembled = { ok: true; course: DraftCourse } | { ok: false; errors: SchemaError[] };

export const lessonOrder = (meta: unknown): string[] => {
  const lessons = (meta as { lessons?: unknown } | null)?.lessons;
  return Array.isArray(lessons) && lessons.every((s) => typeof s === 'string') ? lessons : [];
};

/** Turns a path in the assembled course into the file the agent has to edit and the path inside it. */
export function filePath(files: CourseFiles, path: string): string {
  const [root, index, ...rest] = path.split('.');
  const at = (file: string, inner: string[]) => (inner.length ? `${file} ${inner.join('.')}` : file);
  if (root === 'meta') return at('meta.json', path.split('.').slice(1));
  if (index === undefined) return root === 'lessons' ? 'meta.json lessons' : `${root}/`;
  if (root === 'sources') return at(`sources/${Object.keys(files.sources).sort()[Number(index)]}`, rest);
  const slug = lessonOrder(files.meta)[Number(index)];
  return rest[0] === 'quiz' ? at(`quizzes/${slug}.json`, rest.slice(1)) : at(`lessons/${slug}.json`, rest);
}

export function assembleCourse(files: CourseFiles): Assembled {
  const order = lessonOrder(files.meta);
  if (order.length === 0) return { ok: false, errors: [{ path: 'meta.json lessons', message: 'list the lesson slugs in teaching order' }] };
  const missing = order.flatMap((slug) => {
    const quiz = files.quizzes[slug];
    return [
      ...(files.lessons[slug] === undefined ? [{ path: `lessons/${slug}.json`, message: 'the file is missing' }] : []),
      // An update replaces the quiz with what it is sent, so an absent quiz would delete the stored one.
      ...(Array.isArray(quiz) && quiz.length > 0 ? [] : [{ path: `quizzes/${slug}.json`, message: 'write an array of at least one quiz question' }]),
    ];
  });
  if (missing.length > 0) return { ok: false, errors: missing };

  const parsed = parseDraftCourse({
    meta: files.meta,
    sources: Object.keys(files.sources).sort().map((name) => files.sources[name]),
    lessons: order.map((slug) => ({ ...(files.lessons[slug] as object), slug, quiz: files.quizzes[slug] })),
  });
  return parsed.ok ? parsed : { ok: false, errors: parsed.errors.map((e) => ({ path: filePath(files, e.path), message: e.message })) };
}

// JSON reads "\frac" as a form feed and "rac", which still renders, so nothing later would catch it.
const EATEN_BACKSLASH = /[\x00-\x08\x09\x0b-\x1f]/;

function eatenBackslashes(value: unknown, path: string): SchemaError[] {
  if (typeof value === 'string') {
    return EATEN_BACKSLASH.test(value) ? [{ path, message: 'holds a control character. Write each LaTeX backslash twice in JSON' }] : [];
  }
  if (typeof value !== 'object' || value === null) return [];
  // Source code may hold real tabs.
  return Object.entries(value).flatMap(([key, v]) => (key === 'code' ? [] : eatenBackslashes(v, path ? `${path}.${key}` : key)));
}

/** The slop check's code checks, plus a citation on every block, so these faults cost no upload and no judge call. */
export function localProblems(files: CourseFiles, course: DraftCourse, lessons: readonly Lesson[]): SchemaError[] {
  return lessons.flatMap((lesson) => {
    const failures = runCodeChecks(lessonCheckInput(course, lesson.slug), proseSentences(lesson)).failures.map((f) => ({
      path: f.path,
      message: f.check === 'equation' ? `${f.message}. PDF text cannot be quoted: set "origin" to "derived"` : f.message,
    }));
    const uncited = lesson.blocks.flatMap((b, i) => (b.cites.length === 0 ? [{ path: `blocks.${i}.cites`, message: 'cite the passages this block rests on' }] : []));
    const li = course.lessons.indexOf(lesson);
    return [...eatenBackslashes(lesson, ''), ...failures, ...uncited].map((p) => ({ path: filePath(files, `lessons.${li}.${p.path}`), message: p.message }));
  });
}
