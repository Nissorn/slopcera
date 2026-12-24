import type { Background } from '~/domain/ids';
import { BACKGROUND_LABELS } from '~/domain/plain';
import type { CiteView, ExplainResponse, LessonRef, PersonalItem } from '~/domain/study';
import { addPersonal, postExplain } from './api';
import { byoAsk, hasKey, keyStatus, removeKey } from './byo';
import { SPARK, after, append, el, icon, reducedMotion, signInHref, signInNotice, sleep } from './dom';
import { openKeyDialog } from './key-dialog';
import { citeChip, markdown, quoted } from './render';
import type { StudyAnchor } from './selection';
import { savedQuote } from './selection-core';

export interface PanelContext {
  lesson: LessonRef;
  /** Called with the item the server stored when the learner saves an explanation. */
  onSaved(item: PersonalItem): void;
}

const SHIMMER_MS = 900;
const PANEL = '.explain';

type Shown = { md: string; cites: CiteView[]; background: Background; source: 'site' | 'key' };

/** Opens the explainer under the selection. One panel exists at a time; opening another replaces it. */
export function openExplainer(a: StudyAnchor, ctx: PanelContext): void {
  document.querySelectorAll(PANEL).forEach((p) => p.remove());

  const body = el('div', { class: 'ex-body', 'aria-live': 'polite' });
  const foot = el('div', { class: 'ex-foot' });
  const forBackground = el('span', { class: 'ex-for' });
  const sub = el('div', { class: 'ex-sub' }, 'Explaining ', quoted(a.text, a.latex), forBackground);
  const close = el('button', { class: 'x', type: 'button', 'aria-label': 'Close the explanation' }, '×');
  const panel = el(
    'div',
    { class: 'explain', role: 'region', 'aria-label': 'Explanation of your selection' },
    el('div', { class: 'explain-in' }, el('div', { class: 'ex-h' }, el('b', {}, icon(SPARK), 'Explain'), close), sub, body, foot),
  );
  close.addEventListener('click', () => panel.remove());
  after(a.insertAfter, panel);
  if (!reducedMotion()) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  const live = () => panel.isConnected;

  const showKeyFooter = () => {
    foot.replaceChildren();
    const status = keyStatus();
    if (!status) return;
    const change = el('button', { class: 'linkish', type: 'button' }, 'Change');
    const remove = el('button', { class: 'linkish', type: 'button' }, 'Remove');
    change.addEventListener('click', () => void openKeyDialog().then(showKeyFooter));
    remove.addEventListener('click', () => {
      removeKey();
      showKeyFooter();
    });
    append(foot, `Your ${status.provider.label} key${status.remembered ? ' is remembered on this device' : ' is kept for this tab'}. `, change, ' · ', remove);
  };

  const thinking = () => {
    body.replaceChildren(
      el('div', { class: 'think', role: 'status' }, el('i'), el('i'), el('i'), el('em', {}, 'Reading the lesson and its sources…')),
    );
  };

  const message = (text: string, ...actions: (Node | null)[]) => {
    body.replaceChildren(el('p', { class: 'ex-msg' }, text), el('div', { class: 'study-actions' }, ...actions));
  };

  const retry = (label = 'Try again') => {
    const b = el('button', { class: 'btn sm', type: 'button' }, label);
    b.addEventListener('click', () => void run());
    return b;
  };

  const useOwnKey = () => {
    const b = el('button', { class: 'btn sm', type: 'button' }, hasKey() ? 'Change my key' : 'Use my own key');
    b.addEventListener('click', () => void openKeyDialog().then((r) => (r === 'saved' ? run() : showKeyFooter())));
    return b;
  };

  const showAnswer = (shown: Shown) => {
    const cites = el('div', { class: 'ex-cites' }, el('span', { class: 'ex-label' }, 'Sources'), ...shown.cites.map((c) => citeChip(c.chunkId, c.page)));
    const meta =
      shown.source === 'key'
        ? `Written by ${keyStatus()?.provider.label ?? 'your provider'} with your key. Slopsera did not store or check it.`
        : 'AI explanation, grounded in the cited passages. It has not been through the slop check.';

    const save = a.anchor.kind === 'block' ? el('button', { class: 'btn sm', type: 'button' }, 'Save to my copy') : null;
    const saveNote = el('span', { class: 'study-note', role: 'status' });
    save?.addEventListener('click', async () => {
      if (a.anchor.kind !== 'block') return;
      save.disabled = true;
      const r = await addPersonal({
        kind: 'saved_explanation',
        lesson: ctx.lesson,
        block: a.anchor.block,
        md: shown.md,
        quote: savedQuote(a),
        cites: shown.cites.map((c) => c.chunkId),
      });
      if (r.ok) {
        save.textContent = 'Saved to my copy';
        ctx.onSaved(r.value.item);
        return;
      }
      save.disabled = false;
      if (r.status === 401) saveNote.replaceChildren(signInNotice('save this to your copy'));
      else saveNote.textContent = r.message;
    });

    body.replaceChildren(
      el('div', { class: 'ex-text' }, markdown(shown.md)),
      cites,
      el('p', { class: 'ex-meta' }, meta),
      el('div', { class: 'study-actions' }, save, saveNote),
    );
    forBackground.replaceChildren(' for ', el('span', { class: 'bgc' }, BACKGROUND_LABELS[shown.background]));
  };

  const handle = async (res: ExplainResponse): Promise<void> => {
    switch (res.kind) {
      case 'answer':
        return showAnswer({ md: res.md, cites: res.cites, background: res.background, source: 'site' });
      case 'prompt': {
        const r = await byoAsk(res.prompt);
        if (!live()) return;
        if (r.ok) return showAnswer({ md: r.md, cites: r.cites, background: res.background, source: 'key' });
        return message(r.error, retry(), useOwnKey());
      }
      case 'unavailable': {
        const link = el('a', { class: 'btn sm', href: res.useWithMyAi }, 'Use with my AI');
        const signIn = res.reason === 'sign-in' ? el('a', { class: 'btn primary sm', href: signInHref() }, 'Sign in') : null;
        const again = res.reason === 'sign-in' ? null : retry();
        return message(res.message, signIn, again, useOwnKey(), link);
      }
    }
  };

  const run = async (): Promise<void> => {
    forBackground.replaceChildren();
    thinking();
    const [res] = await Promise.all([postExplain({ lesson: ctx.lesson, anchor: a.anchor, text: a.text, byo: hasKey() }), reducedMotion() ? null : sleep(SHIMMER_MS)]);
    if (!live()) return;
    if (!res.ok) message(res.message, retry());
    else await handle(res.value);
    if (live()) showKeyFooter();
  };

  void run();
}
