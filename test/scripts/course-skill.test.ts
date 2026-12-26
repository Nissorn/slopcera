import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { plainTextDoc } from '~/ai/ingest';
import { splitPdf } from '../../scripts/lib/course-split';
import cleanPdf from '../fixtures/pdfs/clean.pdf?inline';
import hiddenPdf from '../fixtures/pdfs/hidden.pdf?inline';
import scannedPdf from '../fixtures/pdfs/scanned.pdf?inline';

beforeAll(() => {
  // workerd cannot start a pdf.js worker, so pdf.js runs the worker code on the main thread.
  Object.assign(globalThis, { pdfjsWorker: pdfWorker });
});

const pdfjs = { getDocument, OPS };
const bytesOf = (dataUrl: string) => Uint8Array.from(atob(dataUrl.split(',')[1]!), (c) => c.charCodeAt(0));
const split = (dataUrl: string, fileName: string) => splitPdf(pdfjs, bytesOf(dataUrl), { fileName, url: null, license: 'CC-BY-4.0' });

const PAGE_1 = 'Backpropagation applies the chain rule layer by layer.\nL(w) = 1/2 ||Xw - y||^2, so the gradient is X^T (Xw - y).';
const PAGE_2 = 'A smaller step size trades speed for stability.';

describe('splitting a PDF into source passages', () => {
  it('gives the chunks the web compile gives the same page text', async () => {
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(cleanPdf)))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const { source, warnings } = await split(cleanPdf, 'clean.pdf');

    const web = plainTextDoc({
      sha256,
      title: 'Gradient descent notes',
      url: null,
      license: 'CC-BY-4.0',
      pages: [
        { page: 1, text: PAGE_1, flags: [] },
        { page: 2, text: PAGE_2, flags: [] },
      ],
    });
    expect(source).toEqual(web);
    expect(source.ingest).toBe('plain-text');
    expect(source.chunks.map((c) => c.id)).toEqual([`${sha256.slice(0, 8)}-p1-c0`, `${sha256.slice(0, 8)}-p2-c0`]);
    expect(warnings).toEqual([]);
  });

  it('warns about hidden text and text that reads like instructions, and flags the chunk', async () => {
    const { source, warnings } = await split(hiddenPdf, 'hidden.pdf');
    expect(warnings).toEqual(['Page 1 has invisible text', 'Page 1 has text that looks like instructions to an AI']);
    expect(source.title).toBe('hidden');
    expect(source.chunks[0]!.flags).toEqual(['hidden-text', 'injection-pattern', 'plain-text-fallback']);
  });

  it('refuses a PDF with no text, because its source would be stored for good', async () => {
    await expect(split(scannedPdf, 'scanned.pdf')).rejects.toThrow(/Page 1 looks scanned[\s\S]*web compile/);
  });
});
