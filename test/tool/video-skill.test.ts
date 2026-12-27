import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);
const ARCHIVE = 'public/agent/slopsera-vid.tar.gz';

let dir: string;
let skill: string;
let site: Server;
let asked: string[] = [];

const lesson = {
  course: 'c',
  version: 1,
  slug: 'l',
  title: 'A lesson',
  blocks: [{ id: 'p', kind: 'prose', sentences: [{ claimId: 'p#s0', text: 'Gradient descent walks downhill.', status: 'supported', cites: [], reason: null }] }],
};

beforeAll(async () => {
  if (!existsSync(ARCHIVE)) throw new Error(`${ARCHIVE} is missing. Run npm run build:agent first.`);
  // A folder outside the repository, so nothing here can borrow the repository's node_modules.
  dir = mkdtempSync(join(tmpdir(), 'slopsera-vid-'));
  await run('tar', ['-xzf', join(process.cwd(), ARCHIVE), '-C', dir]);
  skill = join(dir, 'slopsera-vid');

  site = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent: lesson, content: [] } }));
  });
  await new Promise<void>((done) => site.listen(0, '127.0.0.1', done));
});
afterAll(() => {
  site.close();
  rmSync(dir, { recursive: true, force: true });
});

const node = (...args: string[]) => run(process.execPath, args, { cwd: skill });
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** One second of silence as a WAV file. */
function second() {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + 48_000, 4);
  header.write('WAVEfmt ', 8);
  [16, 1 | (1 << 16), 24_000, 48_000, 2 | (16 << 16)].forEach((n, i) => header.writeUInt32LE(n, 16 + i * 4));
  header.write('data', 36);
  header.writeUInt32LE(48_000, 40);
  return Buffer.concat([header, Buffer.alloc(48_000)]);
}

const failure = (p: Promise<unknown>) => p.then(() => null, (e: { code: number; stdout: string; stderr: string }) => e);

describe('the lesson video skill, unpacked from the archive the site serves', () => {
  it('holds the skill and its lockfile and no installed packages', () => {
    expect(readdirSync(skill).sort()).toEqual(['SKILL.md', 'package-lock.json', 'package.json', 'scripts']);
  });

  it('reads the lesson from the site named in site.txt, with no flag', async () => {
    writeFileSync(join(skill, 'site.txt'), `http://127.0.0.1:${(site.address() as AddressInfo).port}\n`);
    const { stdout } = await node('scripts/narration.mjs', 'c', 'l', join(dir, 'video'));
    expect(asked).toEqual(['POST /mcp']);
    expect(stdout).toContain('1 lines');
    expect(JSON.parse(readFileSync(join(dir, 'video/narration.json'), 'utf8')).lines[0].sentence).toBe('Gradient descent walks downhill.');
  });

  it('runs its doctor and its validator after npm ci, with every import found inside the folder', async () => {
    await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: skill });
    // The checks for Apple Silicon and ffmpeg fail on this machine, so the doctor exits 1. It must still reach the end.
    const doctor = await failure(node('scripts/doctor.mjs'));
    expect(doctor?.stdout).toMatch(/^ok +playwright-core$/m);

    const validate = await failure(node('scripts/validate.mjs', join(dir, 'missing.json')));
    expect(validate).not.toBeNull();
    expect(`${validate!.stdout}${validate!.stderr}`).not.toMatch(/Cannot find (module|package)|ERR_MODULE_NOT_FOUND/);
  });

  it.skipIf(!hasFfmpeg)('voices a script through a speech API with the key from .env, and sends only edited lines again', async () => {
    const sent: { url?: string; key?: string; text: string }[] = [];
    const speech = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        sent.push({ url: req.url, key: req.headers.authorization, text: JSON.parse(body).input });
        res.end(second());
      });
    });
    await new Promise<void>((done) => speech.listen(0, '127.0.0.1', done));
    try {
      const video = join(dir, 'video');
      writeFileSync(join(skill, '.env'), `TTS_PROVIDER=openai\nTTS_API_KEY=k1\nTTS_BASE_URL=http://127.0.0.1:${(speech.address() as AddressInfo).port}\n`);
      await node('scripts/voice.mjs', video, '--tts');
      expect(sent).toEqual([{ url: '/audio/speech', key: 'Bearer k1', text: 'Gradient descent walks downhill.' }]);
      expect(existsSync(join(video, 'narration.wav'))).toBe(true);

      await node('scripts/voice.mjs', video, '--tts');
      expect(sent).toHaveLength(1);

      const script = JSON.parse(readFileSync(join(video, 'narration.json'), 'utf8'));
      script.lines[0].say = 'It steps downhill.';
      writeFileSync(join(video, 'narration.json'), JSON.stringify(script));
      await node('scripts/voice.mjs', video, '--tts');
      expect(sent.map((s) => s.text)).toEqual(['Gradient descent walks downhill.', 'It steps downhill.']);
    } finally {
      speech.close();
      rmSync(join(skill, '.env'), { force: true });
    }
  });
});
