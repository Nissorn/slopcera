import { renderMath } from './math';

/**
 * Browser JS on a lesson page. The quiz, the citation popovers, and the misconception jump work
 * without it. This adds the copy button, the module drawer, and popover placement next to the
 * citation button that opened it.
 */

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

function initDrawer(): void {
  const drawer = document.getElementById('modules');
  const open = document.querySelector<HTMLButtonElement>('.modules-btn');
  const scrim = document.querySelector<HTMLElement>('.scrim');
  if (!drawer || !open || !scrim) return;

  const set = (on: boolean) => {
    drawer.classList.toggle('open', on);
    scrim.classList.toggle('open', on);
    open.setAttribute('aria-expanded', String(on));
    if (on) drawer.querySelector<HTMLElement>('a[aria-current]')?.focus();
    else if (drawer.contains(document.activeElement)) open.focus();
  };
  open.addEventListener('click', () => set(true));
  scrim.addEventListener('click', () => set(false));
  drawer.querySelector('.close')?.addEventListener('click', () => set(false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && drawer.classList.contains('open') && set(false));
}

function initPopovers(): void {
  let opener: Element | null = null;
  document.addEventListener('click', (e) => {
    opener = (e.target as Element).closest('button.cite');
  });
  document.addEventListener(
    'toggle',
    (e) => {
      const pop = e.target as HTMLElement;
      if (!(e instanceof ToggleEvent) || e.newState !== 'open' || !pop.classList.contains('source-chunk') || !opener) return;
      const anchor = opener.getBoundingClientRect();
      const margin = 12;
      pop.classList.add('placed');
      const { width, height } = pop.getBoundingClientRect();
      const left = Math.min(Math.max(margin, anchor.left), window.innerWidth - width - margin);
      const below = anchor.bottom + 8;
      const top = below + height + margin > window.innerHeight ? Math.max(margin, anchor.top - height - 8) : below;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    },
    true,
  );
}

initCopyButtons();
initDrawer();
initPopovers();
void renderMath();
