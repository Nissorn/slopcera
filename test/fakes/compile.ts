import { vi } from 'vitest';

/**
 * A scripted model provider for compile tests, installed as the global fetch so Workflow steps reach it. Every step
 * has a default responder that answers valid JSON built from the request, so a test scripts only what it changes:
 * `fake.script(step, key, ...replies)` queues replies that run before the default, in order, whichever provider asks.
 * The key is the lesson slug for `lesson` and `quiz`, the doc's sha8 for `ocr`, and `''` for `outline` and `judge`.
 * Other URLs go to the fetch that was global when the fake was installed, such as the Google sign-in fake.
 */
export type CompileStep = 'ocr' | 'outline' | 'lesson' | 'quiz' | 'judge';
export type Provider = 'gemini' | 'openrouter';

export interface ModelCall {
  step: CompileStep;
  key: string;
  provider: Provider;
  url: string;
  /** The model the request named: the compat `model` field (`{gatewayProvider}/{model}`), or the model in a `generateContent` URL. */
  model: string;
  /** Every message's text joined, for steps that read the prompt. Repairs carry the issues here. */
  text: string;
  /** The number of messages sent. A first request has two (system and user); each repair adds two. */
  turns: number;
}

export type Reply =
  | { status: 200; json: unknown; usage?: { input: number; output: number } }
  | { status: 429 }
  | { status: 500 }
  /** Holds the request until the promise settles, then answers with the default. */
  | { hold: Promise<unknown> }
  | ((call: ModelCall) => { status: 200; json: unknown; usage?: { input: number; output: number } });

export const reply = (json: unknown, usage = USAGE): Reply => ({ status: 200, json, usage });
export const limited: Reply = { status: 429 };
export const broken: Reply = { status: 500 };

/** A reply that waits for `release()`, so a test can read the job while a model call is outstanding. */
export function hold(): { reply: Reply; release: () => void } {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  return { reply: { hold: held }, release };
}

const USAGE = { input: 120, output: 40 };
const UPLOAD_TARGET = 'https://upload.fake.test/session';
const CHUNK_ID = /[0-9a-f]{8}-p\d+-c\d+/g;

const listAfter = (label: string, text: string) =>
  (new RegExp(`${label}: ([^\\n]*)\\.`).exec(text)?.[1] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '' && s !== 'none');

/** Two lessons over the first two chunks of the sources. */
export function defaultOutline(call: ModelCall) {
  const chunks = [...new Set(call.text.match(CHUNK_ID) ?? [])];
  if (chunks.length === 0) throw new Error('the outline prompt shows no chunk ids');
  return {
    title: 'Gradient Descent, Step by Step',
    summary: 'Learners can explain how gradient descent picks each step.',
    tags: ['optimization'],
    lessons: [
      { slug: 'downhill', title: 'Walking downhill', prerequisites: [], chunks: [chunks[0]] },
      { slug: 'step-size', title: 'Choosing a step size', prerequisites: ['downhill'], chunks: [chunks[1] ?? chunks[0]] },
    ],
  };
}

export function fakeCompile() {
  const fallthrough = globalThis.fetch;
  const queues = new Map<string, Reply[]>();
  const calls: ModelCall[] = [];
  /** Each lesson's default text names how many times it was written, so a recompile shows new text. */
  const written = new Map<string, number>();
  /** Stems the fake quiz answered, with their correct option, so the fake judge answers them right. */
  const correct = new Map<string, string>();
  const titles = new Map<string, string>();
  /** OCR prompts carry no sha, so OCR is keyed by the display name (the sha8) of the upload before it. */
  let uploading = '';

  const defaults: Record<CompileStep, (call: ModelCall) => unknown> = {
    ocr(call) {
      const count = Number(/This PDF has (\d+) pages/.exec(call.text)?.[1] ?? 1);
      return { pages: Array.from({ length: count }, (_, i) => ({ page: i + 1, md: `Page ${i + 1} explains that gradient descent steps against the gradient.` })) };
    },
    outline: defaultOutline,
    lesson(call) {
      const n = (written.get(call.key) ?? 0) + 1;
      written.set(call.key, n);
      const cites = listAfter('Chunk ids you may cite', call.text).slice(0, 1);
      return {
        blocks: [
          { id: 'intro', kind: 'prose', cites, md: `Lesson ${call.key}, draft ${n}: gradient descent steps against the gradient.`, latex: null, origin: null, lang: null, code: null },
        ],
      };
    },
    quiz(call) {
      const cites = listAfter('Chunk ids you may cite', call.text).slice(0, 1);
      const block = listAfter('Block ids you may name in a misconception', call.text)[0] ?? 'intro';
      const stem = `Which way does ${/Lesson: <note>([^\n]*)<\/note>/.exec(call.text)?.[1] ?? 'it'} step?`;
      const wrong = (text: string) => ({ text, misconception: { note: `${text} is not against the gradient.`, block } });
      return {
        items: [
          {
            id: 'q1',
            stem,
            options: [{ id: 'A', text: 'Against the gradient', misconception: null }, { id: 'B', ...wrong('Along the gradient') }, { id: 'C', ...wrong('Sideways') }, { id: 'D', ...wrong('At random') }],
            correct: 'A',
            explanation: 'Each step moves against the gradient.',
            cites,
          },
        ],
      };
    },
    judge() {
      throw new Error('the judge answers in decide(), not here');
    },
  };

  async function next(call: ModelCall) {
    let queued = queues.get(`${call.step}:${call.key}`)?.shift();
    if (queued && 'hold' in queued) {
      await queued.hold;
      queued = undefined;
    }
    const r = typeof queued === 'function' ? queued(call) : (queued ?? { status: 200 as const, json: defaults[call.step](call), usage: USAGE });
    if (r.status === 200 && call.step === 'quiz') {
      for (const item of (r.json as { items?: { stem: string; correct: string }[] }).items ?? []) correct.set(item.stem, item.correct);
    }
    return r;
  }

  async function judge(url: string, body: { model: string; questions: Record<string, { instructions: string; criteria: Record<string, string> }> }) {
    const call: ModelCall = { step: 'judge', key: '', provider: 'gemini', url, model: body.model, text: JSON.stringify(body.questions), turns: 1 };
    calls.push(call);
    const queued = queues.get('judge:')?.shift();
    if (queued && 'hold' in queued) await queued.hold;
    else if (queued && typeof queued !== 'function' && queued.status !== 200) return new Response('', { status: queued.status });
    const answers = Object.fromEntries(
      Object.entries(body.questions).map(([id, q]) => {
        const stem = /<question>([\s\S]*?)<\/question>/.exec(q.instructions)?.[1];
        const choice = stem === undefined ? 'supported' : (correct.get(stem) ?? Object.keys(q.criteria)[0]!);
        const keys = Object.keys(q.criteria);
        const probabilities = Object.fromEntries(keys.map((k) => [k, k === choice ? 0.95 : 0.05 / (keys.length - 1)]));
        return [id, { type: 'choice', choice, probabilities, confidence: 0.95 }];
      }),
    );
    return Response.json({ answers, usage: { total_input_tokens: 300, total_output_tokens: 20, total_tokens: 320 } });
  }

  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/upload/v1beta/files')) {
      uploading = (JSON.parse(String(init?.body)) as { file: { display_name: string } }).file.display_name;
      return new Response('', { headers: { 'x-goog-upload-url': UPLOAD_TARGET } });
    }
    if (url === UPLOAD_TARGET) {
      return Response.json({ file: { name: 'files/fake', uri: 'https://files.fake.test/files/fake', mimeType: 'application/pdf', state: 'ACTIVE' } });
    }
    if (!url.startsWith('https://gateway.ai.cloudflare.com/')) return fallthrough(input, init);

    const body = JSON.parse(String(init?.body));
    if (url.endsWith('/v1beta/decisions')) return judge(url, body);
    const native = url.endsWith(':generateContent');
    if (!native && !url.endsWith('/compat/chat/completions')) throw new Error(`unrecognized model request to ${url}`);
    const provider: Provider = !native && String(body.model).startsWith('openrouter/') ? 'openrouter' : 'gemini';
    const messages: string[] = native
      ? [
          ...body.systemInstruction.parts.map((p: { text: string }) => p.text),
          ...body.contents.flatMap((c: { parts: { text?: string }[] }) => c.parts.flatMap((p) => p.text ?? [])),
        ]
      : body.messages.map((m: { content: string }) => m.content);
    const text = messages.join('\n');
    const system = messages[0] ?? '';
    const step: CompileStep = native
      ? 'ocr'
      : system.startsWith('You plan a short online course')
        ? 'outline'
        : system.startsWith('You write one lesson')
          ? 'lesson'
          : system.startsWith('You write multiple choice')
            ? 'quiz'
            : (() => {
                throw new Error(`unrecognized model request to ${url}`);
              })();
    const title = /Lesson: <note>([^\n]*?)<\/note>(?: \(slug ([a-z0-9-]+)\))?\n/.exec(text);
    if (step === 'lesson' && title?.[2]) titles.set(title[1]!, title[2]);
    // The quiz prompt names its lesson by title only, so it maps back through the lesson prompt that came first.
    const key = step === 'lesson' ? (title?.[2] ?? '') : step === 'quiz' ? (titles.get(title?.[1] ?? '') ?? '') : step === 'ocr' ? uploading : '';
    const model = native ? `google-ai-studio/${/models\/([^:]+):generateContent/.exec(url)?.[1] ?? ''}` : body.model;
    const call: ModelCall = { step, key, provider, url, model, text, turns: native ? body.contents.length + 1 : body.messages.length };
    calls.push(call);

    const r = await next(call);
    if (r.status !== 200) return new Response('', { status: r.status });
    const content = JSON.stringify(r.json);
    if (native) {
      return Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: content }] }, finishReason: 'STOP' }],
        ...(r.usage ? { usageMetadata: { promptTokenCount: r.usage.input, candidatesTokenCount: r.usage.output } } : {}),
      });
    }
    return Response.json({
      choices: [{ message: { content } }],
      ...(r.usage ? { usage: { prompt_tokens: r.usage.input, completion_tokens: r.usage.output } } : {}),
    });
  };

  vi.stubGlobal('fetch', fetch);

  return {
    calls,
    /** Queue replies for one step and key, ahead of the default responder. */
    script(step: CompileStep, key: string, ...replies: Reply[]) {
      const q = queues.get(`${step}:${key}`) ?? [];
      q.push(...replies);
      queues.set(`${step}:${key}`, q);
    },
    callsFor: (step: CompileStep, key = '') => calls.filter((c) => c.step === step && (step === 'judge' || c.key === key)),
  };
}
