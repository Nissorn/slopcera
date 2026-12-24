import { PROVIDERS, keyStatus, removeKey, saveKey } from './byo';
import { append, el } from './dom';

export type KeyDialogResult = 'saved' | 'removed' | 'cancelled';

/**
 * Sets, replaces, or removes the learner's own AI key. The key stays in this browser: session
 * storage by default, local storage when "Remember on this device" is ticked.
 */
export function openKeyDialog(): Promise<KeyDialogResult> {
  const current = keyStatus();
  return new Promise((resolve) => {
    const provider = el('select', { id: 'byo-provider', name: 'provider' }, ...PROVIDERS.map((p) => el('option', { value: p.id, selected: p.id === current?.provider.id }, p.label)));
    const key = el('input', { id: 'byo-key', name: 'key', type: 'password', autocomplete: 'off', spellcheck: 'false', required: true, placeholder: current ? 'Paste a new key to replace it' : 'Paste your key' });
    const remember = el('input', { id: 'byo-remember', name: 'remember', type: 'checkbox', checked: current?.remembered === true });
    const hint = el('p', { class: 'study-hint' });
    const error = el('p', { class: 'study-error', role: 'alert', hidden: true });
    const showHint = () => (hint.textContent = PROVIDERS.find((p) => p.id === provider.value)?.keyHint ?? '');
    provider.addEventListener('change', showHint);
    showHint();

    const remove = current ? el('button', { class: 'btn', type: 'button', 'data-act': 'remove' }, 'Remove key') : null;
    const form = el(
      'form',
      { method: 'dialog', class: 'study-form' },
      el('h2', {}, 'Use your own AI key'),
      el('p', { class: 'study-hint' }, 'Your key stays in this browser and goes only to the provider you pick. Slopsera never receives it or the answer.'),
      el('label', { for: 'byo-provider' }, 'Provider'),
      provider,
      el('label', { for: 'byo-key' }, 'API key'),
      key,
      hint,
      el('label', { class: 'study-check', for: 'byo-remember' }, remember, ' Remember on this device'),
      error,
      el('div', { class: 'study-actions' }, el('button', { class: 'btn primary', type: 'submit' }, 'Save key'), remove, el('button', { class: 'btn', type: 'button', 'data-act': 'cancel' }, 'Cancel')),
    );
    const dialog = el('dialog', { class: 'study-dialog', 'aria-label': 'Use your own AI key' }, form);

    let result: KeyDialogResult = 'cancelled';
    const finish = () => dialog.close();
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!saveKey(provider.value, key.value, remember.checked)) {
        error.textContent = key.value.trim() === '' ? 'Paste a key first.' : 'This browser would not store the key.';
        error.hidden = false;
        return;
      }
      result = 'saved';
      finish();
    });
    form.querySelector('[data-act=cancel]')!.addEventListener('click', finish);
    remove?.addEventListener('click', () => {
      removeKey();
      result = 'removed';
      finish();
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(result);
    });
    append(document.body, dialog);
    dialog.showModal();
    key.focus();
  });
}
