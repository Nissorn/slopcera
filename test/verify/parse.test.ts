import { describe, expect, it } from 'vitest';
import { parseDraftCourse } from '~/verify';
import { rawCourse } from '../domain/raw-course';

describe('parseDraftCourse', () => {
  it('accepts a valid course, ignoring a verification block that came with it', () => {
    const parsed = parseDraftCourse(rawCourse());
    expect(parsed).toMatchObject({ ok: true, course: { meta: { slug: 'mini' } } });
  });

  it('names a schema error by its dotted path and Zod message', () => {
    const raw = rawCourse();
    raw.lessons[0]!.blocks[1]!.cites[0] = 'not-a-chunk';
    const parsed = parseDraftCourse(raw);
    expect(parsed).toEqual({
      ok: false,
      errors: [{ path: 'lessons.0.blocks.1.cites.0', message: expect.stringContaining('Invalid') }],
    });
  });

  it('reports a cross-field rule at the field it names', () => {
    const raw = rawCourse();
    raw.lessons[1]!.prerequisites = ['later'];
    expect(parseDraftCourse(raw)).toMatchObject({
      ok: false,
      errors: [{ path: 'lessons.1.prerequisites.0', message: 'prerequisite later must name an earlier lesson' }],
    });
  });

  it('rejects something that is not an object with an empty path', () => {
    expect(parseDraftCourse(null)).toMatchObject({ ok: false, errors: [{ path: '', message: expect.any(String) }] });
  });
});
