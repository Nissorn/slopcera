#!/usr/bin/env node
// Side-by-side candidate comparator for a single storyboard scene (2x3 contact sheet + meta JSON).
// Usage:
//   node compare-candidates.mjs <storyboard.json> --scene <idx> --alt <alt-scene.json> --out <compare.png> [--blind]

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.join(__dirname, 'engine');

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

const INHERIT_FIELDS = ['s', 'e', 'chapter', 'theme', 'stylePreset', 'act'];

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

function parseArgs(argv) {
  const a = { sbPath: null, sceneIdx: NaN, altPath: null, outPath: null, blind: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--scene') a.sceneIdx = Number(argv[++i]);
    else if (arg === '--alt') a.altPath = argv[++i];
    else if (arg === '--out') a.outPath = argv[++i];
    else if (arg === '--blind') a.blind = true;
    else if (!a.sbPath) a.sbPath = arg;
    else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }
  return a;
}

function loadSubtitles(sb, epDir) {
  if (Array.isArray(sb.subtitles)) return sb.subtitles;
  if (!sb.subtitlesFile) return null;
  const subPath = path.isAbsolute(sb.subtitlesFile) ? sb.subtitlesFile : path.resolve(epDir, sb.subtitlesFile);
  if (!fs.existsSync(subPath)) return null;
  const subData = JSON.parse(fs.readFileSync(subPath, 'utf8'));
  const arr = subData.segments || subData;
  return Array.isArray(arr) ? arr : null;
}

async function runCandidate(browser, port, slot, candidate, times, hasSubtitles) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const errors = { overlaps: 0, clipped: 0, overflow: 0, subtitleOverlap: 0, obstacleOverlap: 0, total: 0 };
  let tinyWarnings = 0;
  let maxRenderMs = 0;
  const frames = [];
  const dotColor = candidate.label === 'A' ? '#38BDF8' : '#F59E0B';

  try {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(`PAGEERROR: ${e.message || String(e)}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(`CONSOLE_ERROR: ${msg.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/stage.html?probe=1&storyboard=/storyboard-${slot}.json`);
    await page.evaluate(() => window.ready);

    for (const t of times) {
      const { report, dataUrl } = await page.evaluate(({ tt, label, color }) => {
        const rep = window.probeAt(tt);
        const src = document.getElementById('c');
        const out = document.createElement('canvas');
        out.width = 640;
        out.height = 394;
        const octx = out.getContext('2d');
        octx.fillStyle = '#0F172A';
        octx.fillRect(0, 0, 640, 34);
        octx.fillStyle = color;
        octx.beginPath();
        octx.arc(18, 17, 5, 0, Math.PI * 2);
        octx.fill();
        octx.fillStyle = '#FFFFFF';
        octx.font = 'bold 14px system-ui, -apple-system, sans-serif';
        octx.textBaseline = 'middle';
        octx.textAlign = 'left';
        octx.fillText(`CANDIDATE ${label}  \u00b7  t=${tt.toFixed(2)}s`, 32, 17.5);
        octx.drawImage(src, 0, 34, 640, 360);
        return { report: rep, dataUrl: out.toDataURL('image/png') };
      }, { tt: t, label: candidate.label, color: dotColor });

      errors.overlaps += (report.overlaps || []).length;
      errors.clipped += (report.clipped || []).length;
      errors.overflow += (report.overflow || []).length;
      errors.obstacleOverlap += (report.obstacleOverlap || []).length;
      if (hasSubtitles) errors.subtitleOverlap += (report.subtitleOverlap || []).length;
      tinyWarnings += (report.tiny || []).length;
      if (typeof report.renderMs === 'number' && Number.isFinite(report.renderMs) && report.renderMs > maxRenderMs) {
        maxRenderMs = report.renderMs;
      }
      frames.push(Buffer.from(dataUrl.split(',')[1], 'base64'));
    }
  } finally {
    await ctx.close();
  }

  errors.total = errors.overlaps + errors.clipped + errors.overflow + errors.subtitleOverlap + errors.obstacleOverlap;
  return {
    frames,
    meta: {
      label: candidate.label,
      source: candidate.source,
      type: candidate.scene.type || 'unknown',
      errors,
      tinyWarnings,
      maxRenderMs: Math.round(maxRenderMs * 100) / 100,
      pageErrors,
    },
  };
}

function fmtRow(name, a, b) {
  return `  ${name.padEnd(18)} | ${String(a).padStart(10)} | ${String(b).padStart(10)}`;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`Error: ${e.message}`);
    console.error('Usage: node compare-candidates.mjs <storyboard.json> --scene <idx> --alt <alt-scene.json> --out <compare.png> [--blind]');
    process.exit(2);
  }
  if (!args.sbPath || !Number.isInteger(args.sceneIdx) || !args.altPath || !args.outPath) {
    console.error('Usage: node compare-candidates.mjs <storyboard.json> --scene <idx> --alt <alt-scene.json> --out <compare.png> [--blind]');
    process.exit(2);
  }

  const sbAbs = path.resolve(args.sbPath);
  const altAbs = path.resolve(args.altPath);
  const outAbs = path.resolve(args.outPath);
  const metaAbs = `${outAbs}.meta.json`;
  const epDir = path.dirname(sbAbs);

  const sb = JSON.parse(fs.readFileSync(sbAbs, 'utf8'));
  if (!Array.isArray(sb.scenes) || args.sceneIdx < 0 || args.sceneIdx >= sb.scenes.length) {
    console.error(`Error: --scene ${args.sceneIdx} out of range [0, ${(sb.scenes || []).length - 1}]`);
    process.exit(2);
  }
  const origScene = sb.scenes[args.sceneIdx];
  const altRaw = JSON.parse(fs.readFileSync(altAbs, 'utf8'));
  if (!altRaw || typeof altRaw !== 'object' || Array.isArray(altRaw)) {
    console.error('Error: --alt file must contain a single scene JSON object.');
    process.exit(2);
  }
  const altScene = { ...altRaw };
  for (const key of INHERIT_FIELDS) {
    if (altScene[key] === undefined && origScene[key] !== undefined) altScene[key] = origScene[key];
  }

  const subtitles = loadSubtitles(sb, epDir);
  const hasSubtitles = Boolean(subtitles && subtitles.length > 0);
  const baseSb = hasSubtitles && !sb.subtitles ? { ...sb, subtitles } : sb;
  const sbOrig = { ...baseSb, scenes: [...baseSb.scenes] };
  const sbAlt = { ...baseSb, scenes: baseSb.scenes.map((sc, i) => (i === args.sceneIdx ? altScene : sc)) };

  const swap = args.blind ? Boolean(crypto.createHash('sha256').update(JSON.stringify(altScene)).digest()[0] & 1) : false;
  const left = swap
    ? { label: 'A', source: 'alternate', sb: sbAlt, scene: altScene }
    : { label: 'A', source: 'original', sb: sbOrig, scene: origScene };
  const right = swap
    ? { label: 'B', source: 'original', sb: sbOrig, scene: origScene }
    : { label: 'B', source: 'alternate', sb: sbAlt, scene: altScene };

  const leftJson = JSON.stringify(left.sb);
  const rightJson = JSON.stringify(right.sb);
  const times = [0.25, 0.60, 0.90].map((r) => (
    Math.round(Math.min(origScene.e - 0.1, Math.max(origScene.s + 0.35, origScene.s + (origScene.e - origScene.s) * r)) * 100) / 100
  ));

  const threeDir = process.env.THREE_DIR ? path.resolve(process.env.THREE_DIR) : null;
  const hasThreeDir = Boolean(threeDir && fs.existsSync(threeDir));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/storyboard-a.json' || u.pathname === '/storyboard-b.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(u.pathname === '/storyboard-a.json' ? leftJson : rightJson);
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
    const rel = u.pathname === '/' ? 'stage.html' : u.pathname.replace(/^\/+/, '');
    serveJailed(ENGINE_DIR, rel, res);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright-core');
  const exe = process.env.CHROME_PATH || undefined;

  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(path.dirname(outAbs), '.cmp-tmp-'));
  let browser;
  let resA;
  let resB;
  try {
    browser = await chromium.launch({
      executablePath: exe,
      headless: true,
      args: ['--font-render-hinting=none', '--force-color-profile=srgb', '--no-sandbox'],
    });
    resA = await runCandidate(browser, port, 'a', left, times, hasSubtitles);
    resB = await runCandidate(browser, port, 'b', right, times, hasSubtitles);
    const ordered = [
      resA.frames[0], resB.frames[0],
      resA.frames[1], resB.frames[1],
      resA.frames[2], resB.frames[2],
    ];
    ordered.forEach((buf, idx) => fs.writeFileSync(path.join(tmpDir, `_cmp_${idx}.png`), buf));
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-start_number', '0',
      '-i', path.join(tmpDir, '_cmp_%d.png'),
      '-vf', 'tile=2x3:padding=8:color=0x111111',
      '-frames:v', '1',
      outAbs,
    ]);
  } finally {
    if (browser) await browser.close();
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const meta = { sceneIdx: args.sceneIdx, blind: args.blind, times, left: resA.meta, right: resB.meta };
  fs.writeFileSync(metaAbs, `${JSON.stringify(meta, null, 2)}\n`);

  console.log(`Scene #${args.sceneIdx} comparison (${args.blind ? 'blind' : 'labeled'}) @ [${times.map((t) => `${t.toFixed(2)}s`).join(', ')}]`);
  console.log(fmtRow('Metric', 'CAND A', 'CAND B'));
  console.log(`  ${'-'.repeat(18)}-+-${'-'.repeat(10)}-+-${'-'.repeat(10)}`);
  if (!args.blind) console.log(fmtRow('source', resA.meta.source, resB.meta.source));
  console.log(fmtRow('type', resA.meta.type, resB.meta.type));
  console.log(fmtRow('errors (total)', resA.meta.errors.total, resB.meta.errors.total));
  console.log(fmtRow('  overlaps', resA.meta.errors.overlaps, resB.meta.errors.overlaps));
  console.log(fmtRow('  clipped', resA.meta.errors.clipped, resB.meta.errors.clipped));
  console.log(fmtRow('  overflow', resA.meta.errors.overflow, resB.meta.errors.overflow));
  console.log(fmtRow('  subtitleOverlap', resA.meta.errors.subtitleOverlap, resB.meta.errors.subtitleOverlap));
  console.log(fmtRow('  obstacleOverlap', resA.meta.errors.obstacleOverlap, resB.meta.errors.obstacleOverlap));
  console.log(fmtRow('tinyWarnings', resA.meta.tinyWarnings, resB.meta.tinyWarnings));
  console.log(fmtRow('maxRenderMs', resA.meta.maxRenderMs.toFixed(2), resB.meta.maxRenderMs.toFixed(2)));
  console.log(fmtRow('pageErrors', resA.meta.pageErrors.length, resB.meta.pageErrors.length));
  console.log(`Image: ${outAbs}`);
  console.log(`Meta:  ${metaAbs}`);
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
