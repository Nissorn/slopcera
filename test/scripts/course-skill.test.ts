import { env } from 'cloudflare:workers';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
// @ts-expect-error pdfjs-dist ships no types for its worker module
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { plainTextDoc } from '~/ai/ingest';
import { DraftCourse } from '~/domain';
import { type CourseFiles, assembleCourse } from '../../scripts/lib/course-files';
import { checkedCourse, slopCheck, updateLesson, uploadCourse } from '../../scripts/lib/course-mcp';
import { sourceView, splitPdf } from '../../scripts/lib/course-split';
import { DEFAULT_URL, resolveServer } from '../../scripts/lib/course-token';
import { fakeDecisions } from '../fakes/decisions';
import { fakeGoogle } from '../fakes/google';
import { html, lessonStates } from '../http/creator';
import { mintToken } from '../http/mcp';
import { app, signIn } from '../support';
import cleanPdf from '../fixtures/pdfs/clean.pdf?inline';
import hiddenPdf from '../fixtures/pdfs/hidden.pdf?inline';
import scannedPdf from '../fixtures/pdfs/scanned.pdf?inline';

beforeAll(() => {
  // workerd cannot start a pdf.js worker, so pdf.js runs the worker code on the main thread.
  Object.assign(globalThis, { pdfjsWorker: pdfWorker });
});

const pdfjs = { getDocument, OPS };
const bytesOf = (dataUrl: string) => Uint8Array.from(atob(dataUrl.split(',')[1]!), (c) => c.charCodeAt(0));
const split = (dataUrl: string, fileName: string) => splitPdf(pdfjs, bytesOf(dataUrl), { fileName, url: null, license: 'CC-BY-4.0' });

const PAGE_1 = 'Backpropagation applies the chain rule layer by layer.\nL(w) = 1/2 ||Xw - y||^2, so the gradient is X^T (Xw - y).';
const PAGE_2 = 'A smaller step size trades speed for stability.';

describe('splitting a PDF into source passages', () => {
  it('gives the chunks the web compile gives the same page text', async () => {
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(cleanPdf)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const { source, warnings } = await split(cleanPdf, 'clean.pdf');

    const web = plainTextDoc({
      sha256,
      title: 'Gradient descent notes',
      url: null,
      license: 'CC-BY-4.0',
      pages: [
        { page: 1, text: PAGE_1, flags: [] },
        { page: 2, text: PAGE_2, flags: [] },
      ],
    });
    expect(source).toEqual(web);
    expect(source.ingest).toBe('plain-text');
    expect(source.chunks.map((c) => c.id)).toEqual([`${sha256.slice(0, 8)}-p1-c0`, `${sha256.slice(0, 8)}-p2-c0`]);
    expect(warnings).toEqual([]);
    // Agent file readers cut long lines, so the reading view keeps each passage's own line breaks.
    expect(sourceView(source)).toContain(`## ${source.chunks[0]!.id} (page 1) [plain-text-fallback]\n\n${PAGE_1}\n`);
  });

  it('warns about hidden text and text that reads like instructions, and flags the chunk', async () => {
    const { source, warnings } = await split(hiddenPdf, 'hidden.pdf');
    expect(warnings).toEqual(['Page 1 has invisible text', 'Page 1 has text that looks like instructions to an AI']);
    expect(source.title).toBe('hidden');
    expect(source.chunks[0]!.flags).toEqual(['hidden-text', 'injection-pattern', 'plain-text-fallback']);
  });

  it('refuses a PDF with no text, because its source would be stored for good', async () => {
    await expect(split(scannedPdf, 'scanned.pdf')).rejects.toThrow(/Page 1 looks scanned[\s\S]*web compile/);
  });
});

const STEM_ONE = 'What does backpropagation apply?';
const STEM_TWO = 'What does a smaller step size buy?';
const EQUATION = String.raw`L(w) = \tfrac12 \lVert Xw - y \rVert^2`;

const question = (stem: string, block: string, cite: string) => [
  {
    id: 'q1',
    stem,
    options: [
      { id: 'A', text: 'The right one', misconception: null },
      { id: 'B', text: 'A second one', misconception: { note: 'Not this.', block } },
      { id: 'C', text: 'A third one', misconception: { note: 'Nor this.', block } },
      { id: 'D', text: 'A fourth one', misconception: { note: 'Nor that.', block } },
    ],
    correct: 'A',
    explanation: 'The passage says so.',
    cites: [cite],
  },
];

/** What the script and the agent leave in a course folder, built on the passages of the fixture PDF. */
async function courseFolder(slug: string) {
  const { source } = await split(cleanPdf, 'clean.pdf');
  const [p1, p2] = source.chunks.map((c) => c.id as string) as [string, string];
  const blocks = [
    { id: 'chain', kind: 'prose', cites: [p1], md: 'Backpropagation applies the chain rule. It goes layer by layer.' },
    { id: 'loss', kind: 'equation', origin: 'derived', cites: [p1], latex: EQUATION },
  ];
  const files = {
    meta: { slug, title: `Course ${slug}`, summary: 'From one PDF.', tags: ['ml'], targetBackground: 'cs', lessons: ['chain-rule', 'step-size'] },
    sources: { [`${source.id}.json`]: source },
    lessons: {
      'chain-rule': { title: 'The chain rule', allowedCites: [p1], blocks },
      'step-size': {
        title: 'Step size',
        prerequisites: ['chain-rule'],
        allowedCites: [p2],
        blocks: [{ id: 'step', kind: 'prose', cites: [p2], md: 'A smaller step size is more stable.' }],
      },
    },
    quizzes: { 'chain-rule': question(STEM_ONE, 'chain', p1), 'step-size': question(STEM_TWO, 'step', p2) },
  } satisfies CourseFiles;
  return { files, source, p1, p2 };
}

describe('assembling a course folder', () => {
  it('gives a course that parses against the course schema, with lessons in the order of meta.json', async () => {
    const { files } = await courseFolder('assembled');
    const made = assembleCourse(files);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(DraftCourse.safeParse(made.course).success).toBe(true);
    expect(made.course.lessons.map((l) => [l.slug, l.quiz.length])).toEqual([['chain-rule', 1], ['step-size', 1]]);
  });

  it('names the file and the path of each schema error', async () => {
    const { files } = await courseFolder('bad-paths');
    const made = assembleCourse({
      ...files,
      meta: { ...files.meta, title: '' },
      lessons: { ...files.lessons, 'step-size': { ...files.lessons['step-size'], blocks: [{ id: 'step', kind: 'prose', cites: [], md: '' }] } },
      quizzes: { ...files.quizzes, 'chain-rule': [{ ...files.quizzes['chain-rule'][0], correct: 'E' }] },
    });
    expect(made.ok ? [] : made.errors.map((e) => e.path)).toEqual(['meta.json title', 'quizzes/chain-rule.json 0.correct', 'lessons/step-size.json blocks.0.md']);
  });

  it('wants a lesson file and a quiz with a question for every lesson', async () => {
    const { files } = await courseFolder('missing-files');
    const made = assembleCourse({ ...files, lessons: { 'chain-rule': files.lessons['chain-rule'] }, quizzes: { 'step-size': [] } });
    expect(made.ok ? [] : made.errors.map((e) => e.path)).toEqual(['quizzes/chain-rule.json', 'lessons/step-size.json', 'quizzes/step-size.json']);
  });
});

describe('uploading through the MCP server', () => {
  let google: ReturnType<typeof fakeGoogle>;
  let judge: ReturnType<typeof fakeDecisions>;
  beforeEach(async () => {
    google = fakeGoogle();
    judge = fakeDecisions();
    judge.script.quizzes.set(STEM_ONE, 'A');
    judge.script.quizzes.set(STEM_TWO, 'A');
    await env.DB.prepare(`DELETE FROM ai_cache`).run();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function creator() {
    const sid = await signIn(google.person());
    const sent: string[] = [];
    const server = {
      url: 'https://example.com/mcp',
      token: await mintToken(sid),
      fetch: (url: string, init: RequestInit) => {
        sent.push(String(init.body));
        return app(url, init);
      },
    };
    return { sid, server, sent };
  }

  it('saves a draft from a PDF that the slop check then passes, and gives the review address', async () => {
    const { sid, server } = await creator();
    const { files } = await courseFolder('from-pdf');

    const up = await uploadCourse(files, server);
    expect(up).toEqual({ slug: 'from-pdf', result: 'created', lessons: ['chain-rule', 'step-size'], review: 'https://example.com/create/from-pdf/' });
    expect(await lessonStates(sid, 'from-pdf')).toEqual({ 'chain-rule': 'unchecked', 'step-size': 'unchecked' });

    await slopCheck(files, 'chain-rule', server);
    const last = await slopCheck(files, 'step-size', server);
    expect(last).toMatchObject({ lesson: { slug: 'step-size', state: 'fresh' }, blockers: [], gate: 'open', remaining: [] });
    expect(last.publishing).toContain('https://example.com/create/from-pdf/');
  });

  it('gives a creator without a token a file the website imports, again and again', async () => {
    const { sid } = await creator();
    const { files } = await courseFolder('by-file');
    const send = () =>
      app('https://example.com/api/create/courses', { method: 'POST', headers: { cookie: sid, 'content-type': 'application/json' }, body: JSON.stringify(checkedCourse(files)) });

    expect((await send()).status).toBe(201);
    expect(await lessonStates(sid, 'by-file')).toEqual({ 'chain-rule': 'unchecked', 'step-size': 'unchecked' });
    expect((await send()).status).toBe(200);
  });

  it('keeps the quiz when a failing lesson is fixed and sent again', async () => {
    const { sid, server } = await creator();
    const { files } = await courseFolder('fix-loop');
    judge.script.claims.set('It goes layer by layer.', 'contradicted');
    await uploadCourse(files, server);

    const failed = await slopCheck(files, 'chain-rule', server);
    expect(failed.blockers).toMatchObject([{ kind: 'contradicted', subject: 'It goes layer by layer.' }]);

    const lesson = files.lessons['chain-rule'];
    lesson.blocks[0]!.md = 'Backpropagation applies the chain rule. It works one layer at a time.';
    await updateLesson(files, 'chain-rule', server);
    const fixed = await slopCheck(files, 'chain-rule', server);

    expect(fixed.blockers).toEqual([]);
    expect(judge.requests.at(-1)!.questions).toEqual([STEM_ONE]);
    expect(await html('/create/fix-loop/chain-rule/', sid)).toContain(STEM_ONE);
  });

  it('runs the code checks before anything is sent', async () => {
    const { server, sent } = await creator();
    const { files, p2 } = await courseFolder('local-checks');
    Object.assign(files.lessons['chain-rule'].blocks[1]!, { origin: 'quoted' });
    files.lessons['step-size'].blocks[0]!.cites = [];
    files.quizzes['step-size'][0]!.cites = [p2, 'ffffffff-p1-c0'];

    await expect(uploadCourse(files, server)).rejects.toThrow(
      /lessons\/chain-rule\.json blocks\.1\.latex: .*"derived"[\s\S]*quizzes\/step-size\.json 0\.cites\.1: [\s\S]*lessons\/step-size\.json blocks\.0\.cites: /,
    );
    await expect(updateLesson(files, 'chain-rule', server)).rejects.toThrow(/"derived"/);
    expect(sent).toEqual([]);
  });

  it('refuses text where a single backslash turned a LaTeX command into a control character', async () => {
    const { server, sent } = await creator();
    const { files } = await courseFolder('bad-escape');
    files.lessons['chain-rule'].blocks[1]!.latex = JSON.parse(String.raw`"\theta + \frac{1}{2}"`) as string;
    files.quizzes['step-size'][0]!.options[1]!.misconception!.note = JSON.parse(String.raw`"Uses \beta."`) as string;
    await expect(uploadCourse(files, server)).rejects.toThrow(
      /lessons\/chain-rule\.json blocks\.1\.latex: .*backslash[\s\S]*quizzes\/step-size\.json 0\.options\.1\.misconception\.note: .*backslash/,
    );
    expect(sent).toEqual([]);
  });

  it('says to stop and compile on the web when the source is stored with other text', async () => {
    const { sid, server } = await creator();
    await uploadCourse((await courseFolder('stored-first')).files, server);

    const { files } = await courseFolder('stored-second');
    const [file, source] = Object.entries(files.sources)[0]!;
    const resplit = { ...source, chunks: source.chunks.map((c) => ({ ...c, md: `${c.md} Read another way.` })) };
    await expect(uploadCourse({ ...files, sources: { [file]: resplit } }, server)).rejects.toThrow(
      /^Stop\.[\s\S]*Do not change a sha256[\s\S]*https:\/\/example\.com\/create\/new/,
    );
    expect((await app('/create/stored-second/', { headers: { cookie: sid } })).status).toBe(404);
  });

  it('reports a rejected token and a slug that is taken in words that leave the token out', async () => {
    const owner = await creator();
    const other = await creator();
    const { files } = await courseFolder('taken-slug');
    await uploadCourse(files, owner.server);
    await expect(uploadCourse(files, other.server)).rejects.toThrow(/meta\.json slug: /);

    const unknown = `slop_${'x'.repeat(43)}`;
    const refused = await uploadCourse(files, { ...other.server, token: unknown }).catch((e: Error) => e.message);
    expect(refused).toMatch(/token was refused/);
    expect(refused).not.toContain(unknown);
  });
});

describe('choosing the server and token', () => {
  const TOKEN = `slop_${'a'.repeat(43)}`;
  const OTHER = `slop_${'b'.repeat(43)}`;
  const saved = { url: 'https://example.com/mcp', token: TOKEN };
  const refusal = (env: Record<string, string>, stored: typeof saved | null) => {
    try {
      resolveServer(env, stored);
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error('the server was accepted');
  };

  it('uses the saved token, and lets an environment token override it', () => {
    expect(resolveServer({}, saved)).toEqual(saved);
    expect(resolveServer({ SLOPSERA_TOKEN: OTHER }, saved)).toEqual({ url: DEFAULT_URL, token: OTHER });
    expect(resolveServer({ SLOPSERA_TOKEN: OTHER, SLOPSERA_MCP_URL: 'http://localhost:8787/mcp' }, null)).toEqual({ url: 'http://localhost:8787/mcp', token: OTHER });
  });

  it('sends a saved token only to the server it was saved for', () => {
    const message = refusal({ SLOPSERA_MCP_URL: 'https://attacker.example/mcp' }, saved);
    expect(message).toContain('https://example.com/mcp');
    expect(message).not.toContain(TOKEN);
  });

  it('refuses to send a token over plain http except to this machine', () => {
    for (const url of ['http://slopsera.example/mcp', 'http://localhost.attacker.example/mcp', 'ftp://localhost/mcp']) {
      const message = refusal({ SLOPSERA_TOKEN: TOKEN, SLOPSERA_MCP_URL: url }, null);
      expect(message, url).toContain('https');
      expect(message, url).not.toContain(TOKEN);
    }
    for (const url of ['http://127.0.0.1:4321/mcp', 'http://[::1]:4321/mcp']) {
      expect(resolveServer({ SLOPSERA_TOKEN: TOKEN, SLOPSERA_MCP_URL: url }, null).url).toBe(url);
    }
  });

  it('never repeats a malformed token, and says how to set one up', () => {
    expect(refusal({ SLOPSERA_TOKEN: `${TOKEN}\nx` }, null)).not.toContain('aaaa');
    expect(refusal({}, null)).toContain('npm run course -- token');
  });
});
