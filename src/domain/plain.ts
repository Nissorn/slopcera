import type { Background } from './ids';

export const BACKGROUND_LABELS: Record<Background, string> = {
  cs: 'Computer science',
  physics: 'Physics',
  finance: 'Finance',
  biology: 'Biology',
  'high-school': 'High school',
};

export const MAX_SELECTION = 300;

/**
 * The one normalization of selected text. The explainer's cache key is built from its output, so the
 * browser, the server, and the demo seed script must all call this and never their own.
 */
export function normalizeSelection(text: string): string | null {
  const t = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  return t.length === 0 || t.length > MAX_SELECTION ? null : t;
}
