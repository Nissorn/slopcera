import type { LessonRef, PersonalItem } from '~/domain/study';
import { addPersonal } from './api';
import { after, el, signInNotice } from './dom';
import { quoted } from './render';
import type { StudyAnchor } from './selection';

const MAX_NOTE = 4000;

/** Opens a note editor under the selection. Notes anchor to a block, so a quiz selection cannot start one. */
export function openNoteComposer(a: StudyAnchor, ctx: { lesson: LessonRef; onSaved(item: PersonalItem): void }): void {
  if (a.anchor.kind !== 'block') return;
  const block = a.anchor.block;
  document.querySelectorAll('.study-compose').forEach((n) => n.remove());

  const field = el('textarea', { id: 'study-note', name: 'note', rows: '3', maxlength: String(MAX_NOTE), required: true, placeholder: 'Write what you want to remember. Markdown and $math$ work.' });
  const status = el('div', { class: 'study-status', role: 'status' });
  const save = el('button', { class: 'btn primary sm', type: 'submit' }, 'Save note');
  const cancel = el('button', { class: 'btn sm', type: 'button' }, 'Cancel');
  const form = el(
    'form',
    { class: 'study-compose' },
    el('label', { for: 'study-note' }, 'Your note on ', quoted(a.text, a.latex)),
    field,
    el('div', { class: 'study-actions' }, save, cancel, el('span', { class: 'ex-meta' }, 'Only you see it. Not verified.')),
    status,
  );
  cancel.addEventListener('click', () => form.remove());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const md = field.value.trim();
    if (md === '') return;
    save.disabled = true;
    status.replaceChildren();
    const r = await addPersonal({ kind: 'note', lesson: ctx.lesson, block, md });
    if (r.ok) {
      form.remove();
      ctx.onSaved(r.value.item);
      return;
    }
    save.disabled = false;
    if (r.status === 401) status.replaceChildren(signInNotice('save notes'));
    else status.textContent = r.message;
  });

  after(a.insertAfter, form);
  field.focus();
}
