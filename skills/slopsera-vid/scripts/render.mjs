#!/usr/bin/env node
// Renders a storyboard to a 1080p30 MP4: Chromium encodes the canvas with WebCodecs, ffmpeg adds the audio.
// Usage: render.mjs <storyboard.json> <output.mp4>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { withStage } from './lib/browser.mjs';

async function encodeVideo(sb, rawPath) {
  const fd = fs.openSync(rawPath, 'w');
  try {
    await withStage(sb, { onUpload: (bytes) => fs.writeSync(fd, bytes) }, (page, origin) =>
      page.evaluate(async ({ frames, fps, uploadUrl }) => {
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
          hardwareAcceleration: 'no-preference',
          avc: { format: 'annexb' },
        });

        for (let i = 0; i < frames; i++) {
          if (encErr) throw new Error(encErr);
          window.renderAt(i / fps);
          const frame = new VideoFrame(canvas, {
            timestamp: Math.round((i * 1_000_000) / fps),
            duration: Math.round(1_000_000 / fps),
          });
          encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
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
      }, { frames: Math.round(sb.duration * sb.fps), fps: sb.fps, uploadUrl: `${origin}/upload` }),
    );
  } finally {
    fs.closeSync(fd);
  }
}

function mux(rawPath, audioPath, fps, outMp4) {
  execFileSync('ffmpeg', [
    '-y', '-v', 'error',
    '-fflags', '+genpts', '-r', String(fps), '-f', 'h264', '-i', rawPath,
    '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-c:v', 'copy',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-shortest', '-movflags', '+faststart',
    outMp4,
  ], { stdio: 'inherit' });
}

function verify(outMp4, duration) {
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,size:stream=codec_name,codec_type,width,height,r_frame_rate',
    '-of', 'json', outMp4,
  ], { encoding: 'utf8' }));
  const video = probe.streams.find((s) => s.codec_type === 'video');
  const audio = probe.streams.find((s) => s.codec_type === 'audio');
  const got = Number(probe.format.duration);
  if (!video || !audio || Math.abs(got - duration) > 2) {
    throw new Error(`the MP4 failed its check: video=${video?.codec_name} audio=${audio?.codec_name} duration=${got}s, expected ${duration}s`);
  }
  const volume = spawnSync('ffmpeg', ['-hide_banner', '-i', outMp4, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const mean = /mean_volume:\s*(-inf|-?[\d.]+)\s*dB/.exec(volume.stderr ?? '')?.[1];
  if (mean === undefined || mean === '-inf' || Number(mean) < -70) throw new Error(`the MP4 audio is silent (mean_volume ${mean} dB)`);
  console.log(
    `DONE ${outMp4}\n  ${video.codec_name} ${video.width}x${video.height} @ ${video.r_frame_rate}, ${audio.codec_name} audio at ${mean} dB, ` +
    `${got.toFixed(2)}s, ${(Number(probe.format.size) / 1048576).toFixed(2)} MB`,
  );
}

const [sbArg, outArg] = process.argv.slice(2);
if (!sbArg || !outArg) {
  console.error('Usage: render.mjs <storyboard.json> <output.mp4>');
  process.exit(2);
}
const sbPath = path.resolve(sbArg);
const outMp4 = path.resolve(outArg);
const sb = JSON.parse(fs.readFileSync(sbPath, 'utf8'));
const audioPath = path.resolve(path.dirname(sbPath), sb.audioPath ?? '');
if (!sb.audioPath || !fs.existsSync(audioPath)) {
  console.error(`Audio file not found: ${sb.audioPath}. Run voice.mjs first.`);
  process.exit(1);
}

fs.mkdirSync(path.dirname(outMp4), { recursive: true });
const rawPath = `${outMp4}.h264`;
try {
  await encodeVideo(sb, rawPath);
  mux(rawPath, audioPath, sb.fps, outMp4);
} finally {
  fs.rmSync(rawPath, { force: true });
}
verify(outMp4, sb.duration);
