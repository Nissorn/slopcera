import type { LessonRef } from '~/domain/study';
import { SPARK, append, el, icon } from './dom';
import { openExplainer } from './explainer-panel';
import { openFlagDialog } from './flag-dialog';
import { mountMine } from './mine';
import { openNoteComposer } from './note-composer';
import { type StudyAnchor, anchorOf } from './selection';

const SETTLE_MS = 120;
const GAP = 8;
const NAV_HEIGHT = 60;

function buildBar() {
  const explain = el('button', { class: 'bar-btn', type: 'button', 'data-act': 'explain' }, icon(SPARK), 'Explain');
  const note = el('button', { class: 'bar-btn', type: 'button', 'data-act': 'note' }, 'Note');
  const flag = el('button', { class: 'bar-btn', type: 'button', 'data-act': 'flag' }, 'Flag');
  const tooLong = el('span', { class: 'bar-msg' }, 'Select a shorter passage (300 characters at most).');
  const bar = el('div', { class: 'study-bar', role: 'toolbar', 'aria-label': 'Study tools for your selection', hidden: true }, explain, note, flag, tooLong);
  return { bar, note, tooLong };
}

/** Wires the study tools onto a published lesson page. */
export function mountStudy(main: HTMLElement): void {
  const lesson = main.dataset.lessonId as LessonRef;
  const mine = mountMine(main, lesson, main.querySelector<HTMLButtonElement>('[data-study-toggle]'));
  const { bar, note, tooLong } = buildBar();
  append(document.body, bar);

  let current: StudyAnchor | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hide = () => {
    current = null;
    bar.hidden = true;
  };

  const place = (range: Range) => {
    const rects = range.getClientRects();
    const first = rects.length > 0 ? rects[0]! : range.getBoundingClientRect();
    const last = rects.length > 0 ? rects[rects.length - 1]! : first;
    bar.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = bar;
    // Above the selection so it never hides the next line. Touch browsers put their own menu there, so go below.
    const above = !window.matchMedia('(pointer: coarse)').matches && first.top - height - GAP > NAV_HEIGHT;
    const left = Math.min(Math.max(GAP, first.left), window.innerWidth - width - GAP);
    bar.style.left = `${left + window.scrollX}px`;
    bar.style.top = `${(above ? first.top - height - GAP : last.bottom + GAP) + window.scrollY}px`;
  };

  const update = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (!bar.contains(document.activeElement)) hide();
      return;
    }
    const range = sel.getRangeAt(0);
    const found = anchorOf(range);
    if (!found) return hide();
    if (found.kind === 'too-long') {
      current = null;
      bar.dataset.state = 'too-long';
    } else {
      current = found.anchor;
      bar.dataset.state = 'ready';
      note.hidden = found.anchor.anchor.kind !== 'block';
    }
    tooLong.hidden = found.kind !== 'too-long';
    place(range);
  };

  document.addEventListener('selectionchange', () => {
    clearTimeout(timer);
    timer = setTimeout(update, SETTLE_MS);
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && !bar.hidden && hide());
  window.addEventListener('resize', hide);

  // A pointer press on the bar must not collapse the selection it acts on.
  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.addEventListener('click', (e) => {
    const act = (e.target as Element).closest<HTMLElement>('[data-act]')?.dataset.act;
    const a = current;
    if (!act || !a) return;
    hide();
    window.getSelection()?.removeAllRanges();
    const ctx = { lesson, onSaved: mine.add };
    if (act === 'explain') openExplainer(a, ctx);
    else if (act === 'note') openNoteComposer(a, ctx);
    else if (act === 'flag') openFlagDialog(a.flagTarget, lesson, { text: a.text, latex: a.latex });
  });

  // An equation has no glyphs worth dragging over: one click selects the whole formula.
  main.addEventListener('click', (e) => {
    const tex = (e.target as Element).closest('.block-equation .eq > .tex');
    const sel = window.getSelection();
    if (!tex || !sel || !sel.isCollapsed) return;
    const range = document.createRange();
    range.selectNodeContents(tex);
    sel.removeAllRanges();
    sel.addRange(range);
  });
}

const main = document.querySelector<HTMLElement>('main[data-study]');
if (main) mountStudy(main);
