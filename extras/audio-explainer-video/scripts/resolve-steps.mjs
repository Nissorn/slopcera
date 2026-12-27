#!/usr/bin/env node
// Deterministic anchor-based step resolver: converts scene.stepCues [{ for, quote, offset? }]
// into exact word-level timestamps in scene.steps[] from segments.json.
// Usage:
//   resolve-steps.mjs <storyboard.json> <segments.json> [--write] [--window 2.5]
import fs from 'node:fs';
import path from 'node:path';
import { expectedSteps } from './engine/technical.js';

export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s,.;:!?'"()\[\]{}\-–—/\\|]+/g, '');
}

/**
 * Find the exact word-level start timestamp of `quote` inside `segments` within [winStart, winEnd],
 * preferring matches at or after `minT` (so repeated words advance monotonically).
 */
export function findQuoteTimestamp(segments, quote, { winStart, winEnd, minT = -Infinity } = {}) {
  const needle = normalizeText(quote);
  if (!needle) return { ok: false, reason: 'empty quote' };

  const inWin = segments.filter((s) => s.end >= winStart && s.start <= winEnd);
  if (!inWin.length) {
    return { ok: false, reason: `no transcript segments in [${winStart.toFixed(1)}, ${winEnd.toFixed(1)}]` };
  }

  // Pass 1: exact normalized substring inside a single segment (mapped to exact word.start if words exist)
  const candidates = [];
  for (const seg of inWin) {
    const words = Array.isArray(seg.words) && seg.words.length > 0 ? seg.words : null;
    if (words) {
      let joined = '';
      const charToWordStart = [];
      for (const w of words) {
        const nw = normalizeText(w.word);
        for (let k = 0; k < nw.length; k++) charToWordStart.push(w.start);
        joined += nw;
      }
      let idx = joined.indexOf(needle);
      while (idx !== -1) {
        const t = charToWordStart[idx] ?? seg.start;
        candidates.push({ t, seg, exact: true });
        idx = joined.indexOf(needle, idx + 1);
      }
    } else {
      const joined = normalizeText(seg.text);
      const idx = joined.indexOf(needle);
      if (idx !== -1) {
        const frac = joined.length > 0 ? idx / joined.length : 0;
        const t = seg.start + frac * (seg.end - seg.start);
        candidates.push({ t, seg, exact: true });
      }
    }
  }

  // Pass 2: cross-segment match (quote spans boundary of two adjacent segments in window)
  if (!candidates.length) {
    let joined = '';
    const charToT = [];
    for (const seg of inWin) {
      const words = Array.isArray(seg.words) && seg.words.length > 0 ? seg.words : null;
      if (words) {
        for (const w of words) {
          const nw = normalizeText(w.word);
          for (let k = 0; k < nw.length; k++) charToT.push(w.start);
          joined += nw;
        }
      } else {
        const ns = normalizeText(seg.text);
        for (let k = 0; k < ns.length; k++) {
          charToT.push(seg.start + (k / Math.max(1, ns.length)) * (seg.end - seg.start));
        }
        joined += ns;
      }
    }
    let idx = joined.indexOf(needle);
    while (idx !== -1) {
      candidates.push({ t: charToT[idx] ?? inWin[0].start, seg: inWin[0], exact: true });
      idx = joined.indexOf(needle, idx + 1);
    }
  }

  if (!candidates.length) {
    const sample = inWin.slice(0, 6).map((s) => `[${s.start.toFixed(1)}] ${s.text.slice(0, 50)}`).join(' | ');
    return { ok: false, reason: `quote "${quote}" not found in [${winStart.toFixed(1)}, ${winEnd.toFixed(1)}]. Spoken: ${sample}` };
  }

  // Prefer earliest candidate >= minT - 0.35; otherwise pick candidate closest to minT
  candidates.sort((a, b) => a.t - b.t);
  const forward = candidates.find((c) => c.t >= minT - 0.35);
  const picked = forward || candidates[candidates.length - 1];
  return { ok: true, t: Number(picked.t.toFixed(2)), segText: picked.seg.text };
}

export function resolveSceneStepCues(sc, segments, { windowPad = 2.5 } = {}) {
  const cues = sc.stepCues;
  if (!Array.isArray(cues) || cues.length === 0) return { hasCues: false, errors: [], steps: sc.steps };

  const errors = [];
  const exp = expectedSteps(sc);
  if (exp !== null && cues.length !== exp) {
    errors.push(`stepCues has ${cues.length} entries, expected ${exp} for ${sc.type}`);
  }

  const resolved = [];
  let prevT = sc.s;
  for (let j = 0; j < cues.length; j++) {
    const c = cues[j];
    if (!c || typeof c.quote !== 'string' || !c.quote.trim()) {
      errors.push(`stepCues[${j}] missing quote`);
      continue;
    }
    const offset = typeof c.offset === 'number' ? c.offset : -0.15;
    const hit = findQuoteTimestamp(segments, c.quote, {
      winStart: sc.s - windowPad,
      winEnd: sc.e + windowPad,
      minT: j === 0 ? sc.s - windowPad : prevT,
    });
    if (!hit.ok) {
      errors.push(`stepCues[${j}] (${c.for || '?'}): ${hit.reason}`);
      continue;
    }
    let t = Number((hit.t + offset).toFixed(2));
    if (t < sc.s) t = Number(sc.s.toFixed(2));
    if (t > sc.e - 0.1) {
      errors.push(`stepCues[${j}] (${c.for || '?'}): quote "${c.quote}" matched at ${hit.t}s which is past scene end ${sc.e}s (adjust scene.e!)`);
      t = Number((sc.e - 0.1).toFixed(2));
    }
    if (j > 0 && t < prevT) {
      errors.push(`stepCues[${j}] (${c.for || '?'}): quote "${c.quote}" resolved to ${t}s < previous step ${prevT}s`);
    }
    resolved.push({ for: c.for || `step[${j}]`, quote: c.quote, matchedT: hit.t, t });
    prevT = Math.max(prevT, t);
  }
  return { hasCues: true, errors, resolved, steps: resolved.map((r) => r.t) };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const write = argv.includes('--write');
  const winIdx = argv.indexOf('--window');
  const windowPad = winIdx >= 0 ? Number(argv[winIdx + 1]) : 2.5;
  const pos = argv.filter((a, i) => !a.startsWith('--') && (winIdx < 0 || i !== winIdx + 1));

  if (pos.length < 2) {
    console.error('Usage: resolve-steps.mjs <storyboard.json> <segments.json> [--write] [--window 2.5]');
    process.exit(2);
  }
  const sbPath = path.resolve(pos[0]);
  const segPath = path.resolve(pos[1]);
  const sb = JSON.parse(fs.readFileSync(sbPath, 'utf8'));
  const segData = JSON.parse(fs.readFileSync(segPath, 'utf8'));
  const segments = Array.isArray(segData) ? segData : (segData.segments || []);

  let allErrors = [];
  let resolvedScenes = 0;
  sb.scenes.forEach((sc, i) => {
    const r = resolveSceneStepCues(sc, segments, { windowPad });
    if (!r.hasCues) return;
    resolvedScenes++;
    if (r.errors.length) {
      r.errors.forEach((e) => allErrors.push(`scene[${i}] (${sc.s}-${sc.e} "${sc.title}"): ${e}`));
    } else if (write) {
      sc.steps = r.steps;
    }
  });

  if (allErrors.length) {
    console.error(`FAIL (${allErrors.length} stepCue errors across ${resolvedScenes} scenes):`);
    allErrors.forEach((e) => console.error(`  ERR: ${e}`));
    process.exit(1);
  }
  if (write) {
    fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2) + '\n', 'utf8');
    console.log(`RESOLVED & WROTE ${resolvedScenes}/${sb.scenes.length} scenes -> ${sbPath}`);
  } else {
    console.log(`DRY-RUN OK (${resolvedScenes}/${sb.scenes.length} scenes verified; pass --write to update steps[])`);
  }
}
