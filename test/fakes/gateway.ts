/**
 * Fake AI Gateway, passed to createAiClient as its fetch. The test scripts one reply per expected
 * request, in order. A request nobody scripted throws, so a test never passes on a silent default,
 * and `requests` records what the client sent for the test to assert on.
 */
export type Reply =
  | { status: 200; content: string; usage?: { input: number; output: number } }
  | { status: 429 }
  | { status: 500 };

export interface Sent {
  url: string;
  authorization: string | null;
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

export function fakeGateway(replies: readonly Reply[]) {
  const queue = [...replies];
  const requests: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    requests.push({
      url: String(input),
      authorization: headers.get('authorization'),
      cacheKey: headers.get('cf-aig-cache-key'),
      body: JSON.parse(String(init?.body)),
    });
    const reply = queue.shift();
    if (!reply) throw new Error(`unscripted gateway request #${requests.length} to ${String(input)}`);
    if (reply.status !== 200) return new Response('', { status: reply.status });
    return Response.json({
      choices: [{ message: { content: reply.content } }],
      ...(reply.usage ? { usage: { prompt_tokens: reply.usage.input, completion_tokens: reply.usage.output } } : {}),
    });
  };
  return { fetch, requests };
}

/** What the Decisions endpoint received. `questions` keys are the positional ids the judge sends. */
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

/**
 * A choice that puts probability `p` on `choice` and splits the rest over the other options,
 * for use inside an `answers` function that reads the question's criteria.
 */
export function pick(question: SentDecisions['body']['questions'][string], choice: string, p = 0.95): DecisionsAnswers[string] {
  const keys = Object.keys(question.criteria).sort();
  const others = keys.filter((k) => k !== choice);
  return { choice, probabilities: Object.fromEntries(keys.map((k) => [k, k === choice ? p : (1 - p) / others.length])) };
}

/** Same contract as `fakeGateway`, for the Decisions API: one scripted reply per expected request, in order. */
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
