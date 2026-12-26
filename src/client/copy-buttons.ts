/** Makes every `button[data-copy="<selector>"]` copy the value or text of the element the selector finds. */
document.addEventListener('click', async (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-copy]');
  const source = button && document.querySelector<HTMLElement>(button.dataset.copy!);
  if (!button || !source) return;
  await navigator.clipboard.writeText(source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement ? source.value : (source.textContent ?? ''));
  const label = button.textContent;
  button.textContent = 'Copied';
  setTimeout(() => (button.textContent = label), 1500);
});
