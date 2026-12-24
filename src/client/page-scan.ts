import type { PageFlag } from '~/domain/compile';
import { injectionMatches } from '~/domain/injection';

export interface ScannedPage {
  page: number;
  text: string;
  flags: PageFlag[];
}

export interface ScannedDoc {
  title: string;
  pageCount: number;
  pages: ScannedPage[];
}

/** Pages with fewer visible characters than this, and a painted image, are scans. */
export const MIN_VISIBLE_CHARS = 20;
/** Text drawn smaller than this many points cannot be read. */
export const TINY_FONT_PT = 1;

const INVISIBLE_RENDER_MODES = new Set([3, 7]);

/** The slice of pdf.js `OPS` the scan reads. The caller passes the real table, so numbers never go stale. */
export interface OpCodes {
  save: number;
  restore: number;
  setTextRenderingMode: number;
  showText: number;
  showSpacedText: number;
  nextLineShowText: number;
  nextLineSetSpacingShowText: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintImageXObjectRepeat: number;
  paintImageMaskXObject: number;
  paintImageMaskXObjectRepeat: number;
  paintImageMaskXObjectGroup: number;
  paintInlineImageXObjectGroup: number;
}

interface TextItem {
  str: string;
  hasEOL: boolean;
  transform: readonly number[];
}

/** The parts of pdf.js `PDFDocumentProxy` the scan uses, so the browser build and the Node legacy build both fit. */
export interface PdfPageLike {
  getTextContent(): Promise<{ items: readonly object[] }>;
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  cleanup(): unknown;
}
export interface PdfDocumentLike {
  numPages: number;
  getPage(page: number): Promise<PdfPageLike>;
  getMetadata(): Promise<{ info: object }>;
}

const isTextItem = (item: object): item is TextItem => 'str' in item && 'transform' in item;

function pageText(items: readonly TextItem[]): string {
  let text = '';
  for (const item of items) text += item.hasEOL ? `${item.str}\n` : item.str;
  return text.trim();
}

function hasTinyText(items: readonly TextItem[]): boolean {
  return items.some((item) => {
    if (item.str.trim() === '') return false;
    const [, , c = 0, d = 0] = item.transform;
    return Math.hypot(c, d) < TINY_FONT_PT;
  });
}

/** True when the page shows text while the render mode is invisible (3) or clip-only (7). */
function showsInvisibleText(fnArray: ArrayLike<number>, argsArray: ArrayLike<unknown>, ops: OpCodes): boolean {
  const showOps = new Set([ops.showText, ops.showSpacedText, ops.nextLineShowText, ops.nextLineSetSpacingShowText]);
  const saved: number[] = [];
  let mode = 0;
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    if (op === ops.save) saved.push(mode);
    else if (op === ops.restore) mode = saved.pop() ?? mode;
    else if (op === ops.setTextRenderingMode) mode = (argsArray[i] as number[])[0] ?? 0;
    else if (INVISIBLE_RENDER_MODES.has(mode) && showOps.has(op as number)) return true;
  }
  return false;
}

function paintsImage(fnArray: ArrayLike<number>, ops: OpCodes): boolean {
  const imageOps = new Set([
    ops.paintImageXObject,
    ops.paintInlineImageXObject,
    ops.paintImageXObjectRepeat,
    ops.paintImageMaskXObject,
    ops.paintImageMaskXObjectRepeat,
    ops.paintImageMaskXObjectGroup,
    ops.paintInlineImageXObjectGroup,
  ]);
  for (let i = 0; i < fnArray.length; i++) if (imageOps.has(fnArray[i] as number)) return true;
  return false;
}

/** The one place a page becomes text and flags. The browser module and `scripts/scan-pdf.ts` both call it. */
export async function scanPage(page: PdfPageLike, pageNumber: number, ops: OpCodes): Promise<ScannedPage> {
  const [content, { fnArray, argsArray }] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
  const items = content.items.filter(isTextItem);
  const text = pageText(items);
  const flags: PageFlag[] = [];
  if (showsInvisibleText(fnArray, argsArray, ops) || hasTinyText(items)) flags.push('hidden-text');
  if (injectionMatches(text).length > 0) flags.push('injection-pattern');
  if (text.replace(/\s/g, '').length < MIN_VISIBLE_CHARS && paintsImage(fnArray, ops)) flags.push('scanned-page');
  page.cleanup();
  return { page: pageNumber, text, flags };
}

export async function scanDocument(doc: PdfDocumentLike, ops: OpCodes, fallbackTitle: string): Promise<ScannedDoc> {
  const { info } = await doc.getMetadata();
  const metaTitle = (info as { Title?: unknown }).Title;
  const title = typeof metaTitle === 'string' && metaTitle.trim() !== '' ? metaTitle.trim() : fallbackTitle;
  const pages: ScannedPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) pages.push(await scanPage(await doc.getPage(n), n, ops));
  return { title, pageCount: doc.numPages, pages };
}

const FLAG_ORDER: readonly PageFlag[] = ['hidden-text', 'injection-pattern', 'scanned-page'];

/** The pages behind each flag, for the per-file warning. Flags with no pages are left out. */
export function summarize(pdf: { pages: readonly ScannedPage[] }): { flag: PageFlag; pages: number[] }[] {
  return FLAG_ORDER.map((flag) => ({
    flag,
    pages: pdf.pages.filter((p) => p.flags.includes(flag)).map((p) => p.page),
  })).filter((entry) => entry.pages.length > 0);
}
