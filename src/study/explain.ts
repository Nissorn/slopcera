import { z } from 'zod';
import { createAiClient, createExplainer, explainPrompt, explanationOutput, OFFLINE_MESSAGE } from '~/ai';
import {
  CourseSlug,
  type ByoPrompt,
  type ExplainRequest,
  type ExplainResponse,
  type Unavailable,
  type User,
  anchorContent,
  normalizeSelection,
  selectionInContent,
} from '~/domain';
import type { AppEnv } from '~/env';
import { href } from '~/reader';
import { explainContext, reserveExplainCall } from '~/store';

type Limits = AppEnv['registry']['limits'];

type Verdict = 'open' | 'byo' | 'sign-in' | Extract<Unavailable, { reason: 'minute' | 'day' }>;

/** Private. The fetch the AI client gets, plus what it decided. */
interface Door {
  fetch: typeof fetch;
  verdict(): Verdict;
}

const turnedAway = () => new Response(null, { status: 429 });

/** Never reaches the network. A cache hit never calls it, so hits are served to everyone. */
function closed(why: 'byo' | 'sign-in'): Door {
  return { fetch: async () => turnedAway(), verdict: () => why };
}

/**
 * The first call reserves one explain_call row, so a request counts once whatever its fallback and
 * repairs do. A refused reservation answers 429 to this call and every later one. An admitted one passes
 * through to whatever `fetch` is at call time, so test stubs still apply.
 */
function meter(db: D1Database, userId: string, limits: Limits, now: number): Door {
  let verdict: Verdict = 'open';
  let reservation: Promise<void> | undefined;
  return {
    async fetch(input, init) {
      reservation ??= reserveExplainCall(db, userId, now, limits).then((r) => {
        verdict = r;
      });
      await reservation;
      return verdict === 'open' ? globalThis.fetch(input, init) : turnedAway();
    },
    verdict: () => verdict,
  };
}

const SUGGEST = 'use your own key, or Use with my AI';

function message(u: Unavailable): string {
  switch (u.reason) {
    case 'sign-in':
      return `Sign in to ask for a new explanation, ${SUGGEST}.`;
    case 'minute':
      return `You have asked for several explanations in the last minute. Try again in ${u.retryAfterSec} seconds, ${SUGGEST}.`;
    case 'day':
      return `Today's free explanations are used up. Try again tomorrow, ${SUGGEST}.`;
    case 'models-busy':
      return `Both models are busy right now. Try again soon, ${SUGGEST}.`;
    case 'offline':
      return OFFLINE_MESSAGE;
    case 'failed':
      return `The explanation could not be made. Try again, ${SUGGEST}.`;
  }
}

/**
 * Explain a selection. Owns lesson lookup, selection validation, background choice, metering, the BYO
 * prompt, and outcome mapping. Provider trouble becomes a domain outcome, never a throw. `not-found`:
 * the lesson is not a published row. `refused`: the selection is not in the anchor.
 */
export async function explainSelection(
  app: AppEnv,
  user: User | null,
  req: ExplainRequest,
  now: number,
): Promise<ExplainResponse | { kind: 'not-found' } | { kind: 'refused'; message: string }> {
  const ctx = await explainContext(app.db, req.lesson);
  if (!ctx) return { kind: 'not-found' };

  const text = normalizeSelection(req.text);
  const content = anchorContent(ctx.lesson, req.anchor);
  if (!text || !content || !selectionInContent(text, content)) return { kind: 'refused', message: 'Select text inside the lesson block or question you are reading.' };
  if (ctx.chunks.length === 0) return { kind: 'refused', message: 'This lesson cites no source passages to explain from.' };

  const background = user?.background ?? ctx.targetBackground;
  const useWithMyAi = href(CourseSlug.parse(req.lesson.split('/')[0]));
  const unavailable = (u: Unavailable): ExplainResponse => ({ kind: 'unavailable', message: message(u), useWithMyAi, background, ...u });

  const input = { lessonRowId: req.lesson, text, background, lesson: ctx.lesson, chunks: ctx.chunks };
  const byoPrompt = (): ExplainResponse => {
    const prompt: ByoPrompt = {
      ...explainPrompt(input),
      schema: z.toJSONSchema(explanationOutput(ctx.chunks.map((c) => c.id))),
      allowedCites: ctx.chunks.map((c) => ({ chunkId: c.id, page: c.page })),
    };
    return { kind: 'prompt', prompt, background };
  };
  const turnedAwayBy = (v: Verdict): ExplainResponse => {
    switch (v) {
      case 'byo':
        return byoPrompt();
      case 'open':
        return unavailable({ reason: 'models-busy' });
      case 'sign-in':
        return unavailable({ reason: 'sign-in' });
      default:
        return unavailable(v);
    }
  };

  const door = req.byo ? closed('byo') : !user ? closed('sign-in') : meter(app.db, user.id, app.registry.limits, now);
  let outcome;
  try {
    outcome = await createExplainer(createAiClient(app, door.fetch)).explain(input);
  } catch (err) {
    // A closed door never needs the site's keys, so a missing secret must not hide a BYO prompt.
    const v = door.verdict();
    if (v === 'byo' || v === 'sign-in') return turnedAwayBy(v);
    console.error('explain failed', err);
    return unavailable({ reason: 'failed' });
  }

  switch (outcome.kind) {
    case 'ok': {
      const page = new Map(ctx.chunks.map((c) => [c.id, c.page]));
      const cites = [...new Set(outcome.value.cites)].map((chunkId) => ({ chunkId, page: page.get(chunkId)! }));
      return { kind: 'answer', md: outcome.value.md, cites, cached: outcome.cached, background };
    }
    case 'offline':
      return req.byo ? byoPrompt() : unavailable({ reason: 'offline' });
    case 'invalid':
      return unavailable({ reason: 'failed' });
    case 'rate-limited':
      return turnedAwayBy(door.verdict());
  }
}
