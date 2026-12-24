import type { ExplainRequest, ExplainResponse, FlagView, LessonRef, NewFlag, NewPersonalItem, PersonalItem } from '~/domain/study';

/** A failed call carries a sentence for the learner. `status` is 0 when the request never completed. */
export type ApiResult<T> = { ok: true; status: number; value: T } | { ok: false; status: number; message: string };

const OFFLINE = 'Could not reach Slopsera. Check your connection and try again.';

export function failureText(status: number, body: string): string {
  const text = body.trim().slice(0, 200);
  if (status === 401) return 'Sign in to do this.';
  if (text !== '' && status >= 400 && status < 500) return text;
  return 'Slopsera had a problem with that. Try again shortly.';
}

async function call<T>(method: string, url: string, body?: unknown): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, status: 0, message: OFFLINE };
  }
  if (!res.ok) return { ok: false, status: res.status, message: failureText(res.status, await res.text().catch(() => '')) };
  const value = res.status === 204 ? null : await res.json().catch(() => null);
  return { ok: true, status: res.status, value: value as T };
}

export const postExplain = (req: ExplainRequest) => call<ExplainResponse>('POST', '/api/explain', req);

export const listPersonal = (lesson: LessonRef) => call<{ items: PersonalItem[] }>('GET', `/api/personal?lesson=${encodeURIComponent(lesson)}`);

export const addPersonal = (item: NewPersonalItem) => call<{ item: PersonalItem }>('POST', '/api/personal', item);

export const deletePersonal = (id: string) => call<null>('DELETE', `/api/personal/${encodeURIComponent(id)}`);

export const setSuggested = (id: string, suggest: boolean) => call<null>('POST', `/api/personal/${encodeURIComponent(id)}/suggest`, { suggest });

/** 201 for a new flag, 200 when the learner already had this one open (`duplicate`). */
export async function postFlag(flag: NewFlag): Promise<ApiResult<{ id: string; duplicate: boolean }>> {
  const r = await call<{ id: string }>('POST', '/api/flags', flag);
  return r.ok ? { ok: true, status: r.status, value: { id: r.value.id, duplicate: r.status === 200 } } : r;
}

export const listCourseFlags = (course: string) => call<{ flags: FlagView[] }>('GET', `/api/courses/${encodeURIComponent(course)}/flags`);
