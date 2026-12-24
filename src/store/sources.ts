import type { Chunk, ChunkId, DocHash, SourceDoc } from '~/domain';
import { type Guard, type SourceChunk, sourceChunkStatement, sourceChunks, sourceDocStatement } from './course-store';
import { all } from './lesson-rows';
import { runStatements, stmt } from './statements';

// D1 caps a string at 2 MB. Three bytes a character is the worst case for UTF-8, so this stays under it.
const CHUNK_GROUP_CHARS = 500_000;

const unguarded: Guard = (sqlFor, ...params) => stmt(sqlFor('true'), ...params);

export async function storedSourceBySha(db: D1Database, sha256: string): Promise<DocHash | null> {
  const row = await db.prepare(`SELECT id FROM source_doc WHERE sha256 = ?1`).bind(sha256).first<{ id: DocHash }>();
  return row?.id ?? null;
}

function groupBySize(chunks: readonly SourceChunk[]): SourceChunk[][] {
  const groups: SourceChunk[][] = [];
  let size = 0;
  for (const chunk of chunks) {
    const cost = chunk.md.length + 200;
    if (groups.length === 0 || size + cost > CHUNK_GROUP_CHARS) {
      groups.push([]);
      size = 0;
    }
    groups.at(-1)!.push(chunk);
    size += cost;
  }
  return groups;
}

/** A stored source never changes, so a second write of the same doc does nothing. The batch is atomic: a stored doc has all its chunks. */
export async function putSourceDoc(db: D1Database, doc: SourceDoc): Promise<void> {
  await runStatements(db, [
    sourceDocStatement([doc], unguarded, 'nothing'),
    ...groupBySize(sourceChunks([doc])).map((group) => sourceChunkStatement(group, unguarded, 'nothing')),
  ]);
}

interface DocRow {
  id: DocHash;
  title: string;
  url: string | null;
  sha256: string;
  page_count: number;
  license: string;
  macros_json: string;
  ingest: SourceDoc['ingest'];
}

interface ChunkRow {
  id: ChunkId;
  doc_id: DocHash;
  page: number;
  ordinal: number;
  kind: Chunk['kind'];
  md: string;
  flags_json: string;
}

/** Docs in the order of `ids`. A missing id is a corrupt course, so it throws. */
export async function readSourceDocs(db: D1Database, ids: readonly DocHash[]): Promise<SourceDoc[]> {
  const json = JSON.stringify(ids);
  const [docs, chunks] = await db.batch([
    db.prepare(`SELECT id, title, url, sha256, page_count, license, macros_json, ingest FROM source_doc WHERE id IN (SELECT value FROM json_each(?1))`).bind(json),
    db
      .prepare(`SELECT id, doc_id, page, ordinal, kind, md, flags_json FROM source_chunk WHERE doc_id IN (SELECT value FROM json_each(?1)) ORDER BY doc_id, page, ordinal`)
      .bind(json),
  ]);
  const byDoc = new Map<string, Chunk[]>();
  for (const c of all<ChunkRow>(chunks!)) {
    const list = byDoc.get(c.doc_id) ?? [];
    list.push({ id: c.id, page: c.page, ordinal: c.ordinal, kind: c.kind, md: c.md, flags: JSON.parse(c.flags_json) });
    byDoc.set(c.doc_id, list);
  }
  const rows = new Map(all<DocRow>(docs!).map((d) => [d.id, d]));
  return ids.map((id) => {
    const d = rows.get(id);
    if (!d) throw new Error(`source doc ${id} is not stored`);
    return {
      id: d.id,
      title: d.title,
      url: d.url,
      sha256: d.sha256,
      pageCount: d.page_count,
      license: d.license,
      macros: JSON.parse(d.macros_json),
      ingest: d.ingest,
      chunks: byDoc.get(id) ?? [],
    };
  });
}
