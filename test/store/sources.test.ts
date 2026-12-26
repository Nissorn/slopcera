import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ChunkId, DocHash, DraftCourse, SourceDoc, millis } from '~/domain';
import { courseStatements, importDraft, putSourceDoc, readChunks, readMacros, readSourceDocs, storedSourceBySha, upsertGoogleUser } from '~/store';
import { rawCourse } from '../domain/raw-course';

const doc = (hex: string, extra: Partial<SourceDoc> = {}) =>
  SourceDoc.parse({
    id: hex,
    title: 'Primer',
    url: 'https://example.com/primer.pdf',
    sha256: hex.padEnd(64, '0'),
    pageCount: 3,
    license: 'CC-BY-4.0',
    macros: { '\\R': '\\mathbb{R}' },
    ingest: 'gemini',
    chunks: [
      { id: `${hex}-p1-c0`, page: 1, ordinal: 0, kind: 'text', md: 'Gradient descent follows the negative gradient.', flags: ['injection-pattern'] },
      { id: `${hex}-p2-c1`, page: 2, ordinal: 1, kind: 'equation', md: '$$x_{k+1} = x_k - \\eta \\nabla f(x_k)$$' },
      { id: `${hex}-p3-c2`, page: 3, ordinal: 2, kind: 'caption', md: 'Figure 1. A loss surface.' },
    ],
    ...extra,
  });

const READ = { provenance: 'slopsera', suppliedBy: null } as const;

const owner = async () => (await upsertGoogleUser(env.DB, { sub: `src-${crypto.randomUUID()}`, email: 'src@example.com', name: 'Source Owner' }, millis(1))).id;

describe('stored source docs', () => {
  it('finds a doc by its sha256 only after it is stored, and reads it back as written', async () => {
    const d = doc('0a1b2c3d');
    const me = await owner();
    expect(await storedSourceBySha(env.DB, d.sha256, me)).toEqual({ kind: 'none' });
    await putSourceDoc(env.DB, d, READ);
    expect(await storedSourceBySha(env.DB, d.sha256, me)).toEqual({ kind: 'slopsera', id: d.id, pageCount: 3 });
    expect(await readSourceDocs(env.DB, [d.id])).toEqual([d]);
  });

  it('keeps the first write when the same doc is stored again with different text', async () => {
    const d = doc('1a2b3c4d');
    await putSourceDoc(env.DB, d, READ);
    await putSourceDoc(env.DB, d, READ);
    await putSourceDoc(env.DB, doc('1a2b3c4d', { title: 'Changed', chunks: [{ ...d.chunks[0]!, md: 'Other text.' }] }), READ);
    expect(await readSourceDocs(env.DB, [d.id])).toEqual([d]);
  });

  it('refuses a second PDF whose sha256 starts with the same 8 hex digits as a stored one', async () => {
    const first = doc('9a0b1c2d');
    await putSourceDoc(env.DB, first, READ);
    const other = doc('9a0b1c2d', { sha256: `9a0b1c2d${'f'.repeat(56)}` });
    await expect(putSourceDoc(env.DB, other, READ)).rejects.toThrow(/9a0b1c2d already holds a different PDF/);
    expect(await readSourceDocs(env.DB, [first.id]), 'the stored doc is untouched').toEqual([first]);
    expect(await storedSourceBySha(env.DB, other.sha256, await owner())).toEqual({ kind: 'none' });
  });

  it('reads docs in the order asked for, and throws for one that is not stored', async () => {
    const [a, b] = [doc('2a3b4c5d'), doc('3a4b5c6d')];
    await putSourceDoc(env.DB, a, READ);
    await putSourceDoc(env.DB, b, READ);
    expect((await readSourceDocs(env.DB, [b.id, a.id])).map((x) => x.id)).toEqual([b.id, a.id]);
    await expect(readSourceDocs(env.DB, [a.id, DocHash.parse('4a5b6c7d')])).rejects.toThrow('4a5b6c7d is not stored');
  });

  it('reads only the chunks asked for, in the order asked for, and the macros of only the docs asked for', async () => {
    const [a, b] = [doc('7a8b9c0d', { macros: { '\\R': '\\mathbb{R}' } }), doc('8a9b0c1d', { macros: { '\\N': '\\mathbb{N}' } })];
    await putSourceDoc(env.DB, a, READ);
    await putSourceDoc(env.DB, b, READ);
    const ids = [ChunkId.parse(`${b.id}-p2-c1`), ChunkId.parse(`${a.id}-p1-c0`), ChunkId.parse(`${a.id}-p9-c9`)];
    expect(await readChunks(env.DB, ids), 'a chunk that is not stored is left out').toEqual([b.chunks[1], a.chunks[0]]);
    expect(await readChunks(env.DB, [])).toEqual([]);
    expect(await readMacros(env.DB, [b.id])).toEqual({ '\\N': '\\mathbb{N}' });
    expect(await readMacros(env.DB, [a.id, b.id])).toEqual({ '\\R': '\\mathbb{R}', '\\N': '\\mathbb{N}' });
  });

  it('stores a long doc in several statements and reads every chunk back', async () => {
    const hex = '5a6b7c8d';
    const chunks = Array.from({ length: 30 * 40 }, (_, i) => {
      const page = Math.floor(i / 30) + 1;
      return { id: `${hex}-p${page}-c${i}`, page, ordinal: i, kind: 'text', md: `Chunk ${i}. ${'x'.repeat(2000)}` };
    });
    const long = doc(hex, { pageCount: 40, chunks: chunks as SourceDoc['chunks'] });
    await putSourceDoc(env.DB, long, READ);
    const [read] = await readSourceDocs(env.DB, [long.id]);
    expect(read!.chunks).toHaveLength(1200);
    expect(read).toEqual(SourceDoc.parse(long));
  });

  it('imports a draft whose new source is over D1\'s 2 MB string limit, with every chunk stored', async () => {
    const hex = '6c7d8e9f';
    const padding = Array.from({ length: 1200 }, (_, i) => ({
      id: `${hex}-p3-c${i + 3}`, page: 3, ordinal: i + 3, kind: 'text', md: `Chunk ${i}. ${'y'.repeat(2000)}`,
    }));
    const { verification: _v, ...raw } = JSON.parse(JSON.stringify(rawCourse()).replaceAll('abcdef12', hex)) as ReturnType<typeof rawCourse>;
    raw.sources[0]!.chunks.push(...(padding as typeof raw.sources[0]['chunks']));
    const course = DraftCourse.parse({ ...raw, meta: { ...raw.meta, slug: `big-${crypto.randomUUID().slice(0, 8)}` } });
    expect(JSON.stringify(course.sources[0]!.chunks).length).toBeGreaterThan(2_000_000);
    const params = courseStatements({ kind: 'draft', course, ownerUserId: 'anyone', sourceKind: 'pdf' }).flatMap((st) => st.params);
    const largest = Math.max(...params.map((p) => (typeof p === 'string' ? new TextEncoder().encode(p).length : 0)));
    expect(largest, 'local D1 does not enforce the limit, so the statements are measured').toBeLessThan(2_000_000);

    expect((await importDraft(env.DB, await owner(), course, 'pdf')).kind).toBe('created');
    const [read] = await readSourceDocs(env.DB, [course.sources[0]!.id]);
    expect(read!.chunks).toHaveLength(1202);
  });

  it('gives importDraft a doc it accepts as identical to the stored one, and still rejects an altered copy', async () => {
    const d = doc('ab12cd34');
    await putSourceDoc(env.DB, d, READ);
    const [stored] = await readSourceDocs(env.DB, [d.id]);
    const { verification: _v, ...raw } = JSON.parse(JSON.stringify(rawCourse()).replaceAll('abcdef12', d.id)) as ReturnType<typeof rawCourse>;
    const course = (sources: SourceDoc[]) => DraftCourse.parse({ ...raw, meta: { ...raw.meta, slug: `rt-${crypto.randomUUID().slice(0, 8)}` }, sources });

    const me = await owner();
    expect((await importDraft(env.DB, me, course([stored!]), 'pdf')).kind).toBe('created');
    const altered = { ...stored!, chunks: stored!.chunks.map((c, i) => (i === 0 ? { ...c, md: `${c.md} Edited.` } : c)) };
    const result = await importDraft(env.DB, me, course([altered]), 'pdf');
    expect(result).toMatchObject({ kind: 'conflict', errors: [{ path: 'sources.0.chunks.0.md' }] });
  });
});
