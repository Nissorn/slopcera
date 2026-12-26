import { vi } from 'vitest';
import type { ClaimLabel, OptionId } from '~/domain';

/** The Worker shares this test isolate, so its judge calls land on the global fetch stubbed here. */
export interface DecisionsScript {
  claims: Map<string, ClaimLabel | { label: ClaimLabel; p: number }>;
  quizzes: Map<string, OptionId>;
  status: 200 | 429 | 500;
  /** Models that answer 429 whatever `status` says. */
  limited: Set<string>;
}

export interface DecisionsRequest {
  url: string;
  apiKey: string | null;
  model: string;
  claims: string[];
  questions: string[];
}

const between = (tag: string, text: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text)?.[1];

export function fakeDecisions() {
  const real = globalThis.fetch;
  const script: DecisionsScript = { claims: new Map(), quizzes: new Map(), status: 200, limited: new Set() };
  const requests: DecisionsRequest[] = [];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.endsWith('/v1beta/decisions')) return real(input, init);
    const body = (await request.json()) as { model: string; questions: Record<string, { instructions: string; criteria: Record<string, string> }> };
    const sent: DecisionsRequest = { url: request.url, apiKey: request.headers.get('x-goog-api-key'), model: body.model, claims: [], questions: [] };
    requests.push(sent);
    if (script.limited.has(body.model)) return new Response('', { status: 429 });
    if (script.status !== 200) return new Response('', { status: script.status });

    const answers: Record<string, unknown> = {};
    for (const [key, q] of Object.entries(body.questions)) {
      const claim = between('claim', q.instructions);
      const stem = between('question', q.instructions);
      let choice: string;
      let p = 0.95;
      if (claim !== undefined) {
        sent.claims.push(claim);
        const scripted = script.claims.get(claim) ?? 'supported';
        choice = typeof scripted === 'string' ? scripted : scripted.label;
        if (typeof scripted !== 'string') p = scripted.p;
      } else if (stem !== undefined) {
        sent.questions.push(stem);
        const scripted = script.quizzes.get(stem);
        if (!scripted) throw new Error(`unscripted quiz question: ${stem}`);
        choice = scripted;
      } else {
        throw new Error(`question ${key} has neither <claim> nor <question>`);
      }
      const others = Object.keys(q.criteria).filter((k) => k !== choice);
      const probabilities = Object.fromEntries([[choice, p], ...others.map((k) => [k, (1 - p) / others.length])]);
      answers[key] = { type: 'choice', choice, probabilities, confidence: p };
    }
    return Response.json({ answers, usage: { total_input_tokens: 100, total_output_tokens: 10, total_tokens: 110 } });
  });

  return { script, requests };
}
