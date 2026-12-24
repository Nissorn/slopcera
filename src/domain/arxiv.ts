// New style `2401.01234v2`, old style `hep-th/9901001` or `math.GT/0309136v1`.
export const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/;

const ARXIV_URL = /^(?:https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/|arxiv:)/i;

/** The arXiv id in what a creator pasted: a bare id, an abs or pdf link, or `arXiv:2401.01234`. Null when it is none of those. */
export function arxivId(input: string): string | null {
  const id = input.trim().replace(ARXIV_URL, '').replace(/[?#].*$/, '').replace(/\.pdf$/i, '');
  return ARXIV_ID.test(id) ? id : null;
}

/** The abstract page, which `url` on a compiled source points to. */
export const arxivAbsUrl = (id: string): string => `https://arxiv.org/abs/${id}`;
