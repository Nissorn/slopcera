import { type AiClient, createAiClient } from '~/ai';
import type { AppEnv } from '~/env';
import { reserveJudgeCall } from '~/store';

export interface MeteredJudge {
  /** For `createJudge` only, one per lesson check. A check counts once against the daily cap, however many requests it sends. */
  ai: AiClient;
  /** What to tell the creator once the cap has turned a request away, otherwise null. */
  refusal(): string | null;
}

/** A cached answer sends no request, so it counts nothing and is still served at the cap. */
export function meteredJudge(app: AppEnv, owner: string): MeteredJudge {
  const cap = app.registry.limits.judgeRequestsPerCreatorPerDay;
  let refusal: string | null = null;
  let reserved = false;
  const ai = createAiClient(app, async (input, init) => {
    // A refusal is not remembered: a compile keeps one meter while it waits for the daily reset.
    if ((reserved ||= await reserveJudgeCall(app.db, owner, Date.now(), cap))) return fetch(input, init);
    refusal = `You have used today's ${cap} slop checks. Try again after 00:00 UTC.`;
    return new Response(null, { status: 429 });
  });
  return { ai, refusal: () => refusal };
}
