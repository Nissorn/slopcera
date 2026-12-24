import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { scanDocument, summarize, type PdfDocumentLike } from '../src/client/page-scan';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('usage: npm run scan:pdf -- <file.pdf> [...]');
  process.exit(1);
}

const results = [];
for (const file of files) {
  const bytes = readFileSync(file);
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await task.promise;
  const scanned = await scanDocument(doc as unknown as PdfDocumentLike, OPS, basename(file, '.pdf'));
  const pages = scanned.pages.map(({ page, text, flags }) => ({ page, chars: text.length, flags }));
  results.push({ file, title: scanned.title, pageCount: scanned.pageCount, pages, summary: summarize(scanned) });
  await task.destroy();
}
console.log(JSON.stringify(results, null, 2));
