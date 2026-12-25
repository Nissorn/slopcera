import type { APIRoute } from 'astro';
import { LessonRef, NewPersonalItem } from '~/domain';
import { failure, jsonResponse } from '~/http';
import { addPersonalItem, personalItems } from '~/store';
import { learnerJson } from '../_study';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const who = await learnerJson(request, { body: false });
  if (who instanceof Response) return who;
  const lesson = LessonRef.safeParse(new URL(request.url).searchParams.get('lesson'));
  if (!lesson.success) return failure(400, 'Name a lesson as course/vN/lesson.');
  return jsonResponse(200, { items: await personalItems(who.app.db, who.user.id, lesson.data) });
};

export const POST: APIRoute = async ({ request }) => {
  const who = await learnerJson(request, { body: true });
  if (who instanceof Response) return who;
  const item = NewPersonalItem.safeParse(who.body);
  if (!item.success) return failure(400, 'Not a note or a saved explanation.');
  const result = await addPersonalItem(who.app.db, who.user.id, item.data, Date.now(), 'web');
  return result.kind === 'ok' ? jsonResponse(201, { item: result.item }) : failure(404, 'No such published lesson or block.');
};
