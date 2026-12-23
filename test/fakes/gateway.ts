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
