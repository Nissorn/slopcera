#!/usr/bin/env node
// Parallel chapter-chunked WebCodecs H.264 renderer (1080p30) with hashed disk caching + BT.709 FFmpeg finalize.
// Usage:
//   render.mjs <storyboard.json> <output.mp4> [--workers 3] [--chunk-sec 180] [--contact-sheets <dir>]
//              [--normalize-audio] [--sfx] [--preview]

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENGINE_DIR = path.join(__dirname, 'engine');
const CACHE_DIR = path.resolve(process.cwd(), 'build', 'cache');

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

function parseArgs(argv) {
  const args = {
    workers: 3,
    chunkSec: 180,
    contactDir: null,
    normalizeAudio: false,
    sfx: false,
    preview: false,
    pos: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--workers') args.workers = Math.max(1, Number(argv[++i]));
    else if (a === '--chunk-sec') args.chunkSec = Math.max(30, Number(argv[++i]));
    else if (a === '--contact-sheets') args.contactDir = path.resolve(argv[++i]);
    else if (a === '--normalize-audio') args.normalizeAudio = true;
    else if (a === '--sfx') args.sfx = true;
    else if (a === '--preview') args.preview = true;
    else args.pos.push(a);
  }
  return args;
}

// Playwright's own headless shell, unless CHROME_PATH names another browser.
function findExecutable() {
  return process.env.CHROME_PATH || undefined;
}

function walkFilesSorted(rootDir, baseDir = rootDir, out = []) {
  for (const ent of fs.readdirSync(baseDir, { withFileTypes: true })) {
    const full = path.join(baseDir, ent.name);
    if (ent.isDirectory()) {
      walkFilesSorted(rootDir, full, out);
    } else if (ent.isFile()) {
      out.push(path.relative(rootDir, full).split(path.sep).join('/'));
    }
  }
  return out.sort();
}

function engineDigest() {
  const h = crypto.createHash('sha256');
  // Recursively hash every engine file so any nested edit invalidates chunks.
  for (const rel of walkFilesSorted(ENGINE_DIR)) {
    h.update(rel);
    h.update(fs.readFileSync(path.join(ENGINE_DIR, rel)));
  }
  return h.digest('hex').slice(0, 10);
}

function loadStoryboard(sbPath) {
  const sb = JSON.parse(fs.readFileSync(sbPath, 'utf8'));
  if ((!Array.isArray(sb.subtitles) || sb.subtitles.length === 0) && sb.subtitlesFile) {
    const subPath = path.resolve(path.dirname(sbPath), sb.subtitlesFile);
    if (fs.existsSync(subPath)) {
      const raw = JSON.parse(fs.readFileSync(subPath, 'utf8'));
      sb.subtitles = Array.isArray(raw) ? raw : (raw.segments || []);
    }
  }
  return sb;
}

function buildChunks(sb, fps, targetSec, epDir) {
  const totalFrames = Math.round(sb.duration * fps);
  const scenes = sb.scenes;
  const eng = engineDigest();
  const resolvedEp = epDir ? path.resolve(epDir) : null;
  const chunks = [];
  let curStartFrame = 0;
  let idx = 0;

  while (curStartFrame < totalFrames) {
    const idealEndSec = (curStartFrame / fps) + targetSec;
    let endFrame = totalFrames;
    if (idealEndSec < sb.duration - 25) {
      // Snap cleanly to nearest scene boundary so transitions never split unnecessarily
      const bestScene = scenes.find((s) => s.e >= idealEndSec);
      const snapSec = bestScene ? bestScene.e : idealEndSec;
      endFrame = Math.min(totalFrames, Math.round(snapSec * fps));
    }
    if (endFrame <= curStartFrame) endFrame = Math.min(totalFrames, curStartFrame + fps * 30);

    const startSec = curStartFrame / fps;
    const endSec = endFrame / fps;
    // Widen overlap margin to 0.5s to cover 0.35s crossdissolve/slide transitions.
    const overlapping = scenes.filter((s) => s.e > startSec - 0.5 && s.s < endSec + 0.5);
    const overlappingSubs = Array.isArray(sb.subtitles)
      ? sb.subtitles.filter((sub) => sub.end > startSec - 0.2 && sub.start < endSec + 0.2)
      : [];
    const hasher = crypto
      .createHash('sha256')
      .update(eng)
      .update(JSON.stringify({ startFrame: curStartFrame, endFrame, scenes: overlapping, subtitles: overlappingSubs }));
    if (resolvedEp) {
      const hashEpFile = (rel) => {
        if (typeof rel !== 'string' || !rel || path.isAbsolute(rel)) return;
        const full = path.resolve(resolvedEp, rel);
        if (full.startsWith(resolvedEp + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
          hasher.update(rel);
          hasher.update(fs.readFileSync(full));
        }
      };
      for (const s of overlapping) {
        if (typeof s.module === 'string') hashEpFile(s.module);
        if (Array.isArray(s.assets)) {
          for (const a of s.assets) {
            if (typeof a === 'string') hashEpFile(a);
          }
        }
      }
    }
    const hash = hasher.digest('hex').slice(0, 12);

    chunks.push({
      idx: idx++,
      startFrame: curStartFrame,
      endFrame,
      frameCount: endFrame - curStartFrame,
      duration: (endFrame - curStartFrame) / fps,
      hash,
      rawPath: path.join(CACHE_DIR, `chunk_${String(idx - 1).padStart(2, '0')}_${hash}.h264`),
      mp4Path: path.join(CACHE_DIR, `chunk_${String(idx - 1).padStart(2, '0')}_${hash}.mp4`),
    });
    curStartFrame = endFrame;
  }
  return chunks;
}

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

function startServer(sbJson, epDir) {
  const uploadFds = new Map();
  const resolvedEpDir = epDir ? path.resolve(epDir) : null;
  const threeDir = process.env.THREE_DIR ? path.resolve(process.env.THREE_DIR) : null;
  const hasThreeDir = Boolean(threeDir && fs.existsSync(threeDir));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && u.pathname === '/upload') {
      const id = u.searchParams.get('id');
      const fd = uploadFds.get(id);
      if (!fd) { res.writeHead(404); res.end('no stream'); return; }
      const parts = [];
      req.on('data', (c) => parts.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(parts);
        fs.writeSync(fd, buf);
        res.writeHead(200);
        res.end(String(buf.length));
      });
      return;
    }

    if (u.pathname === '/storyboard.json') {
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
      res.end(sbJson);
      return;
    }

    if (u.pathname.startsWith('/episode/')) {
      if (!resolvedEpDir) { res.writeHead(404); res.end('Not found'); return; }
      serveJailed(resolvedEpDir, u.pathname.slice('/episode/'.length), res);
      return;
    }

    if (hasThreeDir && u.pathname.startsWith('/vendor/three/')) {
      serveJailed(threeDir, u.pathname.slice('/vendor/three/'.length), res);
      return;
    }

    const rel = u.pathname === '/' ? 'stage.html' : u.pathname.replace(/^\/+/, '');
    serveJailed(ENGINE_DIR, rel, res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, uploadFds });
    });
  });
}

async function renderChunk(page, port, uploadFds, chunk, fps, getFatalError) {
  const t0 = performance.now();
  const id = String(chunk.idx);
  const fd = fs.openSync(chunk.rawPath, 'w');
  uploadFds.set(id, fd);

  try {
    const fatalBefore = getFatalError();
    if (fatalBefore) throw fatalBefore;
    await page.evaluate(async ({ startFrame, endFrame, fps, uploadUrl }) => {
      const canvas = document.getElementById('c');
      let pending = [];
      let pendingBytes = 0;
      let encErr = null;

      async function flushUpload() {
        if (!pending.length) return;
        const merged = new Uint8Array(pendingBytes);
        let off = 0;
        for (const a of pending) { merged.set(a, off); off += a.byteLength; }
        pending = [];
        pendingBytes = 0;
        const r = await fetch(uploadUrl, { method: 'POST', body: merged });
        if (!r.ok) throw new Error(`upload failed ${r.status}`);
      }

      const encoder = new VideoEncoder({
        output: (c) => {
          const buf = new Uint8Array(c.byteLength);
          c.copyTo(buf);
          pending.push(buf);
          pendingBytes += buf.byteLength;
        },
        error: (e) => { encErr = e.message || String(e); },
      });

      encoder.configure({
        codec: 'avc1.640028',
        width: 1920,
        height: 1080,
        bitrate: 4_500_000,
        bitrateMode: 'variable',
        framerate: fps,
        hardwareAcceleration: 'prefer-hardware',
        avc: { format: 'annexb' },
      });

      for (let i = startFrame; i < endFrame; i++) {
        if (encErr) throw new Error(encErr);
        if (window.__captureFatalError) throw new Error(`pageerror: ${window.__captureFatalError}`);
        window.renderAt(i / fps);
        if (window.__captureFatalError) throw new Error(`pageerror: ${window.__captureFatalError}`);
        const localIdx = i - startFrame;
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round((localIdx * 1_000_000) / fps),
          duration: Math.round(1_000_000 / fps),
        });
        encoder.encode(frame, { keyFrame: localIdx % (fps * 2) === 0 });
        frame.close();

        while (encoder.encodeQueueSize > 3) {
          await new Promise((r) => encoder.addEventListener('dequeue', r, { once: true }));
        }
        if (pendingBytes >= 4 * 1024 * 1024) await flushUpload();
      }

      await encoder.flush();
      encoder.close();
      await flushUpload();
      if (encErr) throw new Error(encErr);
    }, {
      startFrame: chunk.startFrame,
      endFrame: chunk.endFrame,
      fps,
      uploadUrl: `http://127.0.0.1:${port}/upload?id=${id}`,
    });
    const fatalAfter = getFatalError();
    if (fatalAfter) throw fatalAfter;
  } finally {
    fs.closeSync(fd);
    uploadFds.delete(id);
  }

  // Pass 1: wrap raw Annex B H.264 with explicit 30fps rate & BT.709 color tags
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-fflags', '+genpts',
    '-r', String(fps),
    '-f', 'h264',
    '-i', chunk.rawPath,
    '-c', 'copy',
    '-r', String(fps),
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    '-color_primaries', 'bt709',
    '-color_trc', 'bt709',
    '-colorspace', 'bt709',
    '-color_range', 'tv',
    chunk.mp4Path,
  ]);
  fs.unlinkSync(chunk.rawPath);

  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration,size', '-of', 'json', chunk.mp4Path,
  ], { encoding: 'utf8' }));
  const gotDur = Number(probe.format.duration);
  if (Math.abs(gotDur - chunk.duration) > 0.5) {
    throw new Error(`Chunk ${chunk.idx} duration mismatch: got ${gotDur.toFixed(2)}s vs expect ${chunk.duration.toFixed(2)}s`);
  }

  const dt = (performance.now() - t0) / 1000;
  console.log(
    `[CHUNK ${String(chunk.idx).padStart(2, '0')}] ${chunk.frameCount}f (${chunk.duration.toFixed(1)}s) ` +
    `rendered in ${dt.toFixed(1)}s (${(chunk.frameCount / dt).toFixed(1)} fps) -> ${(Number(probe.format.size) / 1048576).toFixed(1)} MB`
  );
}

function generateContactSheets(finalMp4, duration, contactDir, scenes) {
  fs.mkdirSync(contactDir, { recursive: true });
  const acts = 6;
  const segDur = duration / acts;
  const created = [];
  for (let i = 0; i < acts; i++) {
    const start = i * segDur;
    const outPng = path.join(contactDir, `contact-act-${i + 1}.png`);
    const sampleFps = (12 / segDur).toFixed(5);
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-ss', start.toFixed(2),
      '-t', segDur.toFixed(2),
      '-i', finalMp4,
      '-vf', `fps=${sampleFps},scale=640:360,tile=4x3`,
      '-frames:v', '1',
      outPng,
    ]);
    created.push(outPng);
  }

  // Also grab 6 direct MP4 cue frames across the video into sync-check-grid.png (3x2)
  const cues = [];
  for (let k = 0; k < 6; k++) {
    const target = ((k + 0.5) / 6) * duration;
    const sc = Array.isArray(scenes)
      ? (scenes.find((x) => target >= x.s && target < x.e) || scenes[scenes.length - 1])
      : null;
    const cue = sc && Array.isArray(sc.steps) && sc.steps.length > 0
      ? Math.min(sc.e - 0.5, sc.steps[Math.min(1, sc.steps.length - 1)] + 1.0)
      : target;
    cues.push(Math.max(0.5, Math.min(duration - 0.5, cue)));
  }
  const tmpFrames = [];
  cues.forEach((ts, idx) => {
    const f = path.join(contactDir, `_sync_${idx}.png`);
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-ss', ts.toFixed(2),
      '-i', finalMp4,
      '-frames:v', '1',
      '-vf', 'scale=640:360',
      f,
    ]);
    tmpFrames.push(f);
  });
  const syncGrid = path.join(contactDir, 'sync-check-grid.png');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-i', path.join(contactDir, '_sync_%d.png'),
    '-vf', 'tile=3x2',
    syncGrid,
  ]);
  tmpFrames.forEach((f) => fs.unlinkSync(f));
  console.log(`Sync grid cues (s): ${cues.map((c) => c.toFixed(1)).join(', ')} -> ${syncGrid}`);
  created.push(syncGrid);

  // Export 1:1 text sharpness crop from first custom/technical scene (fallback: scene 0)
  const focusTypes = new Set([
    'custom',
    'equation_dissection',
    'math_code_split',
    'circuit_signal_lab',
    'arch_dataflow',
    'worked_derivation',
  ]);
  const cropScene = Array.isArray(scenes) && scenes.length > 0
    ? (scenes.find((x) => focusTypes.has(x.type)) || scenes[0])
    : { s: 0, e: duration };
  const cropTs = Math.max(0.5, Math.min(duration - 0.5, cropScene.s + (cropScene.e - cropScene.s) * 0.65));
  const cropPng = path.join(contactDir, 'crop-1to1-text.png');
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-ss', cropTs.toFixed(2),
    '-i', finalMp4,
    '-frames:v', '1',
    '-vf', 'crop=960:540:480:160',
    cropPng,
  ]);
  console.log(`1:1 text crop @ ${cropTs.toFixed(1)}s -> ${cropPng}`);
  created.push(cropPng);
  return created;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.preview) {
    if (args.pos.length < 1) {
      console.error('Usage: render.mjs <storyboard.json> --preview');
      process.exit(2);
    }
    const sbPath = path.resolve(args.pos[0]);
    const epDir = path.dirname(sbPath);
    const sb = loadStoryboard(sbPath);
    const { server, port } = await startServer(JSON.stringify(sb), epDir);
    console.log(`Preview URL: http://127.0.0.1:${port}/stage.html?storyboard=/storyboard.json`);
    await new Promise((resolve) => {
      process.on('SIGINT', () => {
        server.close(() => resolve());
      });
    });
    process.exit(0);
  }

  if (args.pos.length < 2) {
    console.error('Usage: render.mjs <storyboard.json> <output.mp4> [--workers 3] [--chunk-sec 180] [--contact-sheets <dir>] [--normalize-audio] [--sfx] [--preview]');
    process.exit(2);
  }

  const sbPath = path.resolve(args.pos[0]);
  const epDir = path.dirname(sbPath);
  const outMp4 = path.resolve(args.pos[1]);
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const sb = loadStoryboard(sbPath);
  const sbJson = JSON.stringify(sb);
  const fps = sb.fps || 30;
  const chunks = buildChunks(sb, fps, args.chunkSec, epDir);
  const toRender = chunks.filter((c) => !fs.existsSync(c.mp4Path));
  console.log(`Storyboard duration=${sb.duration}s | ${chunks.length} chunks (${chunks.length - toRender.length} cached, ${toRender.length} to render) | workers=${args.workers} | subtitles=${Array.isArray(sb.subtitles) ? sb.subtitles.length : 0}`);

  const tStart = performance.now();
  if (toRender.length > 0) {
    const { server, port, uploadFds } = await startServer(sbJson, epDir);
    const executablePath = findExecutable();
    console.log(`Using Chromium: ${executablePath ?? 'the Playwright headless shell'}`);

    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: [
        '--use-angle=metal',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--font-render-hinting=none',
        '--force-color-profile=srgb',
        '--no-sandbox',
      ],
    });

    try {
      const workerCount = Math.min(args.workers, toRender.length);
      const queue = [...toRender];
      const workers = Array.from({ length: workerCount }, async (_, wIdx) => {
        const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        let fatalPageError = null;
        page.on('pageerror', (err) => {
          fatalPageError = fatalPageError || err;
          console.error(`[Worker ${wIdx + 1}] PAGEERROR:`, err.message || String(err));
        });
        await page.addInitScript(() => {
          window.__captureFatalError = null;
          window.addEventListener('error', (e) => {
            window.__captureFatalError = window.__captureFatalError || (e.error?.message || e.message || String(e));
          });
          window.addEventListener('unhandledrejection', (e) => {
            window.__captureFatalError = window.__captureFatalError || (e.reason?.message || String(e.reason || e));
          });
        });
        await page.goto(`http://127.0.0.1:${port}/stage.html?capture=1&storyboard=/storyboard.json`, { waitUntil: 'domcontentloaded' });
        await page.evaluate(() => window.ready);
        if (fatalPageError) throw fatalPageError;
        while (queue.length > 0) {
          const chunk = queue.shift();
          if (!chunk) break;
          await renderChunk(page, port, uploadFds, chunk, fps, () => fatalPageError);
        }
        await ctx.close();
        console.log(`Worker ${wIdx + 1} finished.`);
      });
      await Promise.all(workers);
    } finally {
      await browser.close();
      server.close();
    }
  }

  // Pass 2: concat all cached MP4 chunks losslessly & mux audio track
  const listPath = path.join(CACHE_DIR, 'concat_list.txt');
  fs.writeFileSync(listPath, chunks.map((c) => `file '${c.mp4Path}'`).join('\n') + '\n', 'utf8');

  const hasAudio = Boolean(sb.audioPath) && fs.existsSync(sb.audioPath);
  let sfxWav = null;
  if (args.sfx) {
    const sfxScript = path.join(__dirname, 'sfx.py');
    const sfxHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(sfxScript))
      .update(JSON.stringify({
        duration: sb.duration,
        scenes: sb.scenes.map((s) => ({ s: s.s, e: s.e, type: s.type, steps: s.steps, sfx: s.sfx })),
      }))
      .digest('hex')
      .slice(0, 12);
    sfxWav = path.join(CACHE_DIR, `sfx_${sfxHash}.wav`);
    if (!fs.existsSync(sfxWav)) {
      console.log(`Generating procedural SFX bed -> ${sfxWav}`);
      execFileSync('uvx', ['--python', '3.12', '--with', 'numpy', 'python', sfxScript, sbPath, sfxWav], { stdio: 'inherit' });
    } else {
      console.log(`Using cached SFX bed -> ${sfxWav}`);
    }
  }

  const loudnorm = 'loudnorm=I=-14:TP=-1.5:LRA=11';
  let ffmpegArgs;
  if (hasAudio && !args.normalizeAudio && !args.sfx) {
    console.log('Concatenating chunks and muxing original audio losslessly...');
    ffmpegArgs = [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-i', sb.audioPath,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy', '-c:a', 'copy',
      '-shortest', '-movflags', '+faststart',
      outMp4,
    ];
  } else if (hasAudio && args.sfx) {
    console.log(`Concatenating chunks, mixing narration + SFX${args.normalizeAudio ? ' (loudnorm)' : ''}...`);
    const fc = `[1:a][2:a]amix=inputs=2:duration=first:dropout_transition=0${args.normalizeAudio ? `,${loudnorm}` : ''}[aout]`;
    ffmpegArgs = [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-i', sb.audioPath,
      '-i', sfxWav,
      '-filter_complex', fc,
      '-map', '0:v:0', '-map', '[aout]',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
      '-shortest', '-movflags', '+faststart',
      outMp4,
    ];
  } else if (!hasAudio && args.sfx) {
    console.log(`No audioPath found: concatenating chunks with SFX bed${args.normalizeAudio ? ' (loudnorm)' : ''}...`);
    ffmpegArgs = [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-i', sfxWav,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy',
      ...(args.normalizeAudio ? ['-af', loudnorm] : []),
      '-c:a', 'aac', '-b:a', '192k',
      '-shortest', '-movflags', '+faststart',
      outMp4,
    ];
  } else if (hasAudio && !args.sfx && args.normalizeAudio) {
    console.log('Concatenating chunks and normalizing original audio (loudnorm)...');
    ffmpegArgs = [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-i', sb.audioPath,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy',
      '-af', loudnorm,
      '-c:a', 'aac', '-b:a', '192k',
      '-shortest', '-movflags', '+faststart',
      outMp4,
    ];
  } else {
    console.log('No audioPath found: concatenating chunks with a silent AAC track (sample/preview storyboard).');
    ffmpegArgs = [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0', '-i', listPath,
      '-f', 'lavfi', '-t', String(sb.duration), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '96k',
      '-shortest', '-movflags', '+faststart',
      outMp4,
    ];
  }
  execFileSync('ffmpeg', ffmpegArgs);

  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,size:stream=codec_name,codec_type,width,height,r_frame_rate',
    '-of', 'json',
    outMp4,
  ], { encoding: 'utf8' }));

  const vStream = probe.streams.find((s) => s.codec_type === 'video');
  const aStream = probe.streams.find((s) => s.codec_type === 'audio');
  const finalDur = Number(probe.format.duration);
  const mb = (Number(probe.format.size) / 1048576).toFixed(2);
  const wallSec = (performance.now() - tStart) / 1000;

  if (args.contactDir) {
    console.log(`Generating 6 act contact sheets + sync grid + 1:1 text crop -> ${args.contactDir}`);
    generateContactSheets(outMp4, finalDur, args.contactDir, sb.scenes);
  }

  console.log(
    `\nDONE ${outMp4}\n` +
    `  Video: ${vStream?.codec_name} ${vStream?.width}x${vStream?.height} @ ${vStream?.r_frame_rate}\n` +
    `  Audio: ${aStream?.codec_name || 'MISSING'}\n` +
    `  Duration: ${finalDur.toFixed(2)}s (expect ${sb.duration.toFixed(2)}s)\n` +
    `  Size: ${mb} MB | Wall time: ${wallSec.toFixed(1)}s`
  );

  if (!aStream || Math.abs(finalDur - sb.duration) > 2.0) {
    console.error('FAIL: final MP4 failed audio/duration verification.');
    process.exit(1);
  }

  // master.check read-back volume verification
  if (hasAudio || args.sfx) {
    let stderrText = '';
    try {
      const vol = spawnSync('ffmpeg', [
        '-hide_banner', '-i', outMp4, '-af', 'volumedetect', '-f', 'null', '-',
      ], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] });
      stderrText = vol.stderr || '';
      if (vol.status !== 0) {
        console.warn(`WARN: volumedetect exited with status ${vol.status}`);
      }
    } catch (e) {
      console.warn(`WARN: volumedetect check failed: ${e.message}`);
    }
    const m = stderrText.match(/mean_volume:\s*(-inf|-?\d+(?:\.\d+)?)\s*dB/);
    if (m) {
      const meanVol = m[1] === '-inf' ? -Infinity : Number(m[1]);
      console.log(`  Audio mean_volume: ${m[1]} dB`);
      if (meanVol < -70) {
        console.error(`FAIL: final MP4 audio mean_volume ${m[1]} dB < -70 dB (silent/broken mux).`);
        process.exit(1);
      }
    } else {
      console.warn('WARN: could not parse mean_volume from ffmpeg volumedetect output.');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
