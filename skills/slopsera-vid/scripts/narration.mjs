#!/usr/bin/env node
// Reads one published lesson over MCP and writes the narration script for the creator to edit.
// Usage: narration.mjs <course> <lesson> <folder> [--site <url>] [--force]
// The site is --site, else the address in ../site.txt (written when the skill is installed from a Slopsera site), else the default.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { narrationFrom } from './lib/narration.mjs';

const DEFAULT_SITE = 'https://slopcera.nskrvyt.workers.dev';

function installedSite() {
  try {
    return fs.readFileSync(fileURLToPath(new URL('../site.txt', import.meta.url)), 'utf8').trim() || DEFAULT_SITE;
  } catch {
    return DEFAULT_SITE;
  }
}

async function getLesson(site, course, lesson) {
  const res = await fetch(new URL('/mcp', site), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_lesson', arguments: { course, lesson } } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${site}/mcp answered ${res.status}`);
  const text = await res.text();
  const data = text.split('\n').filter((l) => l.startsWith('data:')).at(-1);
  const body = JSON.parse(data ? data.slice(5) : text);
  if (body.error) throw new Error(body.error.message);
  if (body.result.isError) throw new Error(body.result.content[0].text);
  return body.result.structuredContent;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { site: { type: 'string', default: installedSite() }, force: { type: 'boolean', default: false } },
});
const [course, lesson, folder] = positionals;
if (!course || !lesson || !folder) {
  console.error('Usage: narration.mjs <course> <lesson> <folder> [--site <url>] [--force]');
  process.exit(2);
}
const file = path.resolve(folder, 'narration.json');
if (!values.force && fs.existsSync(file)) {
  console.error(`${file} exists and may hold your edits. Pass --force to replace it.`);
  process.exit(1);
}

const published = await getLesson(values.site, course, lesson);
const narration = narrationFrom(published);
fs.mkdirSync(path.dirname(file), { recursive: true });
// voice.mjs checks the screen text of narration.json against this copy.
fs.writeFileSync(path.join(path.dirname(file), 'lesson.json'), `${JSON.stringify(published, null, 2)}\n`);
fs.writeFileSync(file, `${JSON.stringify(narration, null, 2)}\n`);
console.log(`${narration.lines.length} lines -> ${file}`);
for (const { text, why } of narration.leftOut) console.log(`  left out (${why}): ${text.replace(/\s+/g, ' ')}`);
const unread = narration.lines.filter((l) => l.say.includes('$'));
if (unread.length) console.log(`Write the spoken words for: ${unread.map((l) => l.id).join(', ')}`);
if (narration.lines.length === 0) process.exit(1);
