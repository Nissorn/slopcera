import type { PageFlag } from '~/domain/compile';
import { scanDocument, type PdfDocumentLike, type ScannedPage } from './page-scan';

export type { PageFlag };
export { summarize } from './page-scan';
export type { ScannedPage };

export interface ScannedPdf {
  sha256: string;
  title: string;
  pageCount: number;
  pages: ScannedPage[];
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Reads one PDF in the creator's browser. pdf.js loads on first call, so pages that never scan do not pay for it. */
export async function scanPdf(bytes: ArrayBuffer, fallbackTitle: string): Promise<ScannedPdf> {
  const [pdfjs, { default: workerSrc }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;

  const sha256 = await sha256Hex(bytes);
  // pdf.js transfers the buffer to its worker, which detaches it. The caller still needs `bytes` to upload.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
  const doc = await task.promise;
  try {
    return { sha256, ...(await scanDocument(doc as unknown as PdfDocumentLike, pdfjs.OPS, fallbackTitle)) };
  } finally {
    await task.destroy();
  }
}
