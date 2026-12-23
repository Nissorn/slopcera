import { renderMath } from './math';

/** Copy button on code blocks. Everything else on a lesson page (quiz, popovers, jump links) works without JS. */
function initCopyButtons(): void {
  document.addEventListener('click', async (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button.copy');
    const code = button?.closest('.code-block')?.querySelector('pre');
    if (!button || !code) return;
    await navigator.clipboard.writeText(code.textContent ?? '');
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = label), 1500);
  });
}

initCopyButtons();
void renderMath();
