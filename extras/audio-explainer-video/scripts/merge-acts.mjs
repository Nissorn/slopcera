#!/usr/bin/env node
// Merge per-act scene JSON files into a single storyboard.json using plan.json.
// Usage:
//   node merge-acts.mjs <plan.json> <acts-dir> <out-storyboard.json> [--segments <segments.json>]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ACT_ID_RE = /^[a-z0-9_-]+$/i;
const SNAP_TOL = 0.05;
const WARN_TOL = 0.1;

function parseArgs(argv) {
  const positional = [];
  let segmentsPath = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--segments') {
      if (i + 1 >= argv.length) {
        return { error: '--segments requires a path argument' };
      }
      segmentsPath = argv[++i];
    } else if (arg.startsWith('--segments=')) {
      segmentsPath = arg.slice('--segments='.length);
      if (!segmentsPath) return { error: '--segments requires a non-empty path argument' };
    } else if (arg.startsWith('-')) {
      return { error: `Unknown flag: ${arg}` };
    } else {
      positional.push(arg);
    }
  }

  if (positional.length < 3) {
    return {
      error: 'Usage: node merge-acts.mjs <plan.json> <acts-dir> <out-storyboard.json> [--segments <segments.json>]',
    };
  }

  return {
    planPath: path.resolve(positional[0]),
    actsDir: path.resolve(positional[1]),
    outPath: path.resolve(positional[2]),
    segmentsPath: segmentsPath ? path.resolve(segmentsPath) : null,
  };
}

function checkSeam(label, actual, expected, errors, warnings, snapFn) {
  const delta = actual - expected;
  const abs = Math.abs(delta);
  if (abs === 0) return;
  if (abs <= SNAP_TOL) {
    snapFn(expected);
  } else if (abs <= WARN_TOL) {
    warnings.push(`${label}: ${actual} vs expected ${expected} (delta ${delta.toFixed(3)}s, within ${WARN_TOL}s)`);
  } else {
    errors.push(`${label}: ${actual} vs expected ${expected} (delta ${delta.toFixed(3)}s exceeds ${WARN_TOL}s)`);
  }
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(parsed.error);
    process.exit(1);
  }

  const { planPath, actsDir, outPath, segmentsPath } = parsed;

  let plan;
  try {
    plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  } catch (err) {
    console.error(`ERROR: Failed to read plan JSON (${planPath}): ${err.message}`);
    process.exit(1);
  }

  const errors = [];
  const warnings = [];

  if (!Array.isArray(plan.acts) || plan.acts.length === 0) {
    errors.push('plan.acts must be a non-empty array');
  }

  const seenIds = new Set();
  const mergedScenes = [];
  let prevAct = null;

  for (let ai = 0; ai < (Array.isArray(plan.acts) ? plan.acts.length : 0); ai++) {
    const act = plan.acts[ai];
    if (!act || typeof act !== 'object') {
      errors.push(`acts[${ai}] must be an object`);
      continue;
    }
    if (typeof act.id !== 'string' || !ACT_ID_RE.test(act.id)) {
      errors.push(`acts[${ai}].id must match /^[a-z0-9_-]+$/i (got ${JSON.stringify(act.id)})`);
      continue;
    }
    if (seenIds.has(act.id)) {
      errors.push(`Duplicate act id "${act.id}"`);
      continue;
    }
    seenIds.add(act.id);

    if (typeof act.start !== 'number' || !Number.isFinite(act.start) || typeof act.end !== 'number' || !Number.isFinite(act.end) || act.end <= act.start) {
      errors.push(`act "${act.id}" must have finite numeric start/end with end > start`);
      continue;
    }

    if (prevAct) {
      checkSeam(
        `act boundary ${prevAct.id}.end -> ${act.id}.start`,
        act.start,
        prevAct.end,
        errors,
        warnings,
        () => {},
      );
    }

    const actFile = path.join(actsDir, `${act.id}.json`);
    if (!fs.existsSync(actFile)) {
      errors.push(`Missing act file: ${actFile}`);
      prevAct = act;
      continue;
    }

    let rawData;
    try {
      rawData = JSON.parse(fs.readFileSync(actFile, 'utf8'));
    } catch (err) {
      errors.push(`Failed to parse act JSON (${actFile}): ${err.message}`);
      prevAct = act;
      continue;
    }

    const rawScenes = Array.isArray(rawData)
      ? rawData
      : rawData && typeof rawData === 'object' && Array.isArray(rawData.scenes)
        ? rawData.scenes
        : null;

    if (!rawScenes) {
      errors.push(`Act file ${actFile} must contain a JSON array or { scenes: [...] }`);
      prevAct = act;
      continue;
    }
    if (rawScenes.length === 0) {
      errors.push(`Act file ${actFile} must contain at least 1 scene`);
      prevAct = act;
      continue;
    }

    const actScenes = [];
    for (let si = 0; si < rawScenes.length; si++) {
      const raw = rawScenes[si];
      const label = `${act.id}.scenes[${si}]`;
      if (!raw || typeof raw !== 'object') {
        errors.push(`${label} must be an object`);
        continue;
      }

      const sc = { ...raw };
      if (typeof sc.s !== 'number' || !Number.isFinite(sc.s) || typeof sc.e !== 'number' || !Number.isFinite(sc.e)) {
        errors.push(`${label} must have finite numeric s and e`);
        continue;
      }
      if (sc.e <= sc.s) {
        errors.push(`${label} e (${sc.e}) must be greater than s (${sc.s})`);
        continue;
      }

      if (actScenes.length === 0) {
        checkSeam(`${label}.s vs ${act.id}.start`, sc.s, act.start, errors, warnings, (v) => { sc.s = v; });
      } else {
        const prev = actScenes[actScenes.length - 1];
        checkSeam(`${label}.s vs prev.e`, sc.s, prev.e, errors, warnings, (v) => { sc.s = v; });
      }

      if (si === rawScenes.length - 1) {
        checkSeam(`${label}.e vs ${act.id}.end`, sc.e, act.end, errors, warnings, (v) => { sc.e = v; });
      }

      if (sc.e <= sc.s) {
        errors.push(`${label} after seam snapping has e (${sc.e}) <= s (${sc.s})`);
        continue;
      }

      const fallbackChapter = act.chapter || act.title;
      if (!sc.chapter && fallbackChapter) {
        sc.chapter = fallbackChapter;
      }
      if (plan.defaultTheme && !sc.theme && !sc.stylePreset && !sc.act) {
        sc.theme = plan.defaultTheme;
      }

      actScenes.push(sc);
    }

    mergedScenes.push(...actScenes);
    prevAct = act;
  }

  // Global variety budget checks
  const maxSharePerType = plan.varietyBudget?.maxSharePerType ?? 0.30;
  const maxConsecutive = plan.varietyBudget?.maxConsecutive ?? 2;
  const typeCounts = new Map();

  for (const sc of mergedScenes) {
    const t = sc.type || 'unknown';
    typeCounts.set(t, (typeCounts.get(t) || 0) + 1);
  }

  if (mergedScenes.length >= 6) {
    for (const [type, count] of typeCounts.entries()) {
      if (type === 'custom') continue;
      const share = count / mergedScenes.length;
      if (share > maxSharePerType) {
        warnings.push(
          `Variety budget: archetype "${type}" is ${(share * 100).toFixed(1)}% (${count}/${mergedScenes.length}), exceeding maxSharePerType ${(maxSharePerType * 100).toFixed(1)}%`,
        );
      }
    }
  }

  let runType = null;
  let runCount = 0;
  let runStart = null;
  let runEnd = null;
  const flushRun = () => {
    if (runType && runType !== 'custom' && runCount > maxConsecutive) {
      warnings.push(
        `Variety budget: archetype "${runType}" repeats ${runCount} times consecutively (${runStart}s..${runEnd}s), exceeding maxConsecutive ${maxConsecutive}`,
      );
    }
  };
  for (const sc of mergedScenes) {
    const t = sc.type || 'unknown';
    if (t === runType) {
      runCount++;
      runEnd = sc.e;
    } else {
      flushRun();
      runType = t;
      runCount = 1;
      runStart = sc.s;
      runEnd = sc.e;
    }
  }
  flushRun();

  // Custom hero beat coverage checks
  if (Array.isArray(plan.customBeats)) {
    const outDir = path.dirname(outPath);
    const planDir = path.dirname(planPath);
    for (const beat of plan.customBeats) {
      if (!beat || !beat.module) continue;
      const mod = beat.module;
      const covered = mergedScenes.some((sc) => sc.type === 'custom' && sc.module === mod);
      if (!covered) {
        errors.push(`Custom beat module "${mod}" is not used by any merged scene with type === "custom"`);
      }
      const candidates = path.isAbsolute(mod)
        ? [mod]
        : [path.resolve(outDir, mod), path.resolve(planDir, mod)];
      if (!candidates.some((p) => fs.existsSync(p))) {
        errors.push(`Custom beat module file not found for "${mod}" (checked: ${candidates.join(', ')})`);
      }
    }
  }

  if (errors.length > 0) {
    for (const w of warnings) console.warn(`WARN: ${w}`);
    for (const e of errors) console.error(`ERROR: ${e}`);
    process.exit(1);
  }

  const storyboard = {
    title: plan.title,
    audioPath: plan.audioPath ?? null,
    ...(plan.silent !== undefined ? { silent: plan.silent } : {}),
    fps: plan.fps || 30,
    duration: plan.duration,
    ...(plan.subtitlesFile !== undefined ? { subtitlesFile: plan.subtitlesFile } : {}),
    ...(plan.subtitles !== undefined ? { subtitles: plan.subtitles } : {}),
    scenes: mergedScenes,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(storyboard, null, 2) + '\n', 'utf8');

  if (segmentsPath) {
    try {
      execFileSync(
        process.execPath,
        [path.join(__dirname, 'resolve-steps.mjs'), outPath, path.resolve(segmentsPath), '--write'],
        { stdio: 'inherit' },
      );
    } catch (err) {
      process.exit(typeof err.status === 'number' && err.status !== 0 ? err.status : 1);
    }
  }

  console.log(`Merged ${plan.acts.length} acts -> ${mergedScenes.length} scenes: ${outPath}`);
  console.log('Archetype breakdown:');
  const sortedTypes = [...typeCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  for (const [type, count] of sortedTypes) {
    const pct = mergedScenes.length > 0 ? ((count / mergedScenes.length) * 100).toFixed(1) : '0.0';
    console.log(`  ${type}: ${count} (${pct}%)`);
  }
  if (warnings.length > 0) {
    console.log(`Warnings (${warnings.length}):`);
    for (const w of warnings) console.log(`  WARN: ${w}`);
  } else {
    console.log('Warnings: 0');
  }
}

main();
