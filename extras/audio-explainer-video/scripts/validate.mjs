#!/usr/bin/env node
// Deterministic zero-token validator & A/V sync auditor for storyboard.json
// Usage:
//   validate.mjs <storyboard.json> [--audit-sync <segments.json>] [--no-audio]
//                [--layout-check [--strict-layout] [--shots <dir>] [--scenes 3,4,7]]
//                [--json-report <path>]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseMath } from './engine/mathtype.js';
import { expectedSteps } from './engine/technical.js';
import { resolveSceneStepCues } from './resolve-steps.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.join(__dirname, 'engine');

const LEGACY_TYPES = [
  'hook_hero',
  'story_action',
  'pipeline_flow',
  'order_book',
  'price_chart',
  'cost_bars',
  'compare_split',
  'formula_visual',
  'timeline_jump',
  'cycle_loop',
];
const TECH_TYPES = new Set([
  'equation_dissection',
  'math_code_split',
  'circuit_signal_lab',
  'arch_dataflow',
  'worked_derivation',
]);
const VALID_TYPES = new Set([...LEGACY_TYPES, ...TECH_TYPES, 'custom']);
const VALID_TRANSITIONS = new Set(['fade', 'crossdissolve', 'slide', 'cut']);

const VALID_ACTS = new Set(['navy', 'teal', 'indigo', 'emerald', 'amber', 'plum', 'clean-whiteboard']);
const VALID_TONES = new Set(['primary', 'secondary', 'warn', 'danger', 'muted', 'good', 'bad', 'neutral', 'op']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glsl': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
};

function serveJailed(rootDir, rawRel, res) {
  let rel;
  try {
    rel = decodeURIComponent(rawRel);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  const clean = rel.replace(/^\/+/, '');
  const resolvedRoot = path.resolve(rootDir);
  const full = path.resolve(resolvedRoot, clean);
  if (!full.startsWith(resolvedRoot + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(full).pipe(res);
}

function fmtMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function parseArgs(argv) {
  const a = {
    sbPath: null,
    auditSegPath: null,
    noAudio: false,
    layout: false,
    strictLayout: false,
    shots: null,
    scenes: null,
    jsonReport: null,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--audit-sync') a.auditSegPath = argv[++i];
    else if (argv[i] === '--no-audio') a.noAudio = true;
    else if (argv[i] === '--layout-check') a.layout = true;
    else if (argv[i] === '--strict-layout') a.strictLayout = true;
    else if (argv[i] === '--shots') a.shots = path.resolve(argv[++i]);
    else if (argv[i] === '--scenes') a.scenes = new Set(argv[++i].split(',').map(Number));
    else if (argv[i] === '--json-report') a.jsonReport = path.resolve(argv[++i]);
    else if (!a.sbPath) a.sbPath = argv[i];
  }
  return a;
}

// Approximate on-screen glyph count of a LaTeX-lite string (commands count as 1 glyph).
function mathVisibleLen(src) {
  return String(src || '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\(frac|hat|bar|mathrm)/g, '')
    .replace(/\\[A-Za-z]+/g, 'x')
    .replace(/\\[,;! ]/g, '')
    .replace(/[{}_^\s]/g, '').length;
}

// ── Technical archetype rules ─────────────────────────────────────────────
function checkTechScene(sc, tag, errors, warnings) {
  const need = (cond, msg) => { if (!cond) errors.push(`${tag}: ${msg}`); };
  const len = (v, max, what) => {
    if (typeof v === 'string' && v.length > max) errors.push(`${tag}.${what}: too long (${v.length} > ${max}): "${v}"`);
  };
  const math = (src, what, maxVis = 72) => {
    if (src === undefined || src === null) return;
    const { errors: pe } = parseMath(src);
    pe.forEach((e) => errors.push(`${tag}.${what}: math parse error (${e}) in "${src}"`));
    const vis = mathVisibleLen(src);
    if (vis > maxVis) errors.push(`${tag}.${what}: formula too dense (${vis} glyphs > ${maxVis}); split it across steps/scenes.`);
  };
  const terms = (sc.terms || []).map((t) => (typeof t === 'string' ? { m: t, op: true } : t));

  if (sc.type === 'equation_dissection' || sc.type === 'math_code_split') {
    need(terms.length >= 2, 'terms needs >= 2 entries.');
    need(terms.length <= 16, `terms has ${terms.length} entries (max 16).`);
    terms.forEach((t, j) => {
      if (t.br) return;
      need(typeof t.m === 'string' && t.m.length > 0, `terms[${j}].m missing.`);
      math(t.m, `terms[${j}].m`, 40);
      math(t.sym, `terms[${j}].sym`, 24);
      len(t.meaning, 44, `terms[${j}].meaning`);
      len(t.py, 30, `terms[${j}].py`);
      len(t.unit, 12, `terms[${j}].unit`);
      if (t.tone && !VALID_TONES.has(t.tone)) errors.push(`${tag}.terms[${j}].tone: unknown "${t.tone}".`);
    });
    const whole = terms.filter((t) => !t.br).map((t) => t.m).join(' ');
    const rows = 1 + terms.filter((t) => t.br).length;
    if (mathVisibleLen(whole) > 64 * rows) errors.push(`${tag}: equation too wide (${mathVisibleLen(whole)} glyphs on ${rows} row(s)); add {"br": true} or split.`);
  }

  switch (sc.type) {
    case 'equation_dissection': {
      const ex = terms.filter((t) => t.meaning || t.py);
      need(ex.length >= 1, 'needs at least one term with meaning/py to dissect.');
      need(ex.length <= 6, `dissects ${ex.length} terms (max 6 rows per scene).`);
      len(sc.takeaway, 60, 'takeaway');
      len(sc.note, 36, 'note');
      break;
    }
    case 'math_code_split': {
      const code = sc.code || [];
      need(code.length >= 1 && code.length <= 14, `code needs 1..14 lines (got ${code.length}).`);
      code.forEach((l, j) => len(String(l), 64, `code[${j}]`));
      const links = sc.links || [];
      need(links.length >= 1 && links.length <= 6, `links needs 1..6 entries (got ${links.length}).`);
      links.forEach((lk, j) => {
        need(Number.isInteger(lk.term) && terms[lk.term] && !terms[lk.term].op && !terms[lk.term].br, `links[${j}].term must index a non-operator term.`);
        need(Number.isInteger(lk.line) && lk.line >= 0 && lk.line < code.length, `links[${j}].line out of range.`);
        len(lk.note, 40, `links[${j}].note`);
        len(lk.shape, 20, `links[${j}].shape`);
        len(lk.value, 56, `links[${j}].value`);
        len(lk.var, 24, `links[${j}].var`);
        math(lk.sym, `links[${j}].sym`, 24);
      });
      len(sc.file, 28, 'file');
      break;
    }
    case 'circuit_signal_lab': {
      const focus = sc.focus || [];
      need(focus.length >= 1 && focus.length <= 6, `focus needs 1..6 entries (got ${focus.length}).`);
      const parts = new Set(['OCV', 'R0', 'RC1', 'RC2', 'I', 'V', 'SoC']);
      const simSec = sc.simSec || 180;
      let prevAt = -Infinity;
      focus.forEach((f, j) => {
        need(parts.has(f.part), `focus[${j}].part must be one of ${[...parts].join('|')}.`);
        len(f.label, 30, `focus[${j}].label`);
        if (typeof f.at === 'number') {
          need(f.at >= 0 && f.at <= simSec, `focus[${j}].at=${f.at} outside [0, simSec=${simSec}].`);
          if (f.at < prevAt) errors.push(`${tag}.focus[${j}].at not monotonic (sim cursor cannot rewind).`);
          prevAt = f.at;
        }
      });
      const plots = sc.plots || ['I', 'V', 'SoC'];
      need(plots.length >= 1 && plots.length <= 4, 'plots needs 1..4 entries.');
      plots.forEach((p) => need(['I', 'V', 'SoC', 'V1', 'V2'].includes(p), `plots: unknown "${p}".`));
      if (sc.profile) {
        need(Array.isArray(sc.profile) && sc.profile.every((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite)), 'profile must be [[t, I], ...].');
      }
      need(['2rc', '1rc', 'r0', undefined].includes(sc.circuit), 'circuit must be 2rc | 1rc | r0.');
      len(sc.signNote, 34, 'signNote');
      break;
    }
    case 'arch_dataflow': {
      const nodes = sc.nodes || [];
      need(nodes.length >= 2 && nodes.length <= 10, `nodes needs 2..10 entries (got ${nodes.length}).`);
      const ids = new Set();
      const cells = new Set();
      const kinds = new Set(['input', 'mlp', 'op', 'output', 'loss', 'block']);
      nodes.forEach((n, j) => {
        need(n.id && !ids.has(n.id), `nodes[${j}].id missing or duplicate.`);
        ids.add(n.id);
        need(kinds.has(n.kind || 'block'), `nodes[${j}].kind unknown "${n.kind}".`);
        need(Array.isArray(n.at) && n.at.length === 2, `nodes[${j}].at must be [col, row].`);
        const cell = JSON.stringify(n.at);
        if (cells.has(cell)) errors.push(`${tag}.nodes[${j}]: shares grid cell ${cell} with another node.`);
        cells.add(cell);
        len(n.label, 26, `nodes[${j}].label`);
        len(n.sub, 30, `nodes[${j}].sub`);
        math(n.m, `nodes[${j}].m`, 30);
        if (n.layers) need(Array.isArray(n.layers) && n.layers.length >= 2 && n.layers.length <= 6, `nodes[${j}].layers needs 2..6 widths.`);
      });
      (sc.edges || []).forEach((e, j) => {
        need(ids.has(e.from) && ids.has(e.to), `edges[${j}] references unknown node.`);
        need(['data', 'grad', 'stopgrad', 'loop', undefined].includes(e.kind), `edges[${j}].kind unknown "${e.kind}".`);
        if (e.label && /[\\_^]/.test(e.label)) math(e.label, `edges[${j}].label`, 20);
        else len(e.label, 22, `edges[${j}].label`);
      });
      if (sc.loop) need(ids.has(sc.loop.from) && ids.has(sc.loop.to), 'loop references unknown node.');
      (sc.notes || []).forEach((nt, j) => len(nt, 64, `notes[${j}]`));
      break;
    }
    case 'worked_derivation': {
      const lines = sc.lines || [];
      need(lines.length >= 1 && lines.length <= 6, `lines needs 1..6 entries (got ${lines.length}).`);
      lines.forEach((ln, j) => { math(ln.m, `lines[${j}].m`, 48); len(ln.note, 56, `lines[${j}].note`); });
      (sc.givens || []).forEach((g, j) => { math(`${g.k} = ${g.v}`, `givens[${j}]`, 22); len(g.note, 20, `givens[${j}].note`); });
      need((sc.givens || []).length <= 4, 'givens max 4 rows.');
      if (sc.result) math(sc.result.m, 'result.m', 40);
      ['analogy', 'trap'].forEach((k) => {
        if (!sc[k]) return;
        len(sc[k].label, 28, `${k}.label`);
        len(sc[k].text, 60, `${k}.text`);
        math(sc[k].m, `${k}.m`, 30);
      });
      if (sc.order) {
        const okKeys = new Set(['givens', 'line', 'result', 'analogy', 'trap']);
        sc.order.forEach((k, j) => need(okKeys.has(k) && (k === 'line' || sc[k]), `order[${j}]="${k}" invalid or missing its field.`));
        need(sc.order.filter((k) => k === 'line').length === lines.length, 'order must contain one "line" per lines[] entry.');
      }
      break;
    }
    default:
      break;
  }

  // Synced multi-step reveals: one explicit timestamp per revealed element.
  const want = expectedSteps(sc);
  const got = Array.isArray(sc.steps) ? sc.steps.length : 0;
  if (!got) errors.push(`${tag}: technical archetype "${sc.type}" requires explicit steps (${want} expected).`);
  else if (want !== null && got !== want) errors.push(`${tag}: steps has ${got} entries but ${sc.type} reveals ${want} elements.`);
  if (got >= 2) {
    for (let j = 1; j < got; j++) {
      const gap = sc.steps[j] - sc.steps[j - 1];
      if (gap < 0.8) warnings.push(`${tag}: steps[${j}] only ${gap.toFixed(2)}s after previous; dense reveals need >= 0.8s to read.`);
    }
  }
  if (got && sc.e - sc.steps[got - 1] < 1.5) warnings.push(`${tag}: last step lands ${(sc.e - sc.steps[got - 1]).toFixed(2)}s before scene end; leave >= 1.5s to read the settled state.`);
}

// ── Browser layout check (Thai clipping / text overlap / card overflow) ───
function probeTimes(sc) {
  const out = [];
  const steps = Array.isArray(sc.steps) ? sc.steps : [];
  steps.forEach((st, j) => {
    const next = j + 1 < steps.length ? steps[j + 1] - 0.05 : sc.e - 0.05;
    out.push(Math.min(st + 1.2, next, sc.e - 0.05));
  });
  if (!steps.length) out.push(sc.s + (sc.e - sc.s) * 0.55);
  out.push(sc.e - 0.1);
  return [...new Set(out.map((t) => Math.round(Math.max(sc.s + 0.35, t) * 100) / 100))].sort((a, b) => a - b);
}

async function layoutCheck(sbAbs, sb, opts) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright-core');
  const exe = process.env.CHROME_PATH || undefined;
  
  // Check for subtitles (need to load file if subtitlesFile is specified)
  let subtitles = sb.subtitles || null;
  if (sb.subtitlesFile && !subtitles) {
    try {
      const subPath = path.isAbsolute(sb.subtitlesFile)
        ? sb.subtitlesFile
        : path.resolve(path.dirname(sbAbs), sb.subtitlesFile);
      if (fs.existsSync(subPath)) {
        const subData = JSON.parse(fs.readFileSync(subPath, 'utf8'));
        subtitles = subData.segments || subData;
      }
    } catch (e) {
      console.warn(`  Warning: Could not load subtitles file: ${e.message}`);
    }
  }
  const hasSubtitles = Array.isArray(subtitles) && subtitles.length > 0;
  
  const epDir = path.dirname(sbAbs);
  const threeDir = process.env.THREE_DIR ? path.resolve(process.env.THREE_DIR) : null;
  const hasThreeDir = Boolean(threeDir && fs.existsSync(threeDir));

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/storyboard.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      // Inject loaded subtitles into storyboard for the renderer
      if (hasSubtitles && !sb.subtitles) {
        const sbWithSubs = { ...sb, subtitles };
        res.end(JSON.stringify(sbWithSubs));
      } else {
        fs.createReadStream(sbAbs).pipe(res);
      }
      return;
    }
    if (u.pathname.startsWith('/episode/')) {
      serveJailed(epDir, u.pathname.slice('/episode/'.length), res);
      return;
    }
    if (hasThreeDir && u.pathname.startsWith('/vendor/three/')) {
      serveJailed(threeDir, u.pathname.slice('/vendor/three/'.length), res);
      return;
    }
    // Serve subtitles file if requested
    if (sb.subtitlesFile) {
      const subPath = path.isAbsolute(sb.subtitlesFile)
        ? sb.subtitlesFile
        : path.resolve(epDir, sb.subtitlesFile);
      if (u.pathname === '/' + path.basename(sb.subtitlesFile) && fs.existsSync(subPath)) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        fs.createReadStream(subPath).pipe(res);
        return;
      }
    }
    const rel = u.pathname === '/' ? 'stage.html' : u.pathname.replace(/^\/+/, '');
    serveJailed(ENGINE_DIR, rel, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--font-render-hinting=none', '--force-color-profile=srgb', '--no-sandbox'] });
  const errs = [];
  const warns = [];
  let frames = 0;
  let maxCustomRenderMs = 0;
  let subtitleOverlapCount = 0;
  try {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    page.on('pageerror', (e) => errs.push(`PAGEERROR: ${e.message || String(e)}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errs.push(`CONSOLE_ERROR: ${msg.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/stage.html?probe=1&storyboard=/storyboard.json`);
    await page.evaluate(() => window.ready);
    if (opts.shots) fs.mkdirSync(opts.shots, { recursive: true });
    
    // Log subtitle status
    if (hasSubtitles) {
      console.log(`  Subtitles enabled: ${subtitles.length} segments, checking safe zone (y < 955)`);
    }
    
    for (let i = 0; i < sb.scenes.length; i++) {
      if (opts.scenes && !opts.scenes.has(i)) continue;
      const sc = sb.scenes[i];
      const tech = TECH_TYPES.has(sc.type);
      const isCustom = sc.type === 'custom';
      const times = probeTimes(sc);
      const seen = new Set();
      for (const t of times) {
        const r = await page.evaluate((tt) => window.probeAt(tt), t);
        frames++;
        const sink = (tech || isCustom || opts.strictLayout) ? errs : warns;
        const tag = `scene[${i}] ${sc.type} @${t.toFixed(2)}s`;
        const push = (kind, msg) => { const k = `${kind}|${msg}`; if (!seen.has(k)) { seen.add(k); sink.push(`${tag}: ${kind} ${msg}`); } };
        r.overlaps.forEach((o) => push('OVERLAP', `"${o.a}" x "${o.b}" (${o.w}x${o.h}px @y${o.y})`));
        r.clipped.forEach((c) => push('CLIPPED', `"${c.text}" box [${Math.round(c.x)},${Math.round(c.y)} ${Math.round(c.w)}x${Math.round(c.h)}]`));
        r.overflow.forEach((c) => push('OVERFLOW', `"${c.text}" exceeds ${c.container} by ${c.by}px`));
        (r.obstacleOverlap || []).forEach((o) => push('OBSTACLE_OVERLAP', `"${o.text}" overlaps ${o.obstacle} (${o.pct}% @y${o.y})`));
        r.tiny.forEach((c) => { const k = `TINY|${c.text}`; if (!seen.has(k)) { seen.add(k); warns.push(`${tag}: TINY ${c.px}px "${c.text}"`); } });
        if (isCustom && typeof r.renderMs === 'number' && Number.isFinite(r.renderMs)) {
          if (r.renderMs > maxCustomRenderMs) maxCustomRenderMs = r.renderMs;
          if (r.renderMs > 40) errs.push(`${tag}: CUSTOM_RENDER_MS ${r.renderMs.toFixed(1)}ms > 40ms budget`);
          else if (r.renderMs > 15) warns.push(`${tag}: CUSTOM_RENDER_MS ${r.renderMs.toFixed(1)}ms > 15ms target`);
        }
        // Check subtitle safe zone violations (treat as errors when subtitles are enabled)
        if (hasSubtitles && r.subtitleOverlap) {
          r.subtitleOverlap.forEach((s) => {
            const k = `SUBTITLE_OVERLAP|${s.text}`;
            if (!seen.has(k)) {
              seen.add(k);
              subtitleOverlapCount++;
              errs.push(`${tag}: SUBTITLE_OVERLAP "${s.text}" extends ${s.overlap}px into subtitle safe zone`);
            }
          });
        }
      }

      const tStart = Math.min(sc.e - 0.1, sc.s + 0.5);
      const tEnd = Math.max(tStart, sc.e - 0.5);
      const stats = await page.evaluate(({ a, b }) => (
        typeof window.frameStats === 'function' ? window.frameStats(a, b) : null
      ), { a: tStart, b: tEnd });
      if (stats) {
        const stag = `scene[${i}] ${sc.type}`;
        if (typeof stats.pixelStd === 'number' && stats.pixelStd < 4.5) {
          errs.push(`${stag}: BLANK_FRAME pixelStd=${stats.pixelStd.toFixed(2)} < 4.5`);
        }
        if (sc.e - sc.s >= 6 && stats.motionDiff !== null && typeof stats.motionDiff === 'number' && stats.motionDiff < 0.8) {
          warns.push(`${stag}: FROZEN_SCENE motionDiff=${stats.motionDiff.toFixed(2)} < 0.8 over ${(sc.e - sc.s).toFixed(1)}s`);
        }
      }

      if (opts.shots && (tech || isCustom || opts.scenes)) {
        const files = [];
        for (let k = 0; k < times.length; k++) {
          const url = await page.evaluate((tt) => window.snapshot(tt, 640), times[k]);
          const f = path.join(opts.shots, `_s${i}_${k}.png`);
          fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
          files.push(f);
        }
        const cols = Math.min(4, files.length);
        const rows = Math.ceil(files.length / cols);
        const outPng = path.join(opts.shots, `steps-scene-${String(i).padStart(3, '0')}-${sc.type}.png`);
        execFileSync('ffmpeg', ['-y', '-v', 'error', '-start_number', '0', '-i', path.join(opts.shots, `_s${i}_%d.png`), '-vf', `tile=${cols}x${rows}:padding=6:color=0x111111`, '-frames:v', '1', outPng]);
        files.forEach((f) => fs.unlinkSync(f));
        console.log(`  step sheet: ${outPng}`);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  return { errs, warns, frames, maxCustomRenderMs };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { sbPath, auditSegPath } = args;
  if (!sbPath) {
    console.error('Usage: validate.mjs <storyboard.json> [--audit-sync <segments.json>] [--no-audio] [--layout-check [--strict-layout] [--shots <dir>] [--scenes 1,2]] [--json-report <path>]');
    process.exit(2);
  }
  const abs = path.resolve(sbPath);
  const epDir = path.dirname(abs);
  const raw = fs.readFileSync(abs, 'utf8');
  const sb = JSON.parse(raw);

  const errors = [];
  const warnings = [];
  let maxDur = 0;
  let sumDur = 0;
  let withSteps = 0;
  let techCount = 0;
  let customCount = 0;
  let layoutFrames = 0;
  let maxCustomRenderMs = 0;

  if (!sb.duration || sb.duration <= 0) errors.push('Missing or invalid top-level duration.');
  // `"silent": true` marks a narration-free sample/preview storyboard: render.mjs muxes a silent AAC track.
  if (sb.silent === true) {
    if (sb.audioPath) warnings.push('silent=true but audioPath is set; render.mjs will still mux audioPath if it exists.');
  } else if (!args.noAudio) {
    if (!sb.audioPath) errors.push('Missing top-level audioPath (set "silent": true or pass --no-audio for sample storyboards).');
    else if (!fs.existsSync(sb.audioPath)) errors.push(`audioPath does not exist: ${sb.audioPath}`);
  }

  // Validate subtitles configuration
  let subtitlesLoaded = null;
  if (sb.subtitles && Array.isArray(sb.subtitles)) {
    subtitlesLoaded = sb.subtitles;
    sb.subtitles.forEach((sub, i) => {
      if (typeof sub.start !== 'number' || typeof sub.end !== 'number') {
        errors.push(`subtitles[${i}]: start and end must be numbers.`);
      } else {
        if (sub.start < 0) errors.push(`subtitles[${i}]: start ${sub.start} < 0.`);
        if (sub.end <= sub.start) errors.push(`subtitles[${i}]: end ${sub.end} <= start ${sub.start}.`);
        if (sub.end > sb.duration + 0.5) warnings.push(`subtitles[${i}]: end ${sub.end} > duration ${sb.duration}.`);
      }
      if (!sub.text || typeof sub.text !== 'string') {
        errors.push(`subtitles[${i}]: missing or invalid text.`);
      }
    });
  } else if (sb.subtitlesFile) {
    const subPath = path.isAbsolute(sb.subtitlesFile)
      ? sb.subtitlesFile
      : path.resolve(path.dirname(abs), sb.subtitlesFile);
    if (!fs.existsSync(subPath)) {
      errors.push(`subtitlesFile does not exist: ${sb.subtitlesFile}`);
    } else {
      try {
        const subData = JSON.parse(fs.readFileSync(subPath, 'utf8'));
        subtitlesLoaded = subData.segments || subData;
        if (!Array.isArray(subtitlesLoaded) || subtitlesLoaded.length === 0) {
          errors.push(`subtitlesFile "${sb.subtitlesFile}" contains no valid segments.`);
        }
      } catch (e) {
        errors.push(`subtitlesFile parse error: ${e.message}`);
      }
    }
  }
  const hasSubtitles = Array.isArray(subtitlesLoaded) && subtitlesLoaded.length > 0;

  const scenes = sb.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) {
    errors.push('scenes must be a non-empty array.');
  } else {
    if (Math.abs(scenes[0].s - 0) > 0.05) {
      errors.push(`First scene must start at 0, got ${scenes[0].s}`);
    }
    const lastEnd = scenes[scenes.length - 1].e;
    if (Math.abs(lastEnd - sb.duration) > 0.6) {
      errors.push(`Last scene end (${lastEnd}) does not match duration (${sb.duration})`);
    }

    let prevRunType = null;
    let runLen = 0;

    scenes.forEach((sc, i) => {
      const tag = `scene[${i}] (${sc.s}-${sc.e})`;
      if (typeof sc.s !== 'number' || typeof sc.e !== 'number') {
        errors.push(`${tag}: s and e must be numbers.`);
        prevRunType = null;
        runLen = 0;
        return;
      }
      const tech = TECH_TYPES.has(sc.type);
      const isCustom = sc.type === 'custom';
      if (tech) techCount++;
      if (isCustom) customCount++;

      // Archetype-repetition linter (skip 'custom')
      if (isCustom) {
        prevRunType = null;
        runLen = 0;
      } else if (sc.type === prevRunType) {
        runLen++;
        if (runLen === 3) {
          warnings.push(`${tag}: 3+ consecutive scenes use archetype "${sc.type}"; vary layout for pacing.`);
        }
      } else {
        prevRunType = sc.type;
        runLen = 1;
      }

      const dur = sc.e - sc.s;
      sumDur += dur;
      if (dur > maxDur) maxDur = dur;
      const hasSteps = Array.isArray(sc.steps) && sc.steps.length > 0;
      if (hasSteps) withSteps++;

      // Dense technical scenes may dwell up to 60 s; custom scenes up to 60 s with steps, else 32 s.
      const hardMax = isCustom ? (hasSteps ? 60.0 : 32.0) : (tech ? 60.0 : 45.0);
      if (dur < 3.0) errors.push(`${tag}: duration ${dur.toFixed(2)}s < 3.0s.`);
      if (dur > hardMax) errors.push(`${tag}: duration ${dur.toFixed(2)}s > ${hardMax}s hard sync limit.`);
      if (dur > 32.0 && !hasSteps) {
        errors.push(`${tag}: duration ${dur.toFixed(2)}s > 32.0s without explicit steps.`);
      }
      if (i > 0 && Math.abs(sc.s - scenes[i - 1].e) > 0.05) {
        errors.push(`${tag}: gap/overlap vs previous end ${scenes[i - 1].e}`);
      }
      if (!VALID_TYPES.has(sc.type)) errors.push(`${tag}: unknown type "${sc.type}".`);
      if (sc.transition !== undefined && !VALID_TRANSITIONS.has(sc.transition)) {
        errors.push(`${tag}.transition: unknown "${sc.transition}" (expected fade|crossdissolve|slide|cut).`);
      }
      if (sc.camera !== undefined) {
        if (!Array.isArray(sc.camera)) {
          errors.push(`${tag}.camera: must be an array of keyframes.`);
        } else {
          let prevAt = -Infinity;
          sc.camera.forEach((kf, j) => {
            if (!kf || typeof kf !== 'object' || Array.isArray(kf)) {
              errors.push(`${tag}.camera[${j}]: must be an object.`);
              return;
            }
            if (typeof kf.at !== 'number' || !Number.isFinite(kf.at)) {
              errors.push(`${tag}.camera[${j}].at: must be a finite number.`);
            } else {
              if (kf.at < prevAt) errors.push(`${tag}.camera[${j}].at=${kf.at} not monotonically non-decreasing (prev ${prevAt}).`);
              prevAt = kf.at;
            }
            if (kf.x !== undefined && (typeof kf.x !== 'number' || !Number.isFinite(kf.x))) {
              errors.push(`${tag}.camera[${j}].x: must be a finite number.`);
            }
            if (kf.y !== undefined && (typeof kf.y !== 'number' || !Number.isFinite(kf.y))) {
              errors.push(`${tag}.camera[${j}].y: must be a finite number.`);
            }
            if (kf.zoom !== undefined && (typeof kf.zoom !== 'number' || !Number.isFinite(kf.zoom) || kf.zoom < 0.5 || kf.zoom > 3.0)) {
              errors.push(`${tag}.camera[${j}].zoom: must be a finite number in [0.5, 3.0].`);
            }
          });
        }
      }
      // Validate act/theme/stylePreset palette
      const paletteKey = sc.theme || sc.stylePreset || sc.act;
      if (!VALID_ACTS.has(paletteKey)) errors.push(`${tag}: unknown palette "${paletteKey}" (use act, theme, or stylePreset).`);
      if (!sc.title || typeof sc.title !== 'string') errors.push(`${tag}: missing title.`);
      else if (sc.title.length > 56) errors.push(`${tag}: title too long (${sc.title.length} > 56): "${sc.title}"`);
      else if (sc.title.length > 44) warnings.push(`${tag}: long title (${sc.title.length} chars): "${sc.title}"`);

      if (isCustom) {
        if (typeof sc.module !== 'string' || sc.module.trim().length === 0) {
          errors.push(`${tag}: custom scene requires non-empty string "module".`);
        } else if (path.isAbsolute(sc.module) || sc.module.split(/[\\/]/).includes('..')) {
          errors.push(`${tag}.module: must be a relative path without ".." traversal: "${sc.module}"`);
        } else {
          const modFull = path.resolve(epDir, sc.module);
          if (!modFull.startsWith(epDir + path.sep) || !fs.existsSync(modFull) || !fs.statSync(modFull).isFile()) {
            errors.push(`${tag}.module: file not found inside episode directory: "${sc.module}"`);
          }
        }
      }

      if (tech) {
        checkTechScene(sc, tag, errors, warnings);
      }

      if (!tech && Array.isArray(sc.nodes)) {
        sc.nodes.forEach((nd, j) => {
          if (nd.label && nd.label.length > 36) {
            errors.push(`${tag}.nodes[${j}]: label too long (${nd.label.length} > 36): "${nd.label}"`);
          }
        });
      }
      if (Array.isArray(sc.bars)) {
        sc.bars.forEach((b, j) => {
          if (b.label && b.label.length > 36) {
            errors.push(`${tag}.bars[${j}]: label too long (${b.label.length} > 36): "${b.label}"`);
          }
        });
      }
      if (sc.type === 'compare_split') {
        ['left', 'right'].forEach((k) => {
          const side = sc[k];
          if (!side) return;
          const labelLimit = side.tag ? 22 : 30;
          if (side.label && side.label.length > labelLimit) {
            errors.push(`${tag}.${k}.label: too long (${side.label.length} > ${labelLimit}): "${side.label}"`);
          }
          if (side.tag && side.tag.length > 16) {
            errors.push(`${tag}.${k}.tag: too long (${side.tag.length} > 16): "${side.tag}"`);
          }
          (side.items || []).forEach((it, j) => {
            if (it && it.length > 38) {
              errors.push(`${tag}.${k}.items[${j}]: too long (${it.length} > 38): "${it}"`);
            }
          });
        });
      }
      if (sc.type === 'formula_visual' && Array.isArray(sc.terms)) {
        sc.terms.forEach((tm, j) => {
          if (tm.text && tm.text.length > 30) {
            errors.push(`${tag}.terms[${j}].text: too long (${tm.text.length} > 30): "${tm.text}"`);
          }
        });
      }
      if (sc.type === 'timeline_jump' && Array.isArray(sc.items)) {
        sc.items.forEach((it, j) => {
          if (it.label && it.label.length > 18) {
            errors.push(`${tag}.items[${j}].label: too long (${it.label.length} > 18): "${it.label}"`);
          }
          if (it.sub && it.sub.length > 26) {
            errors.push(`${tag}.items[${j}].sub: too long (${it.sub.length} > 26): "${it.sub}"`);
          }
        });
      }
      if (sc.type === 'cycle_loop') {
        (sc.items || []).forEach((it, j) => {
          if (it.label && it.label.length > 46) {
            errors.push(`${tag}.items[${j}].label: too long (${it.label.length} > 46): "${it.label}"`);
          }
        });
        (sc.layers || []).forEach((ly, j) => {
          if (ly.label && ly.label.length > 44) {
            errors.push(`${tag}.layers[${j}].label: too long (${ly.label.length} > 44): "${ly.label}"`);
          }
        });
        (sc.nodes || []).forEach((nd, j) => {
          if (nd.label && nd.label.length > 22) {
            errors.push(`${tag}.nodes[${j}].label: too long (${nd.label.length} > 22): "${nd.label}"`);
          }
        });
      }
      if (hasSteps) {
        let prev = -Infinity;
        sc.steps.forEach((st, j) => {
          if (typeof st !== 'number') {
            errors.push(`${tag}.steps[${j}] must be a number.`);
            return;
          }
          if (st < sc.s - 0.2 || st > sc.e + 0.2) {
            errors.push(`${tag}.steps[${j}]=${st} outside [${sc.s}, ${sc.e}].`);
          }
          if (st < prev - 0.01) {
            errors.push(`${tag}.steps[${j}]=${st} not monotonically non-decreasing (prev ${prev}).`);
          }
          prev = st;
        });
      }
    });
  }

  const bytes = Buffer.byteLength(raw, 'utf8');
  const count = scenes?.length || 0;
  const avgDur = count ? sumDur / count : 0;
  const stepPct = count ? Math.round((withSteps / count) * 100) : 0;
  if (count > 0 && stepPct < 80) {
    warnings.push(`Low explicit steps coverage (${stepPct}% < 80%); add sentence-level steps for tight A/V sync.`);
  }
  console.log(`Storyboard: ${abs} (${(bytes / 1024).toFixed(1)} KB, ${count} scenes, ${sb.duration}s)`);
  console.log(`Sync metrics: avg=${avgDur.toFixed(1)}s | max=${maxDur.toFixed(1)}s | explicit steps=${withSteps}/${count} (${stepPct}%) | technical scenes=${techCount} | custom scenes=${customCount}`);
  if (hasSubtitles) {
    console.log(`Subtitles: ${subtitlesLoaded.length} segments${sb.subtitlesFile ? ` (from ${sb.subtitlesFile})` : ''}`);
  };

  if (auditSegPath && count > 0) {
    const segData = JSON.parse(fs.readFileSync(path.resolve(auditSegPath), 'utf8'));
    const segs = segData.segments || [];

    // Hard-gate deterministic stepCues verification across ALL scenes
    let cueScenes = 0;
    let unanchoredScenes = 0;
    scenes.forEach((sc, i) => {
      const tag = `scene[${i}] (${sc.s}-${sc.e} "${sc.title}")`;
      if (Array.isArray(sc.stepCues) && sc.stepCues.length > 0) {
        cueScenes++;
        const r = resolveSceneStepCues(sc, segs, { windowPad: 2.5 });
        r.errors.forEach((e) => errors.push(`SYNC ${tag}: ${e}`));
        if (r.errors.length === 0) {
          if (!Array.isArray(sc.steps) || sc.steps.length !== r.steps.length) {
            errors.push(`SYNC ${tag}: steps[] length (${sc.steps?.length || 0}) != resolved stepCues (${r.steps.length}); run resolve-steps.mjs --write.`);
          } else {
            r.steps.forEach((expT, j) => {
              const drift = Math.abs(sc.steps[j] - expT);
              if (drift > 1.5) {
                errors.push(`SYNC ${tag}.steps[${j}] (${r.resolved[j].for}): drifted ${drift.toFixed(2)}s from spoken quote "${r.resolved[j].quote}" (step=${sc.steps[j]}s vs spoken=${expT}s); run resolve-steps.mjs --write.`);
              }
            });
          }
        }
      } else if (Array.isArray(sc.steps) && sc.steps.length > 0) {
        unanchoredScenes++;
      }
    });
    if (cueScenes > 0) {
      console.log(`StepCues hard-gate: ${cueScenes}/${count} scenes anchored to spoken transcript.`);
    }
    if (unanchoredScenes > 0) {
      warnings.push(`${unanchoredScenes}/${count} scenes use raw steps[] without stepCues; add stepCues + run resolve-steps.mjs --write for deterministic sync.`);
    }

    console.log(`\n=== 12-POINT A/V SYNC AUDIT (against ${segs.length} sentence timestamps) ===`);
    for (let k = 0; k < 12; k++) {
      const t = Math.min(sb.duration - 2, ((k + 0.4) / 12) * sb.duration);
      const sc = scenes.find((x) => t >= x.s && t < x.e) || scenes[scenes.length - 1];
      const segHit = segs.find((x) => t >= x.start && t <= x.end) || segs.reduce((best, x) =>
        Math.abs((x.start + x.end) / 2 - t) < Math.abs((best.start + best.end) / 2 - t) ? x : best
      );
      const stepIdx = Array.isArray(sc.steps)
        ? sc.steps.filter((st) => st <= t).length
        : -1;
      console.log(
        `  [${fmtMMSS(t)}] SCENE[${sc.s.toFixed(1)}-${sc.e.toFixed(1)}] (${sc.type}${stepIdx >= 0 ? ` step#${stepIdx}` : ''}): ${sc.title}\n` +
        `          SPOKEN[${segHit.start.toFixed(1)}-${segHit.end.toFixed(1)}]: ${segHit.text.slice(0, 88)}`
      );
    }
    console.log('');
  }

  if (args.layout && count > 0 && errors.length === 0) {
    console.log('\n=== LAYOUT CHECK (Chromium probe: Thai clipping, text overlap, card overflow, subtitle safe zone) ===');
    const r = await layoutCheck(abs, sb, args);
    layoutFrames = r.frames;
    maxCustomRenderMs = r.maxCustomRenderMs;
    console.log(`  probed ${r.frames} settled frames | technical/strict errors=${r.errs.length} | warnings=${r.warns.length}${customCount ? ` | maxCustomRenderMs=${maxCustomRenderMs.toFixed(1)}ms` : ''}`);
    r.errs.forEach((e) => errors.push(`LAYOUT ${e}`));
    r.warns.forEach((w) => warnings.push(`LAYOUT ${w}`));
  }

  if (args.jsonReport) {
    fs.mkdirSync(path.dirname(args.jsonReport), { recursive: true });
    const report = {
      status: errors.length ? 'FAIL' : 'PASS',
      storyboard: abs,
      errors,
      warnings,
      stats: {
        scenes: count,
        duration: sb.duration,
        avgDur: Number(avgDur.toFixed(2)),
        maxDur: Number(maxDur.toFixed(2)),
        stepPct,
        techCount,
        customCount,
      },
      layoutFrames,
      maxCustomRenderMs: Number(maxCustomRenderMs.toFixed(2)),
    };
    fs.writeFileSync(args.jsonReport, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (warnings.length) {
    console.log(`Warnings (${warnings.length}):`);
    warnings.slice(0, 20).forEach((w) => console.log(`  WARN: ${w}`));
    if (warnings.length > 20) console.log(`  … ${warnings.length - 20} more`);
  }
  if (errors.length) {
    console.log(`FAIL (${errors.length} errors):`);
    errors.forEach((e) => console.log(`  ERR: ${e}`));
    process.exit(1);
  }
  console.log(`PASS (0 errors, ${warnings.length} warnings)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
