import type { ExplainRequest, ExplainResponse, FlagView, LessonRef, NewFlag, NewPersonalItem, PersonalItem } from '~/domain/study';

export type ApiFailure = { ok: false; kind: 'refused'; status: number; message: string } | { ok: false; kind: 'unreachable'; message: string };
export type ApiResult<T> = { ok: true; value: T } | ApiFailure;

export const refusedWith = (r: ApiResult<unknown>, status: number): boolean => !r.ok && r.kind === 'refused' && r.status === status;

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
    return { ok: false, kind: 'unreachable', message: OFFLINE };
  }
  if (!res.ok) return { ok: false, kind: 'refused', status: res.status, message: failureText(res.status, await res.text().catch(() => '')) };
  const value = res.status === 204 ? null : await res.json().catch(() => null);
  return { ok: true, value: value as T };
}

export const postExplain = (req: ExplainRequest) => call<ExplainResponse>('POST', '/api/explain', req);

export const listPersonal = (lesson: LessonRef) => call<{ items: PersonalItem[] }>('GET', `/api/personal?lesson=${encodeURIComponent(lesson)}`);

export const addPersonal = (item: NewPersonalItem) => call<{ item: PersonalItem }>('POST', '/api/personal', item);

export const deletePersonal = (id: string) => call<null>('DELETE', `/api/personal/${encodeURIComponent(id)}`);

export const setSuggested = (id: string, suggest: boolean) => call<null>('POST', `/api/personal/${encodeURIComponent(id)}/suggest`, { suggest });

export const postFlag = (flag: NewFlag) => call<{ id: string; duplicate: boolean }>('POST', '/api/flags', flag);

export const listCourseFlags = (course: string) => call<{ flags: FlagView[] }>('GET', `/api/courses/${encodeURIComponent(course)}/flags`);
