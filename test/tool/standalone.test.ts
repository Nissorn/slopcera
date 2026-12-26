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
