import type { FlagKind, FlagTarget, LessonRef } from '~/domain/study';
import { postFlag } from './api';
import { append, el, signInNotice } from './dom';
import { FLAG_KINDS, defaultKind, targetLabel } from './flags-core';
import { quoted } from './render';

const MAX_NOTE = 1000;

/** One dialog for every flag: a sentence, an equation, a quiz item, or a broken render. */
export function openFlagDialog(target: FlagTarget, lesson: LessonRef, quote: { text: string; latex: boolean }): void {
  const selected = defaultKind(target);
  const kinds = FLAG_KINDS.map(({ kind, label }) =>
    el('label', { class: 'study-choice' }, el('input', { type: 'radio', name: 'kind', value: kind, checked: kind === selected, required: true }), ` ${label}`),
  );
  const note = el('textarea', { id: 'flag-note', name: 'note', rows: '3', maxlength: String(MAX_NOTE), required: true, placeholder: 'What is wrong, and what should it say?' });
  const status = el('div', { class: 'study-status', role: 'status' });
  const send = el('button', { class: 'btn primary', type: 'submit' }, 'Send flag');
  const cancel = el('button', { class: 'btn', type: 'button' }, 'Cancel');
  const form = el(
    'form',
    { method: 'dialog', class: 'study-form' },
    el('h2', {}, 'Flag for the creator'),
    el('p', { class: 'study-hint' }, `${targetLabel(target)}: `, quoted(quote.text, quote.latex)),
    el('fieldset', { class: 'study-kinds' }, el('legend', {}, 'What is the problem?'), ...kinds),
    el('label', { for: 'flag-note' }, 'Note'),
    note,
    status,
    el('div', { class: 'study-actions' }, send, cancel),
  );
  const dialog = el('dialog', { class: 'study-dialog', 'aria-label': 'Flag for the creator' }, form);
  const close = () => dialog.close();
  cancel.addEventListener('click', close);
  dialog.addEventListener('close', () => dialog.remove());

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = form.querySelector<HTMLInputElement>('input[name=kind]:checked')?.value as FlagKind | undefined;
    const text = note.value.trim();
    if (!kind || text === '') return;
    send.disabled = true;
    status.replaceChildren();
    const r = await postFlag({ lesson, target, kind, note: text });
    if (!r.ok) {
      send.disabled = false;
      if (r.status === 401) status.replaceChildren(signInNotice('flag this'));
      else status.textContent = r.status === 409 ? `${r.message} Wait for the creator to resolve some of your flags first.` : r.message;
      return;
    }
    const done = el('button', { class: 'btn primary', type: 'button' }, 'Done');
    done.addEventListener('click', close);
    form.replaceChildren(
      el('h2', {}, r.value.duplicate ? 'You already flagged this' : 'Thanks, the creator will see it'),
      el('p', { class: 'study-hint' }, r.value.duplicate ? 'Your earlier flag is still open, so nothing was added.' : 'The flag shows on the course page until the creator accepts or rejects it.'),
      el('div', { class: 'study-actions' }, done),
    );
    done.focus();
  });

  append(document.body, dialog);
  dialog.showModal();
  note.focus();
}
