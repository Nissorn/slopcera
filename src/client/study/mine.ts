import type { LessonRef, PersonalItem } from '~/domain/study';
import { deletePersonal, listPersonal, setSuggested } from './api';
import { after, append, el } from './dom';
import { citeChip, inlineMarkdown, markdown } from './render';

const HIDE_KEY = 'slopsera:hide-mine';

const KIND_LABEL: Record<PersonalItem['kind'], string> = {
  note: 'Your note',
  saved_explanation: 'Your saved explanation',
  agent_addition: 'Added by your AI',
};

const read = (): boolean => {
  try {
    return localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
};

const write = (hidden: boolean): void => {
  try {
    if (hidden) localStorage.setItem(HIDE_KEY, '1');
    else localStorage.removeItem(HIDE_KEY);
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
};

export interface Mine {
  add(item: PersonalItem): void;
}

/**
 * Shows the learner's own items inline after their anchor blocks, each marked as theirs and
 * unverified. One toggle hides them all and the choice persists. Items never touch the shared lesson.
 */
export function mountMine(main: HTMLElement, lesson: LessonRef, toggle: HTMLButtonElement | null): Mine {
  const items = new Map<string, PersonalItem>();
  const version = Number(/\/v(\d+)\//.exec(lesson)?.[1]);

  const setHidden = (hidden: boolean) => {
    main.toggleAttribute('data-mine-hidden', hidden);
    write(hidden);
    paintToggle();
  };

  const paintToggle = () => {
    if (!toggle) return;
    toggle.hidden = items.size === 0;
    const hidden = main.hasAttribute('data-mine-hidden');
    toggle.textContent = `${hidden ? 'Show' : 'Hide'} my notes (${items.size})`;
  };

  main.toggleAttribute('data-mine-hidden', read());
  toggle?.addEventListener('click', () => setHidden(!main.hasAttribute('data-mine-hidden')));

  const slotFor = (item: PersonalItem): HTMLElement => {
    const block = item.orphan ? null : main.querySelector<HTMLElement>(`section.block[data-block="${CSS.escape(item.block)}"]`);
    if (block) {
      let slot = block.nextElementSibling;
      if (!(slot instanceof HTMLElement && slot.matches('aside.mine[data-for]') && slot.dataset.for === item.block)) {
        slot = el('aside', { class: 'mine', 'data-for': item.block, 'aria-label': 'Your items on this passage' });
        after(block, slot);
      }
      return slot as HTMLElement;
    }
    let orphans = main.querySelector<HTMLElement>('aside.mine[data-orphans]');
    if (!orphans) {
      orphans = el('aside', { class: 'mine', 'data-orphans': '', 'aria-label': 'Your items on text that has changed' }, el('p', { class: 'mine-lead' }, 'Your items on text that is no longer in this lesson'));
      const blocks = main.querySelector('.blocks');
      if (blocks) after(blocks, orphans);
    }
    return orphans;
  };

  const drop = (id: string, node: HTMLElement) => {
    const slot = node.parentElement;
    node.remove();
    items.delete(id);
    if (slot?.matches('aside.mine') && !slot.querySelector('.mine-item')) slot.remove();
    paintToggle();
  };

  const paint = (item: PersonalItem, node: HTMLElement) => {
    const status = el('span', { class: 'study-note', role: 'status' });
    const label = el('p', { class: 'mine-label' }, el('b', {}, KIND_LABEL[item.kind]), ' · not verified', item.version !== version ? ` · written on version ${item.version}` : '');
    const parts: (Node | null)[] = [label];
    if (item.quote) parts.push(el('p', { class: 'mine-quote' }, 'On ', inlineMarkdown(item.quote, 'ex-quote')));
    parts.push(markdown(item.md));
    if (item.cites.length > 0) parts.push(el('div', { class: 'ex-cites' }, el('span', { class: 'ex-label' }, 'Sources'), ...item.cites.map((id) => citeChip(id))));

    const suggestion = el('span', { class: 'mine-suggest' });
    if (item.suggestion === 'used') suggestion.textContent = 'The creator used your suggestion.';
    else if (item.suggestion === 'dismissed') suggestion.textContent = 'The creator did not use your suggestion.';
    else {
      const toggleSuggest = el('button', { class: 'linkish', type: 'button' }, item.suggestion === 'open' ? 'Withdraw suggestion' : 'Suggest to the creator');
      toggleSuggest.addEventListener('click', async () => {
        toggleSuggest.disabled = true;
        const r = await setSuggested(item.id, item.suggestion !== 'open');
        if (r.ok) {
          const next = { ...item, suggestion: item.suggestion === 'open' ? ('none' as const) : ('open' as const) };
          items.set(item.id, next);
          return paint(next, node);
        }
        toggleSuggest.disabled = false;
        status.textContent = r.message;
      });
      if (item.suggestion === 'open') append(suggestion, 'Suggested to the creator. ');
      append(suggestion, toggleSuggest);
    }

    const del = el('button', { class: 'linkish danger', type: 'button' }, 'Delete');
    let armed: ReturnType<typeof setTimeout> | undefined;
    del.addEventListener('click', async () => {
      if (armed === undefined) {
        del.textContent = 'Confirm delete';
        armed = setTimeout(() => {
          del.textContent = 'Delete';
          armed = undefined;
        }, 3000);
        return;
      }
      clearTimeout(armed);
      armed = undefined;
      del.disabled = true;
      const r = await deletePersonal(item.id);
      if (r.ok) return drop(item.id, node);
      del.disabled = false;
      status.textContent = r.message;
    });

    parts.push(el('div', { class: 'mine-actions' }, suggestion, del, status));
    node.dataset.kind = item.kind;
    node.replaceChildren(...(parts.filter(Boolean) as Node[]));
  };

  const insert = (item: PersonalItem): HTMLElement => {
    items.set(item.id, item);
    const node = el('article', { class: 'mine-item', 'data-id': item.id });
    paint(item, node);
    append(slotFor(item), node);
    return node;
  };

  const add = (item: PersonalItem) => {
    const node = insert(item);
    if (main.hasAttribute('data-mine-hidden')) setHidden(false);
    paintToggle();
    node.scrollIntoView?.({ block: 'nearest' });
  };

  void listPersonal(lesson).then((r) => {
    if (!r.ok) return;
    for (const item of [...r.value.items].sort((a, b) => a.createdAt - b.createdAt)) insert(item);
    paintToggle();
  });

  return { add };
}
