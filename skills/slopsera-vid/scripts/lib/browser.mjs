// Serves the engine and one storyboard on 127.0.0.1, and opens it in headless Chromium with its sandbox on.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ENGINE_DIR = fileURLToPath(new URL('../engine', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

export async function launchChromium() {
  const { chromium } = await import('playwright-core');
  return chromium.launch({
    headless: true,
    // Playwright turns the sandbox off unless this is set.
    chromiumSandbox: true,
    args: [
      '--font-render-hinting=none',
      '--force-color-profile=srgb',
      ...(process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : []),
    ],
  });
}

function serve(storyboard, onUpload) {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && pathname === '/upload' && onUpload) {
      const parts = [];
      req.on('data', (c) => parts.push(c));
      req.on('end', () => {
        onUpload(Buffer.concat(parts));
        res.end('ok');
      });
      return;
    }
    if (pathname === '/storyboard.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(storyboard));
      return;
    }
    const file = path.join(ENGINE_DIR, path.basename(pathname));
    if (!MIME[path.extname(file)] || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Runs `use(page, origin)` with the stage loaded and ready. Fails on any error the page raises. */
export async function withStage(storyboard, { query = '', onUpload } = {}, use) {
  const server = await serve(storyboard, onUpload);
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await launchChromium();
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    let pageError = null;
    page.on('pageerror', (e) => (pageError ??= e));
    await page.goto(`${origin}/stage.html${query}`);
    await page.evaluate(() => window.ready);
    const result = await use(page, origin);
    if (pageError) throw pageError;
    return result;
  } finally {
    await browser?.close();
    server.close();
  }
}
