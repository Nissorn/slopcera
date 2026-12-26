import { z } from 'zod';
import { ModelStep } from '~/domain';
import { type Stmt, stmt } from '~/store';
import { SEED_PUBLISHED_AT } from './index';

const Row = z.object({ key: z.string(), kind: ModelStep, lessonId: z.string().nullable(), responseJson: z.string(), model: z.string() });

const files = import.meta.glob<unknown>('./recorded/*.json', { eager: true, import: 'default' });

/**
 * The model answers the demo needs with every provider unreachable: the slop check's judge answers and the explainer
 * answers. The compile answers stay in `recorded/` for the offline script and are never loaded.
 */
export function seedCacheStatements(): Stmt[] {
  return Object.entries(files)
    .filter(([path]) => !path.endsWith('.pages.json'))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([path, json]) => z.array(Row).parse(json, { error: () => `${path} is not a list of recorded answers` }))
    .filter((row) => row.kind === 'judge' || row.kind === 'explainer')
    .map((row) =>
      stmt(
        `INSERT INTO ai_cache (key, kind, lesson_id, response_json, model, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(key) DO UPDATE SET kind = excluded.kind, lesson_id = excluded.lesson_id, response_json = excluded.response_json, model = excluded.model`,
        row.key,
        row.kind,
        row.lessonId,
        row.responseJson,
        row.model,
        SEED_PUBLISHED_AT,
      ),
    );
}
