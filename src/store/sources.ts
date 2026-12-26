import type { Chunk, ChunkId, DocHash, Provenance, SourceDoc } from '~/domain';
import { type Guard, type SourceOrigin, groupBySize, sourceChunkStatement, sourceChunks, sourceDocStatement } from './course-store';
import { all } from './lesson-rows';
import { runStatements, stmt } from './statements';

const unguarded: Guard = (sqlFor, ...params) => stmt(sqlFor('true'), ...params);

/** `creator` is another creator's doc, or one whose supplier deleted their account. */
export type StoredSource =
  | { kind: 'none' }
  | { kind: 'own'; id: DocHash }
  | { kind: 'slopsera'; id: DocHash; pageCount: number }
  | { kind: 'creator'; id: DocHash };

/** The doc stored for these bytes, and who vouches for its text as `user` sees it. */
export async function storedSourceBySha(db: D1Database, sha256: string, user: string): Promise<StoredSource> {
  const row = await db
    .prepare(`SELECT id, provenance, page_count, supplied_by = ?2 AS own FROM source_doc WHERE sha256 = ?1`)
    .bind(sha256, user)
    .first<{ id: DocHash; provenance: Provenance; page_count: number; own: number | null }>();
  if (!row) return { kind: 'none' };
  if (row.own) return { kind: 'own', id: row.id };
  return row.provenance === 'slopsera' ? { kind: 'slopsera', id: row.id, pageCount: row.page_count } : { kind: 'creator', id: row.id };
}

async function assertSameDoc(db: D1Database, doc: SourceDoc): Promise<void> {
  const stored = await db.prepare(`SELECT sha256 FROM source_doc WHERE id = ?1`).bind(doc.id).first<{ sha256: string }>();
  if (stored && stored.sha256 !== doc.sha256) {
    throw new Error(`source doc ${doc.id} already holds a different PDF (sha256 ${stored.sha256.slice(0, 12)}…, not ${doc.sha256.slice(0, 12)}…). Two PDFs share the same 8-hex id.`);
  }
}

/**
 * A stored source never changes, so a second write of the same doc does nothing. The batch is atomic: a stored doc has all its chunks.
 * The id is the first 8 hex digits of the sha256, so the check before the write keeps a colliding PDF's chunks out of the stored doc,
 * and the check after it catches a colliding write that landed in between.
 */
export async function putSourceDoc(db: D1Database, doc: SourceDoc, origin: SourceOrigin): Promise<void> {
  await assertSameDoc(db, doc);
  await runStatements(db, [
    sourceDocStatement([doc], origin, unguarded, 'nothing'),
    ...groupBySize(sourceChunks([doc])).map((group) => sourceChunkStatement(group, origin, unguarded, 'nothing')),
  ]);
  await assertSameDoc(db, doc);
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

const toChunk = (c: ChunkRow): Chunk => ({ id: c.id, page: c.page, ordinal: c.ordinal, kind: c.kind, md: c.md, flags: JSON.parse(c.flags_json) });

/** The chunks stored under `ids`, in the order of `ids`. An id with no chunk is left out. */
export async function readChunks(db: D1Database, ids: readonly ChunkId[]): Promise<Chunk[]> {
  const { results } = await db
    .prepare(`SELECT id, doc_id, page, ordinal, kind, md, flags_json FROM source_chunk WHERE id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(ids))
    .all<ChunkRow>();
  const byId = new Map(results.map((c) => [c.id, toChunk(c)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The LaTeX macros of the docs, merged in the order of `ids`, so a later doc wins a clash. */
export async function readMacros(db: D1Database, ids: readonly DocHash[]): Promise<Record<string, string>> {
  const { results } = await db
    .prepare(`SELECT d.macros_json FROM source_doc d JOIN json_each(?1) j ON j.value = d.id ORDER BY j.key`)
    .bind(JSON.stringify(ids))
    .all<{ macros_json: string }>();
  return Object.assign({}, ...results.map((d) => JSON.parse(d.macros_json)));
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
    list.push(toChunk(c));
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
