#!/usr/bin/env node
// Makes the audio for a narration script, one clip for each line, and builds the storyboard from the clip lengths.
// Usage: voice.mjs <folder> [--takes <folder of your recordings> | --tts] [--voice <macOS voice>]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { EQUATION_CUE, screenChanges, speech } from './lib/narration.mjs';
import { storyboardFrom } from './lib/storyboard.mjs';
import { speechFile, ttsConfig } from './lib/tts.mjs';

const RATE = 48_000;
const BYTES_PER_SEC = RATE * 2;
const TAKE_TYPES = ['.wav', '.m4a', '.mp3', '.aiff', '.aif', '.caf', '.flac'];

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

/** Mono 16-bit samples of any audio file ffmpeg reads. */
const decode = (file) =>
  execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 512 * 1024 * 1024 });

function wav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(BYTES_PER_SEC, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { takes: { type: 'string' }, tts: { type: 'boolean' }, voice: { type: 'string' } } });
if (!positionals[0]) {
  console.error('Usage: voice.mjs <folder> [--takes <folder> | --tts] [--voice <name>]');
  process.exit(2);
}
if (values.takes && values.tts) fail('Use --takes or --tts, not both.');
const folder = path.resolve(positionals[0]);
const narration = JSON.parse(fs.readFileSync(path.join(folder, 'narration.json'), 'utf8'));
const lessonFile = path.join(folder, 'lesson.json');
if (!fs.existsSync(lessonFile)) fail(`${lessonFile} is missing. Run narration.mjs again: --force replaces narration.json, so copy your "say" text first.`);
const changed = screenChanges(narration, JSON.parse(fs.readFileSync(lessonFile, 'utf8')));
if (changed.length) {
  fail(`The on-screen text of ${changed.join(', ')} is not the lesson's own, so it would show unchecked text. Put back "title", "sentence", or "equation" and edit only "say", or delete the line.`);
}
const spoken = narration.lines.filter((l) => l.say.trim());

const unread = spoken.filter((l) => /[$\\]/.test(l.say));
if (unread.length) fail(`Write the spoken words in place of the math in "say": ${unread.map((l) => l.id).join(', ')}`);

const edited = narration.lines.filter((l) => l.say !== (l.sentence !== undefined ? speech(l.sentence) : l.equation !== undefined ? EQUATION_CUE : null));
if (edited.length) console.log(`Your own words, not slop checked: ${edited.map((l) => l.id).join(', ')}`);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'slopsera-vid-'));
const clips = new Map();
try {
  if (values.takes) {
    const takes = fs.readdirSync(values.takes);
    const takeFor = (id) => takes.find((f) => path.parse(f).name === id && TAKE_TYPES.includes(path.extname(f).toLowerCase()));
    const missing = spoken.filter((l) => !takeFor(l.id));
    if (missing.length) fail(`No recording in ${values.takes} for:\n${missing.map((l) => `  ${l.id}: ${l.say}`).join('\n')}`);
    for (const l of spoken) clips.set(l.id, decode(path.join(values.takes, takeFor(l.id))));
  } else if (values.tts) {
    const envFile = fileURLToPath(new URL('../.env', import.meta.url));
    if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
    try {
      const config = ttsConfig({ ...process.env, ...(values.voice && { TTS_VOICE: values.voice }) });
      console.log(`Speech from ${config.base} (${config.model}, ${config.voice}). The "say" text is sent there.`);
      for (const l of spoken) clips.set(l.id, decode(await speechFile(config, l.say, path.join(folder, 'tts'))));
    } catch (e) {
      // `finally` does not run after process.exit, so the temporary folder is removed here.
      fs.rmSync(temp, { recursive: true, force: true });
      fail(e.message);
    }
  } else {
    for (const l of spoken) {
      const file = path.join(temp, `${l.id.replace(/\W/g, '')}.aiff`);
      // The words go in on stdin, so a line that starts with "-" is not read as an option.
      execFileSync('say', [...(values.voice ? ['-v', values.voice] : []), '-o', file, '-f', '-'], { input: l.say.replace(/\[\[|\]\]/g, '') });
      clips.set(l.id, decode(file));
    }
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

const storyboard = storyboardFrom(narration, new Map([...clips].map(([id, pcm]) => [id, pcm.length / BYTES_PER_SEC])));
const audio = Buffer.alloc(Math.round(storyboard.duration * RATE) * 2);
for (const scene of storyboard.scenes) {
  scene.items?.forEach((item, i) => clips.get(item.id)?.copy(audio, Math.round(scene.steps[i] * RATE) * 2));
}
fs.writeFileSync(path.join(folder, 'narration.wav'), wav(audio));
fs.writeFileSync(path.join(folder, 'storyboard.json'), `${JSON.stringify(storyboard, null, 2)}\n`);
console.log(`${storyboard.duration}s, ${storyboard.scenes.length} scenes -> ${path.join(folder, 'storyboard.json')}`);
