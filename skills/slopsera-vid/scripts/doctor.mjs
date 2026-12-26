#!/usr/bin/env node
// Says what is missing before a video is made.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchChromium } from './lib/browser.mjs';

const skill = fileURLToPath(new URL('..', import.meta.url));
let missing = 0;
function report(ok, what, fix) {
  console.log(`${ok ? 'ok     ' : 'MISSING'} ${what}${ok ? '' : `\n        ${fix}`}`);
  if (!ok) missing += 1;
}
const runs = (command, args) => spawnSync(command, args, { stdio: 'ignore' }).status === 0;

report(process.platform === 'darwin' && process.arch === 'arm64', 'an Apple Silicon Mac', 'Only Apple Silicon Macs are supported.');
report(Number(process.versions.node.split('.')[0]) >= 22, `Node 22 or newer (this is ${process.versions.node})`, 'Install a newer Node.');
report(runs('ffmpeg', ['-version']), 'ffmpeg', 'brew install ffmpeg');
report(runs('ffprobe', ['-version']), 'ffprobe', 'brew install ffmpeg');
report(runs('say', ['-v', '?']), 'say, for text-to-speech (not needed with your own recordings)', 'say is part of macOS.');

let packageFound = true;
try {
  await import('playwright-core');
} catch {
  packageFound = false;
}
report(packageFound, 'playwright-core', `cd "${skill}" && npm ci`);
if (packageFound) {
  let error = '';
  try {
    await (await launchChromium()).close();
  } catch (e) {
    error = e.message.split('\n')[0];
  }
  report(!error, 'headless Chromium with its sandbox', `cd "${skill}" && npx playwright-core install chromium-headless-shell\n        ${error}`);
}

process.exit(missing ? 1 : 0);
