import type { APIRoute } from 'astro';
import { resolveFlag } from '~/store';
import { inboxPost } from '../_inbox';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  inboxPost(ctx, ['accept', 'reject'], async (p) => {
    const result = await resolveFlag(p.app.db, p.user.id, p.course, p.id, { decision: p.decision as 'accept' | 'reject', note: p.note }, Date.now());
    return result.kind === 'not-found' ? 'not-found' : 'ok';
  });
