#!/usr/bin/env node
// Checks a storyboard before it is rendered: its structure, its math, and the drawn layout in Chromium.
// Usage: validate.mjs <storyboard.json>
import fs from 'node:fs';
import path from 'node:path';
import { withStage } from './lib/browser.mjs';
import { mathProblem } from './lib/narration.mjs';

function structureErrors(sb, dir) {
  const errors = [];
  if (!(sb.duration > 0)) errors.push('duration must be a positive number');
  if (!sb.audioPath || !fs.existsSync(path.resolve(dir, sb.audioPath))) errors.push(`audio file not found: ${sb.audioPath}`);
  let cueEnd = 0;
  (sb.subtitles ?? []).forEach((c, i) => {
    if (!(c.start >= cueEnd - 0.001 && c.end > c.start) || !c.text) errors.push(`subtitles[${i}]: bad times or empty text`);
    cueEnd = c.end;
  });

  if (!Array.isArray(sb.scenes) || sb.scenes.length === 0) return [...errors, 'scenes must be a non-empty array'];
  let end = 0;
  sb.scenes.forEach((sc, i) => {
    const tag = `scene[${i}]`;
    if (Math.abs(sc.s - end) > 0.05) errors.push(`${tag}: starts at ${sc.s}, expected ${end}`);
    end = sc.e;
    const length = sc.e - sc.s;
    if (!(length >= 3 - 0.001 && length <= 60)) errors.push(`${tag}: length ${length.toFixed(2)}s is outside 3 to 60 s`);
    if (!sc.title) errors.push(`${tag}: missing title`);
    if (sc.type === 'title') return;
    if (sc.type !== 'card') return errors.push(`${tag}: unknown type "${sc.type}"`);
    if (!sc.items?.length) return errors.push(`${tag}: a card needs items`);
    if (sc.steps?.length !== sc.items.length) errors.push(`${tag}: needs one step for each item`);
    (sc.steps ?? []).forEach((step, j) => {
      if (!(step >= sc.s && step < sc.e && step >= (sc.steps[j - 1] ?? 0))) errors.push(`${tag}.steps[${j}]: ${step} is out of order or outside the scene`);
    });
    for (const item of sc.items) {
      const formulas = item.equation !== undefined ? [item.equation] : (item.runs ?? []).filter((r) => r.math).map((r) => r.s);
      for (const latex of formulas) {
        const problem = mathProblem(latex);
        if (problem) errors.push(`${tag}, line ${item.id}: cannot draw "${latex}": ${problem}`);
      }
    }
  });
  if (Math.abs(end - sb.duration) > 0.05) errors.push(`the last scene ends at ${end}, but duration is ${sb.duration}`);
  return errors;
}

async function layoutCheck(sb) {
  const times = [
    ...sb.scenes.flatMap((sc) => [...(sc.steps ?? []).map((s) => Math.min(s + 1, sc.e - 0.05)), sc.e - 0.1]),
    ...(sb.subtitles ?? []).map((c) => (c.start + c.end) / 2),
  ];
  const errors = new Set();
  const warnings = new Set();
  await withStage(sb, { query: '?probe=1' }, async (page) => {
    for (const t of times) {
      const r = await page.evaluate((at) => window.probeAt(at), t);
      const at = `at ${t.toFixed(1)}s`;
      r.issues.forEach((m) => errors.add(m));
      r.overlaps.forEach((o) => errors.add(`${at}: "${o.a}" overlaps "${o.b}"`));
      r.clipped.forEach((c) => errors.add(`${at}: "${c.text}" runs off the screen`));
      r.overflow.forEach((c) => errors.add(`${at}: "${c.text}" leaves its card by ${c.by}px`));
      r.subtitleOverlap.forEach((c) => errors.add(`${at}: "${c.text}" runs into the subtitles`));
      r.tiny.forEach((c) => warnings.add(`"${c.text}" is drawn at ${c.px}px`));
    }
  });
  return { errors: [...errors], warnings: [...warnings] };
}

const file = process.argv[2];
if (!file) {
  console.error('Usage: validate.mjs <storyboard.json>');
  process.exit(2);
}
const sb = JSON.parse(fs.readFileSync(file, 'utf8'));
let errors = structureErrors(sb, path.dirname(path.resolve(file)));
let warnings = [];
if (errors.length === 0) ({ errors, warnings } = await layoutCheck(sb));
for (const w of warnings.slice(0, 20)) console.log(`  WARN: ${w}`);
if (errors.length) {
  console.log(`FAIL (${errors.length} errors):`);
  for (const e of errors) console.log(`  ERR: ${e}`);
  process.exit(1);
}
console.log(`PASS: ${sb.scenes.length} scenes, ${sb.duration}s, ${warnings.length} warnings`);
