import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { E2E } from './env';

const ROOT = resolve(import.meta.dirname, '../..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { config: { d1: string } };

const run = (args: string[], env: NodeJS.ProcessEnv = process.env) => execFileSync('npx', ['--no-install', ...args], { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const cfD1 = (...args: string[]) => run(['cf', 'd1', ...args, '--local', '--persist-to', E2E.stateDir]);

/** A new local database in its own folder: the migrations, the seeded courses, and the planted draft with a demo session. */
function resetDatabase(): string {
  rmSync(E2E.stateDir, { recursive: true, force: true });
  mkdirSync(E2E.stateDir, { recursive: true });
  const env = { ...process.env, SLOPCERA_STATE_DIR: E2E.stateDir };
  run(['vite-node', '-c', 'scripts/vite.config.ts', 'scripts/seed-sql.ts'], env);
  cfD1('migrations', 'apply', pkg.config.d1);
  const seedDir = join(ROOT, '.generated/seed');
  for (const file of readdirSync(seedDir).filter((f) => f.endsWith('.sql')).sort()) {
    cfD1('raw', pkg.config.d1, '--sql', readFileSync(join(seedDir, file), 'utf8'));
  }
  const drafted = run(['vite-node', '-c', 'scripts/vite.config.ts', 'scripts/demo-draft.ts', 'local'], env);
  const cookie = /document\.cookie = '(sid=[^;']+)/.exec(drafted)?.[1];
  if (!cookie) throw new Error(`demo-draft printed no session cookie:\n${drafted}`);
  return cookie;
}

async function waitFor(url: string, server: ChildProcess, log: () => string) {
  for (let i = 0; i < 240; i++) {
    if (server.exitCode !== null) throw new Error(`the Worker exited with ${server.exitCode}:\n${log()}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`the Worker did not answer at ${url} within 2 minutes:\n${log()}`);
}

export default async function globalSetup() {
  process.env.E2E_SESSION = resetDatabase();

  // The build was made in mode `demo`, so the Worker reads `.dev.vars.demo`, with empty provider keys, and not the developer's `.dev.vars`.
  const log = createWriteStream(E2E.workerLog);
  const output: string[] = [];
  const worker = spawn('npx', ['--no-install', 'astro', 'preview', '--ignore-lock', '--host', '127.0.0.1', '--port', String(E2E.port)], {
    cwd: ROOT,
    detached: true,
    env: { ...process.env, SLOPCERA_STATE_DIR: E2E.stateDir },
  });
  for (const stream of [worker.stdout!, worker.stderr!]) {
    stream.on('data', (d: Buffer) => {
      output.push(String(d));
      log.write(d);
    });
  }
  await waitFor(`${E2E.baseURL}/`, worker, () => output.join(''));

  return async () => {
    if (worker.pid) process.kill(-worker.pid, 'SIGTERM');
    log.end();
  };
}
