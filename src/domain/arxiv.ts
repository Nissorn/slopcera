export const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/;

const ARXIV_URL = /^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:)/i;

export function arxivId(input: string): string | null {
  const id = input.trim().replace(ARXIV_URL, '').replace(/[?#].*$/, '').replace(/\.pdf$/i, '');
  return ARXIV_ID.test(id) ? id : null;
}

export const arxivAbsUrl = (id: string): string => `https://arxiv.org/abs/${id}`;
