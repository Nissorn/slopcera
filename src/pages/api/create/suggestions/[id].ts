import type { APIRoute } from 'astro';
import { resolveSuggestion } from '~/store';
import { inboxPost } from '../_inbox';

export const prerender = false;

export const POST: APIRoute = (ctx) =>
  inboxPost(ctx, ['used', 'dismissed'], (p) => resolveSuggestion(p.app.db, p.user.id, p.course, p.id, p.decision as 'used' | 'dismissed'));
