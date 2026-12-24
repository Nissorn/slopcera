import type { APIRoute } from 'astro';
import { SuggestRequest } from '~/domain';
import { failure } from '~/http';
import { setSuggested } from '~/store';
import { learnerJson, noContent } from '../../_study';

export const prerender = false;

export const POST: APIRoute = async ({ request, params }) => {
  const who = await learnerJson(request, { body: true });
  if (who instanceof Response) return who;
  const body = SuggestRequest.safeParse(who.body);
  if (!body.success) return failure(400, 'Send {"suggest": true} or {"suggest": false}.');
  const result = await setSuggested(who.app.db, who.user.id, params.id!, body.data.suggest, Date.now());
  if (result === 'not-found') return failure(404, 'No such note of yours.');
  return result === 'resolved' ? failure(409, 'The creator already answered this suggestion.') : noContent();
};
