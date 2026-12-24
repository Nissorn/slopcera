import type { APIRoute } from 'astro';
import { NewFlag } from '~/domain';
import { failure, jsonResponse } from '~/http';
import { fileFlag } from '~/store';
import { learnerJson } from './_study';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const who = await learnerJson(request, { body: true });
  if (who instanceof Response) return who;
  const flag = NewFlag.safeParse(who.body);
  if (!flag.success) return failure(400, 'Not a flag.');
  const { openFlagsPerLearner } = who.app.registry.limits;
  const result = await fileFlag(who.app.db, who.user.id, flag.data, Date.now(), { openFlagsPerLearner });
  switch (result.kind) {
    case 'not-found':
      return failure(404, 'No such published lesson, sentence, block, or question.');
    case 'over-cap':
      return failure(409, `You already have ${openFlagsPerLearner} open flags. Wait for creators to answer some before flagging more.`);
    case 'ok':
      return jsonResponse(result.duplicate ? 200 : 201, { id: result.id, duplicate: result.duplicate });
  }
};
