import type { APIRoute } from 'astro';
import { deletePersonalItem } from '~/store';
import { learnerJson, noContent } from '../_study';

export const prerender = false;

export const DELETE: APIRoute = async ({ request, params }) => {
  const who = await learnerJson(request, { body: false });
  if (who instanceof Response) return who;
  await deletePersonalItem(who.app.db, who.user.id, params.id!);
  return noContent();
};
