import type { DraftCourse } from '~/domain';
import type { SchemaError } from '~/verify';
import { type CourseFiles, assembleCourse, filePath, localProblems } from './course-files';
import { COURSE_COMMAND } from './course-command';

export interface Server {
  url: string;
  token: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

const list = (errors: readonly SchemaError[]) => errors.map((e) => `${e.path}: ${e.message}`).join('\n');

const origin = (server: Server) => new URL(server.url).origin;

interface ToolReply {
  isError?: boolean;
  content: { text: string }[];
  structuredContent?: any;
}

async function callTool(server: Server, name: string, args: Record<string, unknown>): Promise<ToolReply> {
  const send = server.fetch ?? fetch;
  let res: Response;
  try {
    res = await send(server.url, {
      method: 'POST',
      // A redirect could carry the token to another host.
      redirect: 'manual',
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${server.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
  } catch (e) {
    throw new Error(`Could not reach ${server.url}: ${(e as Error).message}`);
  }
  if (res.status === 401) {
    throw new Error(`The token was refused. The creator makes a new one at ${origin(server)}/account#tokens and runs: ${COURSE_COMMAND} token`);
  }
  if (res.status === 413) throw new Error('The course is larger than the 4 MiB the server accepts.');
  if (!res.ok) throw new Error(`${server.url} answered HTTP ${res.status}.`);

  const body = await res.text();
  const payload = res.headers.get('content-type')?.includes('text/event-stream')
    ? body.split('\n').filter((l) => l.startsWith('data:')).at(-1)?.slice(5)
    : body;
  const reply = JSON.parse(payload ?? 'null') as { result?: ToolReply; error?: { message: string } } | null;
  if (!reply?.result) throw new Error(reply?.error?.message ?? `${server.url} sent no result.`);
  return reply.result;
}

async function tool(server: Server, name: string, args: Record<string, unknown>): Promise<any> {
  const reply = await callTool(server, name, args);
  if (reply.isError) throw new Error(reply.content[0]?.text);
  return reply.structuredContent;
}

function assembled(files: CourseFiles): DraftCourse {
  const made = assembleCourse(files);
  if (!made.ok) throw new Error(list(made.errors));
  return made.course;
}

function passCodeChecks(files: CourseFiles, course: DraftCourse, lessons: DraftCourse['lessons']): void {
  const problems = localProblems(files, course, lessons);
  if (problems.length > 0) throw new Error(`Nothing was sent. Fix these first.\n${list(problems)}`);
}

const lessonOf = (course: DraftCourse, slug: string) => {
  const lesson = course.lessons.find((l) => l.slug === slug);
  if (!lesson) throw new Error(`meta.json lists no lesson "${slug}".`);
  return lesson;
};

/** The assembled course, refused when it fails a check that needs no server. */
export function checkedCourse(files: CourseFiles): DraftCourse {
  const course = assembled(files);
  passCodeChecks(files, course, course.lessons);
  return course;
}

export async function uploadCourse(files: CourseFiles, server: Server) {
  const course = checkedCourse(files);
  const reply = await callTool(server, 'create_draft_course', { course });
  if (!reply.isError) return reply.structuredContent as { slug: string; result: 'created' | 'replaced'; lessons: string[]; review: string };

  const errors = reply.structuredContent?.errors as SchemaError[] | undefined;
  if (!errors) throw new Error(reply.content[0]?.text);
  if (errors.some((e) => e.path.startsWith('sources.') && e.message.includes('already stored with different text'))) {
    throw new Error(
      `Stop. Slopsera already holds this source with different text, from an earlier upload or a web compile of the same PDF, and stored sources never change. ` +
        `Do not change a sha256 or any chunk text. The creator compiles this PDF on the web instead: ${origin(server)}/create/new`,
    );
  }
  throw new Error(`The course was not saved.\n${list(errors.map((e) => ({ path: filePath(files, e.path), message: e.message })))}`);
}

/** Sends the lesson's blocks with its quiz. The server replaces both. */
export async function updateLesson(files: CourseFiles, slug: string, server: Server) {
  const course = assembled(files);
  const lesson = lessonOf(course, slug);
  passCodeChecks(files, course, [lesson]);
  return (await tool(server, 'update_draft_lesson', { course: course.meta.slug, lesson: slug, blocks: lesson.blocks, quiz: lesson.quiz })) as {
    course: string;
    lesson: string;
    state: string;
    review: string;
  };
}

export async function slopCheck(files: CourseFiles, slug: string, server: Server) {
  const course = assembled(files);
  lessonOf(course, slug);
  const got = await tool(server, 'run_slop_check', { course: course.meta.slug, lesson: slug });
  const blockers = got.gate.blockers as { lesson: string }[];
  return {
    lesson: got.lesson,
    blockers: blockers.filter((b) => b.lesson === slug),
    gate: got.gate.open ? 'open' : 'closed',
    remaining: got.remaining,
    publishing: got.publishing,
  };
}
