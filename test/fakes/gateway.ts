/**
 * Fake AI Gateway, passed to createAiClient as its fetch. The test scripts one reply per expected
 * request, in order. A request nobody scripted throws, so a test never passes on a silent default,
 * and `requests` records what the client sent for the test to assert on.
 */
export type Reply =
  | { status: 200; content: string; usage?: { input: number; output: number } }
  /** A Gemini answer with no candidate, as when the prompt is blocked. */
  | { status: 200; blocked: true }
  | { status: 429 }
  | { status: 500 };

export interface NativeBody {
  systemInstruction: { parts: { text: string }[] };
  contents: { role: string; parts: ({ text: string } | { fileData: { mimeType: string; fileUri: string } })[] }[];
  generationConfig: { temperature: number; responseMimeType: string; responseJsonSchema: Record<string, unknown> };
}

export interface Sent {
  url: string;
  authorization: string | null;
  apiKey: string | null;
  /** The request body when the URL is a Gemini `generateContent`, else null. `body` is the compat shape. */
  native: NativeBody | null;
  cacheKey: string | null;
  body: {
    model: string;
    messages: { role: string; content: string }[];
    response_format: { type: string; json_schema: { schema: unknown } };
  };
}

/** A 200 reply carrying `value` as the model's JSON answer. */
export const answer = (value: unknown, usage?: { input: number; output: number }): Reply => ({
  status: 200,
  content: JSON.stringify(value),
  usage,
});

export interface SentUpload {
  startUrl: string;
  startHeaders: Headers;
  startBody: { file: { display_name: string } };
  target: string;
  headers: Headers;
  bytes: Uint8Array;
}

export interface UploadScript {
  /** The `state` of the finalized file. */
  state?: string;
  /** Fail the start request with this status. */
  failStart?: number;
  /** Omit the `x-goog-upload-url` header from the start reply. */
  noTarget?: boolean;
}

const UPLOAD_TARGET = 'https://upload.fake.test/session';

/**
 * A reply is a compat chat completion, or a Gemini `generateContent` answer when the request URL
 * ends in `:generateContent`. The Files API upload is not scripted per reply: any request to it
 * succeeds as `upload` says, and lands in `uploads`.
 */
export function fakeGateway(replies: readonly Reply[], upload: UploadScript = {}) {
  const queue = [...replies];
  const requests: Sent[] = [];
  const uploads: SentUpload[] = [];
  let pending: Pick<SentUpload, 'startUrl' | 'startHeaders' | 'startBody'> | null = null;

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    if (url.endsWith('/upload/v1beta/files')) {
      if (upload.failStart) return new Response('', { status: upload.failStart });
      pending = { startUrl: url, startHeaders: headers, startBody: JSON.parse(String(init?.body)) };
      return new Response('', { headers: upload.noTarget ? {} : { 'x-goog-upload-url': UPLOAD_TARGET } });
    }
    if (url === UPLOAD_TARGET) {
      if (!pending) throw new Error('upload finalize without a start request');
      const bytes = new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());
      uploads.push({ ...pending, target: url, headers, bytes });
      return Response.json({
        file: { name: 'files/fake', uri: 'https://files.fake.test/files/fake', mimeType: 'application/pdf', state: upload.state ?? 'ACTIVE' },
      });
    }

    const body = JSON.parse(String(init?.body));
    const native = url.endsWith(':generateContent');
    requests.push({
      url,
      authorization: headers.get('authorization'),
      apiKey: headers.get('x-goog-api-key'),
      cacheKey: headers.get('cf-aig-cache-key'),
      body,
      native: native ? body : null,
    });
    const reply = queue.shift();
    if (!reply) throw new Error(`unscripted gateway request #${requests.length} to ${url}`);
    if (reply.status !== 200) return new Response('', { status: reply.status });
    if ('blocked' in reply) return Response.json({ promptFeedback: { blockReason: 'OTHER' } });
    if (native) {
      return Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: reply.content }] }, finishReason: 'STOP' }],
        ...(reply.usage ? { usageMetadata: { promptTokenCount: reply.usage.input, candidatesTokenCount: reply.usage.output } } : {}),
      });
    }
    return Response.json({
      choices: [{ message: { content: reply.content } }],
      ...(reply.usage ? { usage: { prompt_tokens: reply.usage.input, completion_tokens: reply.usage.output } } : {}),
    });
  };
  return { fetch, requests, uploads };
}

export interface SentDecisions {
  url: string;
  apiKey: string | null;
  authorization: string | null;
  cacheKey: string | null;
  body: {
    model: string;
    input: string;
    questions: Record<string, { type: string; instructions: string; criteria: Record<string, string> }>;
  };
}

export type DecisionsAnswers = Record<string, { choice: string; probabilities: Record<string, number> }>;

export type DecisionsReply =
  | { status: 200; answers: DecisionsAnswers | ((sent: SentDecisions) => DecisionsAnswers); usage?: { input: number; output: number } }
  | { status: 429 }
  | { status: 500 };

export function pick(question: SentDecisions['body']['questions'][string], choice: string, p = 0.95): DecisionsAnswers[string] {
  const keys = Object.keys(question.criteria).sort();
  const others = keys.filter((k) => k !== choice);
  return { choice, probabilities: Object.fromEntries(keys.map((k) => [k, k === choice ? p : (1 - p) / others.length])) };
}

export function fakeDecisionsGateway(replies: readonly DecisionsReply[]) {
  const queue = [...replies];
  const requests: SentDecisions[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    const sent: SentDecisions = {
      url: String(input),
      apiKey: headers.get('x-goog-api-key'),
      authorization: headers.get('authorization'),
      cacheKey: headers.get('cf-aig-cache-key'),
      body: JSON.parse(String(init?.body)),
    };
    requests.push(sent);
    const reply = queue.shift();
    if (!reply) throw new Error(`unscripted gateway request #${requests.length} to ${String(input)}`);
    if (reply.status !== 200) return new Response('', { status: reply.status });
    const answers = typeof reply.answers === 'function' ? reply.answers(sent) : reply.answers;
    const total = reply.usage ? reply.usage.input + reply.usage.output : 0;
    return Response.json({
      answers: Object.fromEntries(Object.entries(answers).map(([id, a]) => [id, { type: 'choice', confidence: 1, ...a }])),
      usage: { total_input_tokens: reply.usage?.input ?? 0, total_output_tokens: reply.usage?.output ?? 0, total_tokens: total },
    });
  };
  return { fetch, requests };
}
