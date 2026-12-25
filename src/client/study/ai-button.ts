import { openAiDialog } from './ai-dialog';

document.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLElement>('[data-use-with-ai]');
  const slug = button?.dataset.useWithAi;
  if (!button || !slug) return;
  openAiDialog({ slug, title: button.dataset.courseTitle ?? slug, origin: location.origin });
});
