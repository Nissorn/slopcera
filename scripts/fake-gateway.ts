import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeCompile } from '../test/fakes/compile';

/**
 * A local stand-in for AI Gateway, for driving the real app in a browser. It reuses the scripted replies the
 * compile tests use (`test/fakes/compile.ts`), so a compile answers valid OCR pages, outline, lessons, quizzes,
 * and judge decisions built from each prompt's own chunk and block ids.
 *
 * Run it inside the container: `vite-node -c scripts/vite.config.ts scripts/fake-gateway.ts`.
 *
 * The Worker only follows an https upload target, so this serves TLS with a self-signed certificate for 127.0.0.1.
 * To point a dev server at it:
 *   1. Set `gateway.baseUrl` in `config/models.json` to `https://127.0.0.1:PORT/v1`. Do not commit it. `.dev.vars`
 *      cannot do this: it overrides only `bindings.secret()` bindings, and MODEL_REGISTRY is a JSON binding.
 *   2. Put dummy GEMINI_API_KEY, OPENROUTER_API_KEY, GOOGLE_CLIENT_ID, and GOOGLE_CLIENT_SECRET in `.dev.vars`.
 *   3. Start `astro dev` with `NODE_EXTRA_CA_CERTS` set to the CA file printed below. Miniflare reads that variable;
 *      workerd ignores `SSL_CERT_FILE`.
 * A PDF's OCR is skipped when `source_doc` already holds its sha256, so delete that row to exercise the OCR path again.
 *
 * Control endpoints:
 *   POST /__fake/limit?step=lesson&slug=step-size&seconds=20   answer 429 to that step for a while (every provider)
 *   POST /__fake/clear                                          drop all limits
 *   POST /__fake/delay?ms=3000                                  hold every model answer this long, to watch a job mid-run
 *   GET  /__fake/calls                                          the model calls so far, as JSON
 */
const PORT = Number(process.env.FAKE_GATEWAY_PORT ?? 9999);
const DIR = process.env.FAKE_GATEWAY_TLS_DIR ?? join(tmpdir(), 'slopcera-fake-gateway');
const CERT = join(DIR, 'cert.pem');
const KEY = join(DIR, 'key.pem');
const UPLOAD_PATH = '/__fake/upload';

if (!existsSync(CERT)) {
  mkdirSync(DIR, { recursive: true });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', KEY, '-out', CERT], { stdio: 'ignore' });
}

const fake = fakeCompile();
interface Limit { step: string; slug: string; until: number }
let limits: Limit[] = [];
let delayMs = Number(process.env.FAKE_GATEWAY_DELAY_MS ?? 0);

const STEP_BY_PROMPT = [
  ['You plan a short online course', 'outline'],
  ['You write one lesson', 'lesson'],
  ['You write multiple choice', 'quiz'],
] as const;

function limited(url: string, body: string): boolean {
  const now = Date.now();
  limits = limits.filter((l) => l.until > now);
  if (limits.length === 0) return false;
  const system = url.endsWith(':generateContent') ? '' : ((JSON.parse(body) as { messages: { content: string }[] }).messages[0]?.content ?? '');
  const step = STEP_BY_PROMPT.find(([prefix]) => system.startsWith(prefix))?.[1];
  return limits.some((l) => l.step === step && (l.slug === '' || body.includes(`(slug ${l.slug})`)));
}

const server = createServer({ key: readFileSync(KEY), cert: readFileSync(CERT) }, async (req, res) => {
  const url = new URL(req.url ?? '/', `https://127.0.0.1:${PORT}`);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  const send = (status: number, body: BodyInit | null, headers: Record<string, string> = {}) => {
    res.writeHead(status, headers);
    res.end(body === null ? undefined : typeof body === 'string' ? body : Buffer.from(body as ArrayBuffer));
  };

  if (url.pathname === '/__fake/limit') {
    limits.push({ step: url.searchParams.get('step') ?? '', slug: url.searchParams.get('slug') ?? '', until: Date.now() + Number(url.searchParams.get('seconds') ?? 20) * 1000 });
    return send(200, 'ok');
  }
  if (url.pathname === '/__fake/delay') {
    delayMs = Number(url.searchParams.get('ms') ?? 0);
    return send(200, 'ok');
  }
  if (url.pathname === '/__fake/clear') {
    limits = [];
    return send(200, 'ok');
  }
  if (url.pathname === '/__fake/calls') {
    return send(200, JSON.stringify(fake.calls.map(({ step, key, provider, model, turns }) => ({ step, key, provider, model, turns })), null, 1), { 'content-type': 'application/json' });
  }

  const text = raw.toString('utf8');
  if (delayMs > 0 && !url.pathname.startsWith('/__fake/upload')) await new Promise((r) => setTimeout(r, delayMs));
  let answer: Response;
  if (url.pathname === UPLOAD_PATH) {
    answer = await fetch('https://upload.fake.test/session', { method: 'POST' });
  } else {
    if (req.method === 'POST' && !url.pathname.endsWith('/upload/v1beta/files') && limited(url.pathname, text)) {
      console.log(`429 ${url.pathname}`);
      return send(429, '');
    }
    answer = await fetch(`https://gateway.ai.cloudflare.com${url.pathname}`, { method: req.method, headers: { 'content-type': 'application/json' }, body: text === '' ? undefined : text });
    if (answer.headers.has('x-goog-upload-url')) {
      const headers = new Headers(answer.headers);
      headers.set('x-goog-upload-url', `https://127.0.0.1:${PORT}${UPLOAD_PATH}`);
      answer = new Response(null, { status: answer.status, headers });
    }
  }
  const last = fake.calls.at(-1);
  console.log(`${answer.status} ${url.pathname}${last && url.pathname.endsWith('/compat/chat/completions') ? ` ${last.step}:${last.key}` : ''}`);
  send(answer.status, await answer.arrayBuffer(), Object.fromEntries(answer.headers));
});

server.listen(PORT, '127.0.0.1', () => console.log(`fake gateway on https://127.0.0.1:${PORT}/v1\nNODE_EXTRA_CA_CERTS=${CERT}`));
