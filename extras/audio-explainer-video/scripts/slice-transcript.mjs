#!/usr/bin/env node
// Slice a sentence-level transcript into per-act text files using plan.json boundaries.
// Usage:
//   node slice-transcript.mjs <plan.json> <transcript_sentences.txt> <out-dir>
import fs from 'node:fs';
import path from 'node:path';

const ACT_ID_RE = /^[a-z0-9_-]+$/i;
const TRANSCRIPT_LINE_RE = /^\[\s*(\d+(?:\.\d+)?)\s*\]\s*(.*)$/;
const PAD_SEC = 1.0;

function fail(messages) {
  for (const msg of messages) console.error(`ERROR: ${msg}`);
  process.exit(1);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length < 3) {
    console.error('Usage: node slice-transcript.mjs <plan.json> <transcript_sentences.txt> <out-dir>');
    process.exit(1);
  }

  const [planArg, transcriptArg, outDirArg] = args;
  const planPath = path.resolve(planArg);
  const transcriptPath = path.resolve(transcriptArg);
  const outDir = path.resolve(outDirArg);

  let plan;
  try {
    plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  } catch (err) {
    fail([`Failed to read plan JSON (${planPath}): ${err.message}`]);
  }

  let rawTranscript;
  try {
    rawTranscript = fs.readFileSync(transcriptPath, 'utf8');
  } catch (err) {
    fail([`Failed to read transcript (${transcriptPath}): ${err.message}`]);
  }

  const errors = [];
  if (typeof plan.duration !== 'number' || !Number.isFinite(plan.duration) || plan.duration <= 0) {
    errors.push(`plan.duration must be a positive finite number (got ${JSON.stringify(plan.duration)})`);
  }
  if (!Array.isArray(plan.acts) || plan.acts.length === 0) {
    errors.push('plan.acts must be a non-empty array');
  } else {
    const seenIds = new Set();
    for (let i = 0; i < plan.acts.length; i++) {
      const act = plan.acts[i];
      const label = `acts[${i}]`;
      if (!act || typeof act !== 'object') {
        errors.push(`${label} must be an object`);
        continue;
      }
      if (typeof act.id !== 'string' || !ACT_ID_RE.test(act.id)) {
        errors.push(`${label}.id must match /^[a-z0-9_-]+$/i (got ${JSON.stringify(act.id)})`);
      } else if (seenIds.has(act.id)) {
        errors.push(`${label}.id "${act.id}" is duplicated`);
      } else {
        seenIds.add(act.id);
      }

      const validStart = typeof act.start === 'number' && Number.isFinite(act.start);
      const validEnd = typeof act.end === 'number' && Number.isFinite(act.end);
      if (!validStart || !validEnd) {
        errors.push(`${label} must have finite numeric start and end`);
        continue;
      }
      if (act.end <= act.start) {
        errors.push(`${label} (${act.id}) end (${act.end}) must be greater than start (${act.start})`);
      }
      if (i === 0 && Math.abs(act.start - 0) > 0.05) {
        errors.push(`${label} (${act.id}) start (${act.start}) must be within 0.05s of 0`);
      }
      if (i > 0) {
        const prev = plan.acts[i - 1];
        if (prev && typeof prev.end === 'number' && Number.isFinite(prev.end)) {
          const gap = act.start - prev.end;
          if (Math.abs(gap) > 0.1) {
            errors.push(`${label} (${act.id}) start (${act.start}) does not match ${prev.id}.end (${prev.end}) within 0.1s (delta ${gap.toFixed(3)}s)`);
          }
        }
      }
    }

    const last = plan.acts.at(-1);
    if (
      last &&
      typeof last.end === 'number' &&
      Number.isFinite(last.end) &&
      typeof plan.duration === 'number' &&
      Number.isFinite(plan.duration) &&
      Math.abs(last.end - plan.duration) > 0.6
    ) {
      const delta = last.end - plan.duration;
      errors.push(`last act (${last.id}) end (${last.end}) does not match plan.duration (${plan.duration}) within 0.6s (delta ${delta.toFixed(3)}s)`);
    }
  }

  if (errors.length > 0) fail(errors);

  const entries = [];
  const rawLines = rawTranscript.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;
    const match = line.match(TRANSCRIPT_LINE_RE);
    if (!match) {
      console.warn(`WARN: skipping unparseable transcript line ${i + 1}: ${line}`);
      continue;
    }
    entries.push({ t: Number(match[1]), line });
  }

  fs.mkdirSync(outDir, { recursive: true });

  const rows = [];
  for (const act of plan.acts) {
    const header = `# ${act.id}: ${act.title || ''} [${act.start}s .. ${act.end}s]`;
    const matched = entries.filter((e) => e.t >= act.start - PAD_SEC && e.t <= act.end + PAD_SEC).map((e) => e.line);
    const content = [header, ...matched].join('\n') + '\n';
    const outPath = path.join(outDir, `${act.id}.txt`);
    fs.writeFileSync(outPath, content, 'utf8');
    const bytes = Buffer.byteLength(content, 'utf8');
    rows.push({ file: outPath, lines: matched.length + 1, kb: (bytes / 1024).toFixed(2) });
  }

  const fileWidth = Math.max('Slice File'.length, ...rows.map((r) => r.file.length));
  const lineWidth = Math.max('Lines'.length, ...rows.map((r) => String(r.lines).length));
  const sizeWidth = Math.max('Size (KB)'.length, ...rows.map((r) => r.kb.length));

  console.log(`${'Slice File'.padEnd(fileWidth)}  ${'Lines'.padStart(lineWidth)}  ${'Size (KB)'.padStart(sizeWidth)}`);
  console.log(`${'-'.repeat(fileWidth)}  ${'-'.repeat(lineWidth)}  ${'-'.repeat(sizeWidth)}`);
  for (const r of rows) {
    console.log(`${r.file.padEnd(fileWidth)}  ${String(r.lines).padStart(lineWidth)}  ${r.kb.padStart(sizeWidth)}`);
  }
}

main();
