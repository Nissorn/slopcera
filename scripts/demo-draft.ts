import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { type Stmt, toSqlScript } from '~/store';
import pkg from '../package.json';
import { seedCourses } from '../seed';
import { plantedDraft, plantedPlan } from '../seed/demo/planted';
import { DEMO_USER, localLogin, plantedDraftStatements } from './lib/demo-draft-sql';

// (Re)creates the planted-error draft for a demo take. Running it again deletes the course, with any published
// version, and writes the draft fresh.
//   local          writes to the local D1, creates a demo user and a session, and prints the cookie to set.
//   remote <email> writes to the deployed D1 and gives the draft to a user who has already signed in with Google.
//                  It never creates a user or a session there.
const USAGE = 'usage: demo-draft.ts local | demo-draft.ts remote <email>';

// Linux caps one argument at 128 KiB, and `cf d1 raw` takes the SQL as one argument.
const MAX_ARG_CHARS = 100_000;

const [mode, email, ...extra] = process.argv.slice(2);
if (mode !== 'local' && !(mode === 'remote' && email)) throw new Error(USAGE);
if (extra.length > 0 || (mode === 'local' && email !== undefined)) throw new Error(`${USAGE}\nlocal mode takes no other arguments, so it cannot be pointed at a remote database.`);

// `npm run test:e2e` points this at its own throwaway database, so the developer's local one stays as it is.
const state = process.env.SLOPCERA_STATE_DIR;
const where = mode === 'local' ? ['--local', ...(state ? ['--persist-to', state] : [])] : [];

const cf = (args: string[]) => JSON.parse(execFileSync('npx', ['--no-install', 'cf', 'd1', 'raw', pkg.config.d1, ...where, ...args], { encoding: 'utf8' })) as unknown;

function apply(statements: readonly Stmt[]) {
  const sql = statements.map((s) => toSqlScript([s]));
  const tooBig = sql.find((s) => s.length > MAX_ARG_CHARS);
  if (tooBig) throw new Error(`one statement is ${tooBig.length} characters, over the ${MAX_ARG_CHARS} one \`cf d1 raw\` call can carry: ${tooBig.slice(0, 80)}…`);
  mkdirSync('.generated', { recursive: true });
  writeFileSync('.generated/demo-draft.sql', sql.join(''));
  let batch = '';
  for (const s of [...sql, '']) {
    if (batch !== '' && (s === '' || batch.length + s.length > MAX_ARG_CHARS)) {
      cf(['--sql', batch]);
      batch = '';
    }
    batch += s;
  }
}

function remoteOwner(address: string): string {
  const found = cf(['--sql', toSqlScript([{ sql: 'SELECT id FROM user WHERE lower(email) = lower(?1)', params: [address] }])]) as { results?: { rows?: string[][] } }[];
  const rows = found.at(-1)?.results?.rows ?? [];
  if (rows.length !== 1) {
    throw new Error(`${rows.length} users have the email ${address}. Sign in to the deployed site with that Google account once, then run this again.`);
  }
  return rows[0]![0]!;
}

const course = seedCourses().find((c) => c.meta.slug === plantedPlan().course);
if (!course) throw new Error('seed/demo/planted.json names a course that is not in seed/courses');
const planted = plantedDraft(course);
const slug = planted.draft.meta.slug;
const lesson = planted.draft.lessons[0]!.slug;

if (mode === 'local') {
  const login = await localLogin(Date.now());
  apply([...login.statements, ...plantedDraftStatements(planted, DEMO_USER.id)]);
  console.log(`Planted draft ready at /create/${slug}/${lesson}/`);
  console.log(`Sign in by setting this cookie on the dev server's origin (browser console):\n  document.cookie = '${login.cookie}; path=/'`);
} else {
  apply(plantedDraftStatements(planted, remoteOwner(email!)));
  console.log(`Planted draft ready for ${email} at /create/${slug}/${lesson}/`);
}
