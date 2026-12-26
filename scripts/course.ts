import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { COURSE_COMMAND } from './lib/course-command';
import type { CourseFiles } from './lib/course-files';
import { checkedCourse, slopCheck, updateLesson, uploadCourse } from './lib/course-mcp';
import { type Pdfjs, sourceView, splitPdf } from './lib/course-split';
import { DEFAULT_URL, type Saved, checkServer, resolveServer } from './lib/course-token';

async function loadPdfjs(): Promise<Pdfjs> {
  // Without the optional canvas package, pdf.js warns about drawing features that text extraction never uses.
  const warn = console.warn;
  console.warn = () => {};
  try {
    const [{ getDocument, OPS }, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      // @ts-expect-error pdfjs-dist ships no types for its worker module
      import('pdfjs-dist/legacy/build/pdf.worker.mjs'),
    ]);
    // With the worker module already loaded, pdf.js runs it on the main thread instead of importing it by path, which a single-file build cannot do.
    Object.assign(globalThis, { pdfjsWorker: worker });
    return { getDocument, OPS };
  } finally {
    console.warn = warn;
  }
}

const USAGE = `usage: ${COURSE_COMMAND} <command>
  help                             show this
  token [--server <mcp url>]       save your token (run it yourself, in your own terminal)
  split <folder> <file.pdf> --license <text> [--source-url <url>] [--title <title>]
  upload <folder>                  create or replace the whole draft
  export <folder>                  write course.json for "Import a course" (needs no token)
  update <folder> <lesson>         replace one lesson's blocks and quiz
  check <folder> <lesson>          run the slop check on one lesson`;

const TOKEN_FILE = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'slopsera', 'token.json');

// npm runs a script from the repository root; paths are meant from where the command was typed.
const fromCaller = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
  }
}

function jsonIn(folder: string, name: (file: string) => string): Record<string, unknown> {
  if (!existsSync(folder)) return {};
  return Object.fromEntries(readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => [name(f), readJson(join(folder, f))]));
}

const slugOf = (file: string) => basename(file, '.json');

function readCourse(folder: string): CourseFiles {
  return {
    meta: readJson(join(folder, 'meta.json')),
    sources: jsonIn(join(folder, 'sources'), (f) => f),
    lessons: jsonIn(join(folder, 'lessons'), slugOf),
    quizzes: jsonIn(join(folder, 'quizzes'), slugOf),
  };
}

const server = () => resolveServer(process.env, existsSync(TOKEN_FILE) ? (readJson(TOKEN_FILE) as Saved) : null);

/** Reads one line from the terminal without showing it. */
function readHidden(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) throw new Error('Run this yourself in a terminal. It does not read a token from a pipe or an argument.');
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  return new Promise((done, fail) => {
    let typed = '';
    const end = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stderr.write('\n');
    };
    const onData = (chunk: string) => {
      // A terminal in bracketed paste mode wraps a paste in these markers.
      for (const c of chunk.replace(/\x1b\[20[01]~/g, '')) {
        if (c === '\r' || c === '\n') return end(), done(typed.trim());
        if (c === '\x03' || c === '\x04') return end(), fail(new Error('Cancelled.'));
        typed = c === '\x7f' || c === '\b' ? typed.slice(0, -1) : typed + c;
      }
    };
    stdin.on('data', onData);
    stdin.resume();
  });
}

async function saveToken(url: string): Promise<string> {
  const token = await readHidden(`Token from ${new URL('/account#tokens', url).href} (hidden): `);
  const saved = checkServer({ url, token });
  mkdirSync(join(TOKEN_FILE, '..'), { recursive: true, mode: 0o700 });
  writeFileSync(TOKEN_FILE, JSON.stringify(saved), { mode: 0o600 });
  // The mode above applies only to a new file.
  chmodSync(TOKEN_FILE, 0o600);
  return `Saved for ${saved.url} in ${TOKEN_FILE}`;
}

async function split(folder: string, pdf: string, flags: { license?: string; 'source-url'?: string; title?: string }) {
  if (!flags.license) throw new Error('Give the source\u2019s license with --license. Ask the creator; do not guess it.');
  const { source, warnings } = await splitPdf(await loadPdfjs(), new Uint8Array(readFileSync(pdf)), {
    fileName: basename(pdf),
    title: flags.title,
    url: flags['source-url'] ?? null,
    license: flags.license,
  });
  const out = join(folder, 'sources', source.id);
  mkdirSync(join(folder, 'sources'), { recursive: true });
  writeFileSync(`${out}.json`, `${JSON.stringify(source, null, 2)}\n`);
  writeFileSync(`${out}.md`, sourceView(source));
  return {
    title: source.title,
    read: `${out}.md`,
    pages: source.pageCount,
    chunks: source.chunks.length,
    warnings: [...warnings, 'This is plain text from the PDF. Equations can be garbled; check the math against the PDF.'],
  };
}

/** The route for a creator who cannot give this machine a token: they import the file on the website. */
function exportCourse(folder: string) {
  const file = join(folder, 'course.json');
  writeFileSync(file, JSON.stringify(checkedCourse(readCourse(folder))));
  return { file };
}

async function run(args: string[]): Promise<unknown> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { server: { type: 'string' }, license: { type: 'string' }, 'source-url': { type: 'string' }, title: { type: 'string' } },
  });
  const [command, folder, target] = positionals;
  if (command === 'help') return USAGE;
  if (command === 'token') return saveToken(values.server ?? DEFAULT_URL);
  if (folder && command === 'export') return exportCourse(fromCaller(folder));
  if (folder && command === 'upload') return uploadCourse(readCourse(fromCaller(folder)), server());
  if (folder && target) {
    if (command === 'split') return split(fromCaller(folder), fromCaller(target), values);
    if (command === 'update') return updateLesson(readCourse(fromCaller(folder)), target, server());
    if (command === 'check') return slopCheck(readCourse(fromCaller(folder)), target, server());
  }
  throw new Error(USAGE);
}

try {
  const out = await run(process.argv.slice(2));
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 2));
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
