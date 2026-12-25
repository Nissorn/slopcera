import { z } from 'zod';
import { agentLesson } from '~/agent/lesson';
import { CourseSlug, LessonSlug } from '~/domain';
import { listCourses, publishedCourse, publishedLesson, searchChunks } from '~/store';
import { type ToolDef, done, publicTool, refuse } from './tool';

const READ_ONLY = { readOnlyHint: true } as const;

const courseUrl = (origin: string, slug: string) => `${origin}/courses/${slug}/`;
const noCourse = (course: string) => refuse(`No published course "${course}". Use list_courses to see the courses.`);
const noLesson = (course: string, lesson: string) => refuse(`No lesson "${lesson}" in the published course "${course}". Use get_course to see its lessons.`);

const listCoursesTool = publicTool({
  name: 'list_courses',
  description: 'List the published courses, each with its slop-check counts. Narrow it with a search phrase, a tag, or verified (no contradicted sentence).',
  input: {
    query: z.string().max(120).optional(),
    tag: z.string().max(40).optional(),
    verified: z.boolean().optional(),
  },
  annotations: READ_ONLY,
  async run({ query, tag, verified }, { app, origin }) {
    const courses = await listCourses(app.db, { q: query?.trim() ?? '', tag, verified: verified ?? false });
    return done({ courses: courses.map((c) => ({ ...c, url: courseUrl(origin, c.slug) })) });
  },
});

const getCourse = publicTool({
  name: 'get_course',
  description: 'Read a published course: summary, sources, slop-check counts, and its lessons in order with their prerequisites.',
  input: { course: CourseSlug },
  annotations: READ_ONLY,
  async run({ course }, { app, origin }) {
    const found = await publishedCourse(app.db, course);
    return found ? done({ ...found, url: courseUrl(origin, course) }) : noCourse(course);
  },
});

const getLesson = publicTool({
  name: 'get_lesson',
  description:
    'Read one lesson. Every sentence and equation carries its slop-check status and the chunks that back it; passages holds those chunks. Quiz items come without answers, so the learner can still answer them.',
  input: { course: CourseSlug, lesson: LessonSlug },
  annotations: READ_ONLY,
  async run({ course, lesson }, { app, origin }) {
    const reader = await publishedLesson(app.db, course, lesson);
    return reader ? done({ ...agentLesson(reader, { answers: false }), url: `${courseUrl(origin, course)}${lesson}/` }) : noLesson(course, lesson);
  },
});

const searchChunksTool = publicTool({
  name: 'search_chunks',
  description:
    "Search the verified source passages of a course. Ask in your own words; the best matches come first. When you use a passage, cite it exactly as its `citation` field reads, for example 'Primer, p. 3 [abcdef12-p3-c0]'.",
  input: {
    course: CourseSlug,
    query: z.string().min(1).max(300),
    limit: z.int().min(1).max(10).default(5),
  },
  annotations: READ_ONLY,
  async run({ course, query, limit }, { app }) {
    const found = await searchChunks(app.db, course, query, limit);
    switch (found.kind) {
      case 'no_such_course':
        return noCourse(course);
      case 'no_terms':
        return refuse('Give at least one word to search for.');
      case 'hits':
        return done({ course, query, passages: found.hits });
    }
  },
});

const getVerification = publicTool({
  name: 'get_verification',
  description:
    'Read slop-check results. With only a course: the verification counts for the course and for each lesson. With a lesson too: the status of every sentence, equation, and quiz item in it.',
  input: { course: CourseSlug, lesson: LessonSlug.optional() },
  annotations: READ_ONLY,
  async run({ course, lesson }, { app }) {
    if (!lesson) {
      const found = await publishedCourse(app.db, course);
      return found
        ? done({ course, version: found.version, counts: found.counts, lessons: found.lessons.map((l) => ({ slug: l.slug, title: l.title, counts: l.counts })) })
        : noCourse(course);
    }
    const reader = await publishedLesson(app.db, course, lesson);
    if (!reader) return noLesson(course, lesson);
    const view = agentLesson(reader, { answers: false });
    return done({
      course,
      lesson,
      counts: view.counts,
      sentences: view.blocks.flatMap((b) => (b.kind === 'prose' ? b.sentences.map((s) => ({ block: b.id, claimId: s.claimId, text: s.text, status: s.status, reason: s.reason })) : [])),
      equations: view.blocks.flatMap((b) => (b.kind === 'equation' ? [{ block: b.id, latex: b.latex, status: b.status, matched: b.matched, reason: b.acceptedReason }] : [])),
      quiz: view.quiz.map((q) => ({ id: q.id, solverAgrees: q.solverAgrees })),
    });
  },
});

export const TOOLS: readonly ToolDef[] = [
  listCoursesTool,
  getCourse,
  getLesson,
  searchChunksTool,
  getVerification,
];
