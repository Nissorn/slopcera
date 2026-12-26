import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const BUILT = 'public/agent/course.mjs';
const clean = (name: string) => join('test/fixtures/pdfs', name);

let dir: string;

beforeAll(() => {
  if (!existsSync(BUILT)) throw new Error(`${BUILT} is missing. Run npm run build:agent first.`);
  // An empty folder outside the repository: nothing here can resolve a package from node_modules.
  dir = mkdtempSync(join(tmpdir(), 'slopsera-tool-'));
  copyFileSync(BUILT, join(dir, 'course.mjs'));
  copyFileSync(clean('clean.pdf'), join(dir, 'clean.pdf'));
  copyFileSync(clean('hidden.pdf'), join(dir, 'hidden.pdf'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const tool = (...args: string[]) => run(process.execPath, ['course.mjs', ...args], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } });

describe('the built course tool, run alone with Node', () => {
  it('splits a PDF into source passages with no node_modules and no output on stderr', async () => {
    const { stdout, stderr } = await tool('split', 'course', 'clean.pdf', '--license', 'CC-BY-4.0');
    const out = JSON.parse(stdout) as { title: string; pages: number; chunks: number; warnings: string[] };
    expect(out).toMatchObject({ title: 'Gradient descent notes', pages: 2, chunks: 2 });
    expect(stderr).toBe('');

    const files = readdirSync(join(dir, 'course/sources'));
    expect(files.filter((f) => f.endsWith('.json'))).toHaveLength(1);
    const reading = readFileSync(join(dir, 'course/sources', files.find((f) => f.endsWith('.md'))!), 'utf8');
    expect(reading).toContain('Backpropagation applies the chain rule layer by layer.');
  });

  it('warns about hidden text and instructions aimed at an AI', async () => {
    const { stdout } = await tool('split', 'course', 'hidden.pdf', '--license', 'CC-BY-4.0');
    const { warnings } = JSON.parse(stdout) as { warnings: string[] };
    expect(warnings).toEqual(expect.arrayContaining(['Page 1 has invisible text', 'Page 1 has text that looks like instructions to an AI']));
  });

  it('writes one course file for the website to import, with no token', async () => {
    await tool('split', 'byfile', 'clean.pdf', '--license', 'CC-BY-4.0');
    const name = readdirSync(join(dir, 'byfile/sources')).find((f) => f.endsWith('.json'))!;
    const id = (JSON.parse(readFileSync(join(dir, 'byfile/sources', name), 'utf8')) as { chunks: { id: string }[] }).chunks[0]!.id;
    const option = (o: string, note: string | null) => ({ id: o, text: `Choice ${o}`, misconception: note ? { note, block: 'idea' } : null });
    const write = (file: string, value: unknown) => {
      mkdirSync(join(dir, 'byfile', file, '..'), { recursive: true });
      writeFileSync(join(dir, 'byfile', file), JSON.stringify(value));
    };
    write('meta.json', { slug: 'by-file', title: 'By file', summary: 'One lesson.', tags: ['ml'], targetBackground: 'cs', lessons: ['one'] });
    write('lessons/one.json', { title: 'One', allowedCites: [id], blocks: [{ id: 'idea', kind: 'prose', cites: [id], md: 'Backpropagation applies the chain rule.' }] });
    write('quizzes/one.json', [{ id: 'q', stem: 'Which?', options: [option('A', null), option('B', 'No.'), option('C', 'No.'), option('D', 'No.')], correct: 'A', explanation: 'So.', cites: [id] }]);

    const { stdout } = await tool('export', 'byfile');
    const { file } = JSON.parse(stdout) as { file: string };
    const course = JSON.parse(readFileSync(file, 'utf8')) as { meta: { slug: string }; lessons: unknown[]; sources: unknown[] };
    expect([course.meta.slug, course.lessons.length, course.sources.length]).toEqual(['by-file', 1, 1]);
  });

  it('prints its usage, and tells a person without a token to run the standalone command', async () => {
    const { stdout } = await tool('help');
    expect(stdout).toMatch(/^usage: node /);
    expect(stdout).not.toContain('npm');

    mkdirSync(join(dir, 'empty'));
    writeFileSync(join(dir, 'empty/meta.json'), '{}');
    const failed = await tool('upload', 'empty').catch((e: { stderr: string }) => e.stderr);
    expect(failed).toContain('token');
    expect(failed).not.toContain('npm');
  });
});
